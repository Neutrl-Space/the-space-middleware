// Configuration scaffold only: existing handlers remain preview-only until explicitly wired.
export function purchaseConfig(env = process.env) {
  const production = env.VERCEL_ENV === 'production';
  if (!production && env.VERCEL_ENV !== 'preview') return null;
  const suffix = production ? 'PROD' : 'DEV';
  const enabled = env['HEAP_PURCHASE_' + suffix + '_ENABLED'] === 'true';
  const deliveryEnabled = enabled && env['HEAP_PURCHASE_DELIVERY_' + suffix + '_ENABLED'] === 'true';
  const checkoutEnabled = enabled && env['HEAP_CHECKOUT_AUTO_' + suffix + '_ENABLED'] === 'true';
  const checkoutSecret = env['HEAP_CHECKOUT_' + suffix + '_SECRET'];
  const webhookSecret = production ? env.SHOPIFY_WEBHOOK_PROD_SECRET : env.SHOPIFY_WEBHOOK_SECRET;
  if (!enabled || typeof checkoutSecret !== 'string' || checkoutSecret.length < 32 || !webhookSecret) return null;
  if (production && env.HEAP_CHECKOUT_DEV_SECRET && checkoutSecret === env.HEAP_CHECKOUT_DEV_SECRET) return null;
  return Object.freeze({
    production, deliveryEnabled, checkoutEnabled, checkoutSecret, webhookSecret,
    heapAppId: production ? '1123811653' : '1742238913',
    storagePrefix: production ? 'heap_purchase_prod_' : 'heap_purchase_dev_',
    origins: Object.freeze((env['HEAP_CHECKOUT_' + suffix + '_ORIGINS'] || '').split(',').map(s => s.trim()).filter(Boolean)),
    testOrdersOnly: !production
  });
}
