import { purchaseConfig } from './heap-purchase-config.mjs';
import { createHash } from 'node:crypto';
import { createCheckoutReferenceService } from './heap-checkout-reference.mjs';
import { createCheckoutReferenceStore } from './heap-checkout-store.mjs';

// Disabled by default; never route production telemetry through this experiment.
export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  const production = process.env.VERCEL_ENV === 'production';
  const config = production ? purchaseConfig() : null;
  const mode = production ? 'prod' : 'dev';
  const secret = production ? config?.checkoutSecret : process.env.HEAP_CHECKOUT_DEV_SECRET;
  if (production ? !config?.checkoutEnabled : process.env.VERCEL_ENV !== 'preview' || process.env.HEAP_CHECKOUT_AUTO_DEV_ENABLED !== 'true' || !secret) return res.status(404).json({error:'Not found'});
  const origin = req.headers.origin;
  const origins = production ? config.origins : (process.env.HEAP_CHECKOUT_DEV_ORIGINS || '').split(',').map(s=>s.trim()).filter(Boolean);
  if (!origin || origin === 'null' || !origins.includes(origin)) return res.status(403).json({error:'Origin not allowed'});
  res.setHeader('Access-Control-Allow-Origin',origin);
  res.setHeader('Vary','Origin');
  res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers','Content-Type');
  if(req.method==='OPTIONS') return res.status(204).end();
  if(req.method!=='POST') return res.status(405).json({error:'Method not allowed'});
  const clientKey = req.headers['x-vercel-forwarded-for'];
  if(typeof clientKey!=='string' || !clientKey || clientKey.length>256) return res.status(403).json({error:'Client unavailable'});
  const b=req.body;
  if(!b || typeof b!=='object' || Array.isArray(b)) return res.status(400).json({error:'Invalid request'});
  const keys={issue:['action','userId','analyticsAllowed'],resolve:['action','reference','analyticsAllowed'],revoke:['action','reference']};
  if(!Object.hasOwn(keys,b.action) || Object.keys(b).some(k=>!keys[b.action].includes(k))) return res.status(400).json({error:'Invalid request'});
  if (production && b.action === 'resolve') return res.status(404).json({error:'Not found'});
  let stage = 'supabase_init';
  try {
    const { createClient } = await import('@supabase/supabase-js');
    const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
    stage = 'service_init';
    const store=createCheckoutReferenceStore(supabase,mode);
    const service=createCheckoutReferenceService({store,secret});
    stage = 'reference_' + b.action;
    if(b.action==='revoke'){
      if(typeof b.reference!=='string'||!/^[a-f0-9]{64}$/.test(b.reference)) return res.status(400).json({error:'Invalid request'});
      // Apply the same durable limiter to revocation, without requiring consent.
      const {createHmac}=await import('node:crypto');
      const key=v=>createHmac('sha256',secret).update(v).digest('hex');
      if(!await store.consumeRateLimit(key('revoke:global'),120,60)||!await store.consumeRateLimit(key('revoke:'+clientKey),10,60)) return res.status(429).json({error:'Rate limited'});
      const referenceHash = createHash('sha256').update(b.reference).digest('hex');
      if (production || process.env.HEAP_PURCHASE_DEV_ENABLED === 'true') {
        const {data,error} = await supabase.rpc(`heap_purchase_${mode}_revoke`,{p_reference_hash:referenceHash});
        if (error || data !== true) throw new Error('Purchase attribution revocation unavailable');
      } else await store.revoke(referenceHash);
      return res.status(200).json({accepted:true});
    }
    const result=await service[b.action]({...b,clientKey});
    if(result.status!==200) return res.status(result.status).json({error:'Reference request rejected'});
    if(b.action==='issue') return res.status(200).json({reference:result.reference,expiresAt:result.expiresAt});
    stage = 'heap_delivery';
    const upstream=await fetch('https://heapanalytics.com/api/track',{
      method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(8000),
      body:JSON.stringify({app_id:'1742238913',user_id:result.userId,event:'Store - Checkout Started',idempotency_key:result.idempotencyKey,properties:{source:'checkout_pixel_dev'}})
    });
    return upstream.ok?res.status(200).json({accepted:true}):res.status(502).json({error:'Analytics delivery failed'});
  } catch (error) {
    const known = ['Checkout rate limit unavailable','Checkout reference storage unavailable','Checkout reference lookup unavailable','Checkout reference revocation unavailable','Missing reference configuration'];
    console.error('[heap-checkout-dev]', { stage, reason: known.includes(error?.message) ? error.message : 'Unexpected failure', errorType: error instanceof TypeError ? 'TypeError' : error instanceof RangeError ? 'RangeError' : 'Other' });
    return res.status(503).json({error:'Analytics unavailable'});
  }
}
