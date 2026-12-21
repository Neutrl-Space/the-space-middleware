import { purchaseConfig } from './heap-purchase-config.mjs';
import { referenceHash, purchaseCheckoutHash } from './heap-purchase-attribution.mjs';
import { createHmac } from 'node:crypto';
import { createCheckoutReferenceService } from './heap-checkout-reference.mjs';
import { createCheckoutReferenceStore } from './heap-checkout-store.mjs';

// Opaque sandbox origins are not authentication. Reference is a bearer capability.
export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  const production = process.env.VERCEL_ENV === 'production';
  const config = production ? purchaseConfig() : null;
  const mode = production ? 'prod' : 'dev';
  const secret = production ? config?.checkoutSecret : process.env.HEAP_CHECKOUT_DEV_SECRET;
  if(production ? !config?.checkoutEnabled || !config.deliveryEnabled : process.env.VERCEL_ENV !== 'preview' || process.env.HEAP_CHECKOUT_AUTO_DEV_ENABLED !== 'true' || !secret) return res.status(404).json({error:'Not found'});
  if(req.headers.origin !== 'null') return res.status(403).json({error:'Origin not allowed'});
  res.setHeader('Access-Control-Allow-Origin','null');
  res.setHeader('Vary','Origin');
  res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers','Content-Type');
  if(req.method==='OPTIONS') return res.status(204).end();
  if(req.method!=='POST') return res.status(405).json({error:'Method not allowed'});
  const clientKey=req.headers['x-vercel-forwarded-for'];
  if(typeof clientKey!=='string'||!clientKey||clientKey.length>256) return res.status(403).json({error:'Client unavailable'});
  const b=req.body;
  if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>!['reference','analyticsAllowed','checkoutFingerprint','action'].includes(k))||typeof b.reference!=='string'||!/^[a-f0-9]{64}$/.test(b.reference)||b.analyticsAllowed!==true||typeof b.checkoutFingerprint!=='string'||!/^[a-f0-9]{64}$/.test(b.checkoutFingerprint)) return res.status(400).json({error:'Invalid request'});
  if(b.action!==undefined && b.action!=='complete') return res.status(400).json({error:'Invalid action'});
  if(b.action==='complete' && !production && process.env.HEAP_PURCHASE_DEV_ENABLED!=='true') return res.status(404).json({error:'Not found'});
  try {
    const {createClient}=await import('@supabase/supabase-js');
    const supabase=createClient(process.env.SUPABASE_URL,process.env.SUPABASE_SERVICE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
    const service=createCheckoutReferenceService({store:createCheckoutReferenceStore(supabase,mode),secret});
    const result=await service.resolve({reference:b.reference,analyticsAllowed:true,clientKey});
    if(result.status!==200) return res.status(result.status).json({error:'Reference request rejected'});
    if(b.action==='complete') {
      const hash=purchaseCheckoutHash(b.checkoutFingerprint,secret);
      const {data,error}=await supabase.rpc(`heap_purchase_${mode}_complete`,{p_reference_hash:referenceHash(b.reference),p_checkout_hash:hash});
      if(error) throw new Error('Completion unavailable');
      if(data!==true) return res.status(409).json({error:'Completion rejected'});
      const {deliverPurchase}=await import('./heap-purchase-delivery.mjs');
      const deliveryStatus=await deliverPurchase(supabase,hash);
      return res.status(200).json({accepted:true,deliveryStatus});
    }
    if (production || process.env.HEAP_PURCHASE_DEV_ENABLED === 'true') {
      const {data,error} = await supabase.rpc(`heap_purchase_${mode}_capture`,{p_reference_hash:referenceHash(b.reference),p_checkout_hash:purchaseCheckoutHash(b.checkoutFingerprint,secret)});
      if (error) throw new Error('Purchase attribution unavailable');
      if (data !== true) return res.status(409).json({error:'Attribution rejected'});
    }
    const checkoutHash=createHmac('sha256',secret).update('checkout:'+b.checkoutFingerprint).digest('hex');
    const ledger=supabase.from(`heap_checkout_${mode}_deliveries`);
    const {error:claimError}=await ledger.insert({checkout_hash:checkoutHash,status:'pending'});
    if(claimError?.code==='23505') {
      const {data,error}=await ledger.select('status').eq('checkout_hash',checkoutHash).single();
      if(error) throw new Error('Ledger lookup failed');
      return res.status(data.status==='delivered'?200:202).json({accepted:data.status==='delivered',duplicate:true,status:data.status});
    }
    if(claimError) throw new Error('Ledger reservation failed');
    async function mark(status) {
      const {error}=await ledger.update({status,updated_at:new Date().toISOString()}).eq('checkout_hash',checkoutHash).eq('status','pending');
      if(error) throw new Error('Ledger update failed');
    }
    try {
    const upstream=await fetch('https://heapanalytics.com/api/track',{method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(8000),body:JSON.stringify({app_id:production ? config.heapAppId : '1742238913',user_id:result.userId,event:'Store - Checkout Started',idempotency_key:`ns-${mode}-checkout-`+checkoutHash,properties:{source:production ? 'checkout_pixel_prod' : 'checkout_pixel_dev'}})});
    await mark(upstream.ok?'delivered':'uncertain');
    return upstream.ok?res.status(200).json({accepted:true,duplicate:false}):res.status(502).json({error:'Analytics delivery uncertain'});
    } catch (_) {
      try { await mark('uncertain'); } catch (_) { /* Pending also suppresses retries. */ }
      return res.status(503).json({error:'Analytics delivery uncertain'});
    }
  } catch (_) {
    console.error('[heap-checkout-pixel-dev] Delivery unavailable');
    return res.status(503).json({error:'Analytics unavailable'});
  }
}
