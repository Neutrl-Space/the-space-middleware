# Purchase analytics — release and rollback runbook

Status: preparation only; do not activate without approval. Owner to be assigned by Michelle.

## Evidence
Developer reported npm test: 183 passed, 0 failed, 0 skipped (9.24s), 2026-12-21. Synthetic payment-first, completion-first, duplicate, concurrency and revocation tests passed in Preview before production changes. Actual Shopify payment was deliberately deferred. Production SQL has not been applied.

## Release blockers
- Review final middleware diff, dispatcher routing, webhook secret and table selection, and add production handler-level tests.
- Validate docs/sql/heap-purchase-production-draft.sql in isolated staging, including grants, RLS, RPCs, cleanup and retention.
- Merge legacy checkout-started behavior into docs/shopify/heap-purchase-pixel-draft.js; validate actual Shopify pixel sandbox APIs, consent and reference propagation. Do not paste the draft as-is.
- Validate consent withdrawal during checkout, cross-tab/offline revocation, expired references, and ambiguous references. Define uncertain delivery reconciliation and retention policy.
- Obtain Michelle's approval for an actual test payment in a safe environment. Verify checkout_completed and signed orders/paid correlate to one event, with correct currency and totals. No changes to live payment settings without approval.
- Confirm stable domain https://the-space-middleware.vercel.app and disabled endpoint behavior before activation.

## Configuration (Vercel Production scope only)
Keep HEAP_PURCHASE_PROD_ENABLED, HEAP_PURCHASE_DELIVERY_PROD_ENABLED and HEAP_CHECKOUT_AUTO_PROD_ENABLED false until release. Configure distinct HEAP_CHECKOUT_PROD_SECRET (at least 32 characters), SHOPIFY_WEBHOOK_PROD_SECRET (matching Shopify signing secret), HEAP_CHECKOUT_PROD_ORIGINS=https://neutrlspaceny.com, and existing SUPABASE_URL / SUPABASE_SERVICE_KEY. Never commit secrets; transfer via approved password manager. Production Heap ID 1123811653; development 1742238913. Verify Preview secrets are scoped appropriately.

## Approved activation sequence
1. Review and approve both feature branches, staging tests, and consent/privacy requirements.
2. Apply reviewed production SQL only after backup and explicit approval. Verify permissions and cron jobs.
3. Deploy reviewed middleware with flags off. Confirm ordinary storefront and legacy analytics unchanged.
4. Save current live pixel and theme versions for rollback. Prepare validated combined pixel with production disabled; preserve legacy route.
5. Register approved orders/paid JSON webhook to https://the-space-middleware.vercel.app/api/heap-purchase and verify signing configuration. Coordinate enabling middleware flags, validated pixel production flag, and theme Liquid heap_purchase_production_enabled flag in a controlled release window.
6. Verify real authorized online paid order, one production purchase event, matching consented identity and minimized metrics. Verify no development events leak to production, duplicates are suppressed and declined/abandoned payments do not count. Monitor Sentry, Better Stack, Heap and aggregate delivery ledger. Stop release on failures.

## Rollback
Disable production pixel transmission and theme Liquid gate; disable production delivery flag and redeploy middleware. Disable remaining production flags as needed and remove the purchase webhook. Restore saved pixel/theme versions if needed, preserving existing analytics. Coordinate consent revocation handling before disabling reference endpoints; existing references expire but immediate revocation is not guaranteed when disabled. Do not delete production tables or ledgers blindly; follow approved retention and incident procedure. Verify storefront and checkout still function, production purchase delivery has stopped, and legacy analytics remain intact.

## Known limitations
At-most-one delivery attempt may undercount uncertain deliveries; no automatic replay. Consent can change between final check and network send. Reference expiry and signal retention can exclude long checkouts. Browser consent assertions are not independent proof. Production event accuracy and real payment token correlation remain unverified. Temporary test webhook deletion and cart attribute cleanup should be confirmed. No claim of production readiness or legal compliance.
