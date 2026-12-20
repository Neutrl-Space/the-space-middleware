const { createHash, createHmac, timingSafeEqual } = require('node:crypto');

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const secret = process.env.SHOPIFY_WEBHOOK_SECRET;
  if (process.env.VERCEL_ENV !== 'preview' || process.env.HEAP_PURCHASE_DEV_ENABLED !== 'true' || !secret) return res.status(404).end();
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
    // Reception diagnostic only: never forward or persist order payloads.
    const eligible = order.financial_status === 'paid' && order.source_name === 'web' && order.test === true;
    if (!eligible) return res.status(200).json({ verified: true, eligibleTestOrder: false, diagnosticOnly: true });
    const token = order.checkout_token;
    if (typeof token !== 'string' || !token.length || token.length > 1024) return res.status(200).json({verified:true,eligibleTestOrder:true,diagnosticOnly:true,identityStatus:'missing_checkout_token'});
    const { purchaseCheckoutHash } = await import('../lib/heap-purchase-attribution.mjs');
    const fingerprint = createHash('sha256').update(token,'utf8').digest('hex');
    const checkoutHash = purchaseCheckoutHash(fingerprint,process.env.HEAP_CHECKOUT_DEV_SECRET);
    const { createClient } = await import('@supabase/supabase-js');
    const db = createClient(process.env.SUPABASE_URL,process.env.SUPABASE_SERVICE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
    const {data,error} = await db.from('heap_purchase_dev_attributions').select('checkout_hash').eq('checkout_hash',checkoutHash).is('revoked_at',null).gt('expires_at',new Date().toISOString()).maybeSingle();
    if (error) return res.status(503).end();
    return res.status(200).json({verified:true,eligibleTestOrder:true,diagnosticOnly:true,identityStatus:data?'active_match':'no_active_match'});
  } catch (_) {
    return res.status(503).end();
  }
};
module.exports.config = { api: { bodyParser: false } };
