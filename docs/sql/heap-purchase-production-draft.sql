-- REVIEW DRAFT ONLY. Do not apply to live database before staging validation.
-- Retention and rate limits inherited from development; review before activation.
BEGIN;
-- Baseline: heap_checkout_dev_storage
create table public.heap_checkout_prod_references (
 reference_hash text primary key check (reference_hash ~ '^[a-f0-9]{64}$'),
 heap_user_id text not null check (heap_user_id ~ '^[1-9][0-9]{0,19}$'),
 created_at timestamptz not null default now(),
 expires_at timestamptz not null check (expires_at > created_at and expires_at <= created_at + interval '31 minutes')
);
create index heap_checkout_prod_expiry_idx on public.heap_checkout_prod_references(expires_at);
create table public.heap_checkout_prod_rate_limits (
 rate_key text not null check (rate_key ~ '^[a-f0-9]{64}$'),
 bucket bigint not null,
 hits integer not null check (hits between 1 and 120),
 primary key(rate_key,bucket)
);
alter table public.heap_checkout_prod_references enable row level security;
alter table public.heap_checkout_prod_rate_limits enable row level security;
revoke all on public.heap_checkout_prod_references, public.heap_checkout_prod_rate_limits from public, anon, authenticated, service_role;
grant select,insert,delete on public.heap_checkout_prod_references to service_role;
grant select,insert,update on public.heap_checkout_prod_rate_limits to service_role;
create function public.heap_checkout_prod_consume_rate(p_key text,p_limit integer,p_seconds integer)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare n integer;
begin
 if p_key is null or p_key !~ '^[a-f0-9]{64}$' or p_limit is null or p_limit not in (10,120) or p_seconds is distinct from 60 then return false; end if;
 insert into public.heap_checkout_prod_rate_limits as r(rate_key,bucket,hits)
 values(p_key,floor(extract(epoch from clock_timestamp())/60)::bigint,1)
 on conflict(rate_key,bucket) do update set hits=r.hits+1 where r.hits<p_limit
 returning hits into n;
 return n is not null;
end;
$$;
revoke all on function public.heap_checkout_prod_consume_rate(text,integer,integer) from public,anon,authenticated,service_role;
grant execute on function public.heap_checkout_prod_consume_rate(text,integer,integer) to service_role;
select cron.schedule('heap-checkout-prod-cleanup','*/5 * * * *',$job$delete from public.heap_checkout_prod_references where expires_at <= now(); delete from public.heap_checkout_prod_rate_limits where bucket < floor(extract(epoch from now())/60)::bigint - 2;$job$);

