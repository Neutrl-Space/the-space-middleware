const { createHash, createHmac, timingSafeEqual } = require('node:crypto');

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const production = process.env.VERCEL_ENV === 'production';
  const config = production ? (await import('../lib/heap-purchase-config.mjs')).purchaseConfig() : null;
  const mode = production ? 'prod' : 'dev';
  const secret = production ? config?.webhookSecret : process.env.SHOPIFY_WEBHOOK_SECRET;
  const checkoutSecret = production ? config?.checkoutSecret : process.env.HEAP_CHECKOUT_DEV_SECRET;
  if (production ? !config?.checkoutEnabled || !config.deliveryEnabled : process.env.VERCEL_ENV !== 'preview' || process.env.HEAP_PURCHASE_DEV_ENABLED !== 'true' || !secret) return res.status(404).end();
  if (req.method !== 'POST') return res.status(405).end();
  const signature = req.headers['x-shopify-hmac-sha256'];
  if (typeof signature !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(signature)) return res.status(401).end();
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      const buffer = Buffer.from(chunk);
      size += buffer.length;
      if (size > 2 * 1024 * 1024) return res.status(413).end();
      chunks.push(buffer);
    }
    const raw = Buffer.concat(chunks);
    const expected = createHmac('sha256', secret).update(raw).digest();
    const supplied = Buffer.from(signature, 'base64');
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return res.status(401).end();
    if (req.headers['x-shopify-shop-domain'] !== 'ac5edf-a9.myshopify.com' || req.headers['x-shopify-topic'] !== 'orders/paid') return res.status(403).end();
    let order;
    try { order = JSON.parse(raw.toString('utf8')); } catch (_) { return res.status(400).end(); }
    if (!order || typeof order !== 'object' || Array.isArray(order)) return res.status(400).end();
    // Separate test and real orders; never persist raw order payloads.
    const eligible = order.financial_status === 'paid' && order.source_name === 'web' && order.test === !production;
    if (!eligible) return res.status(200).json({ verified: true, ...(production ? {eligiblePaidOrder:false} : {eligibleTestOrder:false,diagnosticOnly:true}) });
    const token = order.checkout_token;
    if (typeof token !== 'string' || !token.length || token.length > 1024) return res.status(200).json({verified:true,...(production ? {eligiblePaidOrder:true} : {eligibleTestOrder:true,diagnosticOnly:true}),identityStatus:'missing_checkout_token'});
    const { purchaseCheckoutHash } = await import('../lib/heap-purchase-attribution.mjs');
    const fingerprint = createHash('sha256').update(token,'utf8').digest('hex');
    const checkoutHash = purchaseCheckoutHash(fingerprint,checkoutSecret);
    const { createClient } = await import('@supabase/supabase-js');
    const db = createClient(process.env.SUPABASE_URL,process.env.SUPABASE_SERVICE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
    const {data,error} = await db.from(`heap_purchase_${mode}_attributions`).select('checkout_hash').eq('checkout_hash',checkoutHash).is('revoked_at',null).gt('expires_at',new Date().toISOString()).maybeSingle();
    if (error) return res.status(503).end();
    const diagnostic={verified:true,...(production ? {eligiblePaidOrder:true} : {eligibleTestOrder:true,diagnosticOnly:true}),identityStatus:data?'active_match':'no_active_match'};
    if(!data) return res.status(200).json({...diagnostic,paidSignalStored:false});
    const money=v=>typeof v==='string' && /^\d{1,14}(\.\d{1,4})?$/.test(v);
    const id=typeof order.id==='number' && Number.isSafeInteger(order.id)?String(order.id):order.id;
    const items=order.line_items;
    if(typeof id!=='string'||!/^[1-9]\d{0,19}$/.test(id)||!money(order.total_price)||!money(order.total_discounts)||typeof order.currency!=='string'||!/^[A-Z]{3}$/.test(order.currency)||!Array.isArray(items)||!items.length||items.some(i=>!i||!Number.isSafeInteger(i.quantity)||i.quantity<1)) return res.status(200).json({...diagnostic,paidSignalStored:false,reason:'invalid_order_metrics'});
    const count=items.reduce((n,i)=>n+i.quantity,0);
    if(!Number.isSafeInteger(count)||count>2147483647) return res.status(200).json({...diagnostic,paidSignalStored:false,reason:'invalid_order_metrics'});
    const orderHash=createHmac('sha256',checkoutSecret).update('purchase-order:ac5edf-a9.myshopify.com:'+id).digest('hex');
    const preorder=items.some(i=>Array.isArray(i.properties)&&i.properties.some(p=>p?.name==='Pre-order'&&['Yes','Pre-order'].includes(p.value)));
    const {deliverPurchase}=await import('../lib/heap-purchase-delivery.mjs');
    const ledger=db.from(`heap_purchase_${mode}_paid_signals`);
    const {error:insertError}=await ledger.insert({order_hash:orderHash,checkout_hash:checkoutHash,order_value:order.total_price,currency:order.currency,item_count:count,is_preorder:preorder,discount_amount:order.total_discounts});
    if(insertError?.code==='23505'){
      const {data:existing,error:lookupError}=await ledger.select('order_hash').eq('order_hash',orderHash).eq('checkout_hash',checkoutHash).maybeSingle();
      if(lookupError) return res.status(503).end();
      if(!existing) return res.status(409).json({...diagnostic,paidSignalStored:false,duplicate:false});
      const deliveryStatus=await deliverPurchase(db,checkoutHash);
      return res.status(200).json({...diagnostic,paidSignalStored:true,duplicate:true,deliveryStatus});
    }
    if(insertError) return res.status(503).end();
    const deliveryStatus=await deliverPurchase(db,checkoutHash);
    return res.status(200).json({...diagnostic,paidSignalStored:true,duplicate:false,deliveryStatus});
  } catch (_) {
    return res.status(503).end();
  }
};
module.exports.config = { api: { bodyParser: false } };
