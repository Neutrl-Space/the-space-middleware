// REVIEW DRAFT: do not replace the live custom pixel until approved and tested.
// Preserve the existing legacy checkout-started route when migrating the live pixel.
const productionEnabled = false;
const routes = [
  { key: 'ns_heap_purchase_dev_ref', endpoint: 'https://the-space-middleware-awy44dqzt-mudiigbinoba-1086s-projects.vercel.app/api/analytics/checkout-pixel' },
  ...(productionEnabled ? [{ key: 'ns_heap_purchase_prod_ref', endpoint: 'https://the-space-middleware.vercel.app/api/analytics/checkout-pixel' }] : [])
];
let allowed = init.customerPrivacy?.analyticsProcessingAllowed === true;
let epoch = 0;
api.customerPrivacy.subscribe('visitorConsentCollected', event => {
  allowed = event.customerPrivacy?.analyticsProcessingAllowed === true;
  epoch++;
});
async function send(event, complete) {
  const started = epoch;
  if (!allowed) return;
  const checkout = event.data?.checkout;
  if (typeof checkout?.token !== 'string' || !checkout.token) return;
  const attrs = Array.isArray(checkout.attributes) ? checkout.attributes : [];
  const matches = routes.map(route => ({ ...route, reference: attrs.find(a => a.key === route.key)?.value }))
    .filter(route => typeof route.reference === 'string' && /^[a-f0-9]{64}$/.test(route.reference));
  // Ambiguous environment: fail closed rather than send to both.
  if (matches.length !== 1) return;
  try {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(checkout.token));
    const checkoutFingerprint = Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
    if (!allowed || started !== epoch) return;
    const { endpoint, reference } = matches[0];
    await fetch(endpoint, { method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reference, checkoutFingerprint, analyticsAllowed: true, ...(complete ? { action: 'complete' } : {}) }) });
  } catch (_) { /* Never interrupt checkout. */ }
}
analytics.subscribe('checkout_started', event => send(event, false));
analytics.subscribe('checkout_completed', event => send(event, true));