-- Baseline: heap_checkout_dev_deliveries
create table public.heap_checkout_prod_deliveries (
 checkout_hash text primary key check (checkout_hash ~ '^[a-f0-9]{64}$'),
 status text not null default 'pending' check (status in ('pending','delivered','uncertain')),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
alter table public.heap_checkout_prod_deliveries enable row level security;
revoke all on public.heap_checkout_prod_deliveries from public, anon, authenticated, service_role;
grant select, insert, update on public.heap_checkout_prod_deliveries to service_role;
create index heap_checkout_prod_deliveries_created_idx on public.heap_checkout_prod_deliveries(created_at);
select cron.schedule('heap-checkout-prod-delivery-cleanup','17 * * * *', $$delete from public.heap_checkout_prod_deliveries where created_at < now() - interval '7 days'$$);

-- Baseline: heap_purchase_dev_storage
create table public.heap_purchase_prod_attributions (
checkout_hash text primary key check (checkout_hash ~ '^[a-f0-9]{64}$'),
reference_hash text not null check (reference_hash ~ '^[a-f0-9]{64}$'),
heap_user_id text not null check (heap_user_id ~ '^[1-9][0-9]{0,19}$'),
consent_confirmed_at timestamptz not null,
created_at timestamptz not null default now(),
expires_at timestamptz not null,
revoked_at timestamptz,
check (expires_at > created_at and expires_at <= created_at + interval '24 hours'),
check (consent_confirmed_at <= expires_at)
);
create index on public.heap_purchase_prod_attributions (expires_at);
create index on public.heap_purchase_prod_attributions (reference_hash);
create table public.heap_purchase_prod_deliveries (
order_hash text primary key check (order_hash ~ '^[a-f0-9]{64}$'),
status text not null check (status in ('pending','delivered','uncertain')),
created_at timestamptz not null default now(),
updated_at timestamptz not null default now()
);
create index on public.heap_purchase_prod_deliveries (created_at);
alter table public.heap_purchase_prod_attributions enable row level security;
alter table public.heap_purchase_prod_deliveries enable row level security;
revoke all on public.heap_purchase_prod_attributions, public.heap_purchase_prod_deliveries from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.heap_purchase_prod_attributions to service_role;
grant select, insert, update on public.heap_purchase_prod_deliveries to service_role;
select cron.schedule('heap-purchase-prod-cleanup','*/5 * * * *', $job$delete from public.heap_purchase_prod_attributions where expires_at <= now() or revoked_at is not null; delete from public.heap_purchase_prod_deliveries where created_at < now() - interval '7 days';$job$);

-- Baseline: heap_purchase_dev_atomic_attribution
create function public.heap_purchase_prod_capture(p_reference_hash text,p_checkout_hash text) returns boolean language plpgsql security invoker set search_path = '' as $$
declare v_user text; v_expiry timestamptz; v_now timestamptz;
begin
 if p_reference_hash is null or p_checkout_hash is null or p_reference_hash !~ '^[a-f0-9]{64}$' or p_checkout_hash !~ '^[a-f0-9]{64}$' then return false; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('heap-purchase-prod:'||p_reference_hash,0));
 select heap_user_id,expires_at into v_user,v_expiry from public.heap_checkout_prod_references where reference_hash=p_reference_hash for update;
 v_now:=clock_timestamp();
 if not found or v_expiry<=v_now then return false; end if;
 insert into public.heap_purchase_prod_attributions(checkout_hash,reference_hash,heap_user_id,consent_confirmed_at,created_at,expires_at) values(p_checkout_hash,p_reference_hash,v_user,v_now,v_now,v_now+interval '24 hours') on conflict(checkout_hash) do nothing;
 return exists(select 1 from public.heap_purchase_prod_attributions where checkout_hash=p_checkout_hash and reference_hash=p_reference_hash and revoked_at is null and expires_at>v_now);
end; $$;
create function public.heap_purchase_prod_revoke(p_reference_hash text) returns boolean language plpgsql security invoker set search_path = '' as $$
begin
 if p_reference_hash is null or p_reference_hash !~ '^[a-f0-9]{64}$' then return false; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('heap-purchase-prod:'||p_reference_hash,0));
 delete from public.heap_checkout_prod_references where reference_hash=p_reference_hash;
 update public.heap_purchase_prod_attributions set revoked_at=clock_timestamp() where reference_hash=p_reference_hash and revoked_at is null;
 return true;
end; $$;
revoke all on function public.heap_purchase_prod_capture(text,text),public.heap_purchase_prod_revoke(text) from public,anon,authenticated,service_role;
grant execute on function public.heap_purchase_prod_capture(text,text),public.heap_purchase_prod_revoke(text) to service_role;
grant update on public.heap_checkout_prod_references to service_role;

-- Baseline: heap_purchase_dev_signal_storage
create table public.heap_purchase_prod_completion_signals (
 checkout_hash text primary key references public.heap_purchase_prod_attributions(checkout_hash) on delete cascade,
 received_at timestamptz not null default now()
);
create table public.heap_purchase_prod_paid_signals (
 order_hash text primary key check(order_hash ~ '^[a-f0-9]{64}$'),
 checkout_hash text not null unique check(checkout_hash ~ '^[a-f0-9]{64}$'),
 order_value numeric(18,4) not null check(order_value>=0),
 currency text not null check(currency ~ '^[A-Z]{3}$'),
 item_count integer not null check(item_count>=0),
 is_preorder boolean not null,
 discount_amount numeric(18,4) not null check(discount_amount>=0),
 received_at timestamptz not null default now()
);
alter table public.heap_purchase_prod_completion_signals enable row level security;
alter table public.heap_purchase_prod_paid_signals enable row level security;
revoke all on public.heap_purchase_prod_completion_signals,public.heap_purchase_prod_paid_signals from public,anon,authenticated,service_role;
grant select,insert,delete on public.heap_purchase_prod_completion_signals,public.heap_purchase_prod_paid_signals to service_role;
create index on public.heap_purchase_prod_paid_signals(received_at);
select cron.schedule('heap-purchase-prod-signal-cleanup','*/5 * * * *',$job$delete from public.heap_purchase_prod_paid_signals where received_at < now()-interval '30 minutes'; delete from public.heap_purchase_prod_completion_signals where received_at < now()-interval '30 minutes';$job$);

