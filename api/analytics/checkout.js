const { timingSafeEqual, createHash } = require('node:crypto');

// Manual development diagnostic only. Never enable on production deployments.
module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (process.env.VERCEL_ENV === 'production' ||
      process.env.HEAP_CHECKOUT_DEV_ENABLED !== 'true' ||
      !process.env.HEAP_CHECKOUT_DEV_SECRET) {
    return res.status(404).json({ error: 'Not found' });
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const digest = value => createHash('sha256').update(value).digest();
  const authorization = req.headers.authorization || '';
  if (!timingSafeEqual(digest(String(authorization)),
      digest('Bearer ' + process.env.HEAP_CHECKOUT_DEV_SECRET))) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some(k => !['userId', 'eventId', 'analyticsAllowed'].includes(k)) ||
      body.analyticsAllowed !== true ||
      typeof body.userId !== 'string' || !/^[0-9]{1,16}$/.test(body.userId) ||
      !Number.isSafeInteger(Number(body.userId)) || Number(body.userId) <= 0 ||
      typeof body.eventId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(body.eventId)) {
    return res.status(400).json({ error: 'Invalid diagnostic payload' });
  }
  try {
    const response = await fetch('https://heapanalytics.com/api/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        app_id: '1742238913',
        user_id: body.userId,
        event: 'Store - Checkout Started',
        idempotency_key: 'ns-dev-checkout-' + createHash('sha256')
          .update(body.userId + ':' + body.eventId).digest('hex'),
        properties: { source: 'manual_checkout_diagnostic' }
      })
    });
    if (!response.ok) return res.status(502).json({ error: 'Analytics delivery failed' });
    return res.status(200).json({ accepted: true });
  } catch {
    return res.status(502).json({ error: 'Analytics delivery failed' });
  }
};
