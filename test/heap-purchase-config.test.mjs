import test from 'node:test';
import assert from 'node:assert/strict';
import { purchaseConfig } from '../lib/heap-purchase-config.mjs';

const prod = {
  VERCEL_ENV: 'production',
  HEAP_PURCHASE_PROD_ENABLED: 'true',
  HEAP_CHECKOUT_PROD_SECRET: 'p'.repeat(32),
  SHOPIFY_WEBHOOK_PROD_SECRET: 'synthetic-prod',
  HEAP_CHECKOUT_PROD_ORIGINS: 'https://neutrlspaceny.com'
};
const dev = {
  VERCEL_ENV: 'preview',
  HEAP_PURCHASE_DEV_ENABLED: 'true',
  HEAP_CHECKOUT_DEV_SECRET: 'd'.repeat(32),
  SHOPIFY_WEBHOOK_SECRET: 'synthetic-dev'
};
test('purchase config fails closed by default', () => {
  for (const env of [{}, {VERCEL_ENV:'production'}, {VERCEL_ENV:'preview'}, {...prod, VERCEL_ENV:'development'}, {...prod, HEAP_PURCHASE_PROD_ENABLED:'false'}]) assert.equal(purchaseConfig(env), null);
});
test('production rejects missing or short secrets and dev secret fallback', () => {
  for (const overrides of [{HEAP_CHECKOUT_PROD_SECRET:undefined}, {HEAP_CHECKOUT_PROD_SECRET:'short'}, {SHOPIFY_WEBHOOK_PROD_SECRET:undefined, SHOPIFY_WEBHOOK_SECRET:'dev'}, {HEAP_CHECKOUT_DEV_SECRET:prod.HEAP_CHECKOUT_PROD_SECRET}]) assert.equal(purchaseConfig({...prod,...overrides}),null);
});
test('production delivery and checkout flags are independently opt-in', () => {
  const base = purchaseConfig(prod);
  assert.equal(base.deliveryEnabled,false);
  assert.equal(base.checkoutEnabled,false);
  const enabled = purchaseConfig({...prod, HEAP_PURCHASE_DELIVERY_PROD_ENABLED:'true', HEAP_CHECKOUT_AUTO_PROD_ENABLED:'true'});
  assert.equal(enabled.deliveryEnabled,true);
  assert.equal(enabled.checkoutEnabled,true);
});
test('development flags cannot enable production', () => {
  assert.equal(purchaseConfig({...dev,VERCEL_ENV:'production'}),null);
  const c = purchaseConfig({...prod, HEAP_PURCHASE_DELIVERY_DEV_ENABLED:'true', HEAP_CHECKOUT_AUTO_DEV_ENABLED:'true'});
  assert.equal(c.deliveryEnabled,false);
  assert.equal(c.checkoutEnabled,false);
});
test('environment destinations and order policies are isolated', () => {
  const p = purchaseConfig(prod), d = purchaseConfig(dev);
  assert.equal(p.heapAppId,'1123811653');
  assert.equal(d.heapAppId,'1742238913');
  assert.equal(p.storagePrefix,'heap_purchase_prod_');
  assert.equal(d.storagePrefix,'heap_purchase_dev_');
  assert.equal(p.testOrdersOnly,false);
  assert.equal(d.testOrdersOnly,true);
  assert.equal(p.webhookSecret,prod.SHOPIFY_WEBHOOK_PROD_SECRET);
  assert.equal(d.webhookSecret,dev.SHOPIFY_WEBHOOK_SECRET);
});
test('origins are normalized and configuration is immutable', () => {
  const c = purchaseConfig({...prod, HEAP_CHECKOUT_PROD_ORIGINS:' https://neutrlspaceny.com, ,https://example.com '});
  assert.deepEqual(c.origins,['https://neutrlspaceny.com','https://example.com']);
  assert.ok(Object.isFrozen(c));
  assert.ok(Object.isFrozen(c.origins));
});