-- Baseline: heap_purchase_dev_complete_rpc
create function public.heap_purchase_prod_complete(p_reference_hash text,p_checkout_hash text) returns boolean language plpgsql security invoker set search_path='' as $$
declare v_now timestamptz;
begin
 if p_reference_hash is null or p_checkout_hash is null or p_reference_hash !~ '^[a-f0-9]{64}$' or p_checkout_hash !~ '^[a-f0-9]{64}$' then return false; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('heap-purchase-prod:'||p_reference_hash,0));
 perform 1 from public.heap_checkout_prod_references where reference_hash=p_reference_hash and expires_at>clock_timestamp() for update;
 if not found then return false; end if;
 v_now:=clock_timestamp();
 if not exists(select 1 from public.heap_purchase_prod_attributions where checkout_hash=p_checkout_hash and reference_hash=p_reference_hash and revoked_at is null and expires_at>v_now) then return false; end if;
 insert into public.heap_purchase_prod_completion_signals(checkout_hash,received_at) values(p_checkout_hash,v_now) on conflict(checkout_hash) do nothing;
 return exists(select 1 from public.heap_purchase_prod_completion_signals where checkout_hash=p_checkout_hash and received_at>v_now-interval '30 minutes');
end; $$;
revoke all on function public.heap_purchase_prod_complete(text,text) from public,anon,authenticated,service_role;
grant execute on function public.heap_purchase_prod_complete(text,text) to service_role;

-- Baseline: heap_purchase_dev_claim_rpc
create function public.heap_purchase_prod_claim(p_checkout_hash text) returns jsonb language plpgsql security invoker set search_path='' as $$
declare a public.heap_purchase_prod_attributions%rowtype; p public.heap_purchase_prod_paid_signals%rowtype; v_now timestamptz; v_ref text;
begin
 if p_checkout_hash is null or p_checkout_hash !~ '^[a-f0-9]{64}$' then return null; end if;
 select reference_hash into v_ref from public.heap_purchase_prod_attributions where checkout_hash=p_checkout_hash;
 if not found then return null; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('heap-purchase-prod:'||v_ref,0));
 v_now:=clock_timestamp();
 select * into a from public.heap_purchase_prod_attributions where checkout_hash=p_checkout_hash and reference_hash=v_ref and revoked_at is null and expires_at>v_now;
 if not found then return null; end if;
 if not exists(select 1 from public.heap_checkout_prod_references where reference_hash=v_ref and expires_at>v_now) then return null; end if;
 if not exists(select 1 from public.heap_purchase_prod_completion_signals where checkout_hash=p_checkout_hash and received_at>v_now-interval '30 minutes') then return null; end if;
 select * into p from public.heap_purchase_prod_paid_signals where checkout_hash=p_checkout_hash and received_at>v_now-interval '30 minutes';
 if not found then return null; end if;
 insert into public.heap_purchase_prod_deliveries(order_hash,status) values(p.order_hash,'pending') on conflict(order_hash) do nothing;
 if not found then return null; end if;
 return jsonb_build_object('order_hash',p.order_hash,'heap_user_id',a.heap_user_id,'order_value',p.order_value,'currency',p.currency,'item_count',p.item_count,'is_preorder',p.is_preorder,'discount_amount',p.discount_amount);
end; $$;
revoke all on function public.heap_purchase_prod_claim(text) from public,anon,authenticated,service_role;
grant execute on function public.heap_purchase_prod_claim(text) to service_role;
COMMIT;
