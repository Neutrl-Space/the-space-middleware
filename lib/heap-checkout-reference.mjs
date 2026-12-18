import { randomBytes, createHash, createHmac } from 'node:crypto';

const hash = value => createHash('sha256').update(value).digest('hex');
const validId = value => typeof value === 'string' && /^[1-9][0-9]{0,19}$/.test(value);
const validReference = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

// Store adapter must implement atomic rate limits and expiring reference storage.
// Browser assertions are untrusted; this is Development telemetry, not proof of checkout.
export function createCheckoutReferenceService({ store, secret, now = Date.now, random = randomBytes }) {
  if (!store || typeof secret !== 'string' || secret.length < 32) throw new Error('Missing reference configuration');
  const rateKey = value => createHmac('sha256', secret).update(value).digest('hex');
  async function allowed(action, clientKey) {
    if (typeof clientKey !== 'string' || !clientKey || clientKey.length > 256) return false;
    return (await store.consumeRateLimit(rateKey(action + ':global'), 120, 60)) === true &&
      (await store.consumeRateLimit(rateKey(action + ':' + clientKey), 10, 60)) === true;
  }
  return {
    async issue({ userId, analyticsAllowed, clientKey }) {
      if (!validId(userId) || analyticsAllowed !== true) return { status: 400 };
      if (!await allowed('issue', clientKey)) return { status: 429 };
      const reference = random(32).toString('hex');
      const expiresAt = now() + 30 * 60 * 1000;
      await store.insert({ referenceHash: hash(reference), userId, expiresAt });
      return { status: 200, reference, expiresAt };
    },
    async resolve({ reference, analyticsAllowed, clientKey }) {
      if (!validReference(reference) || analyticsAllowed !== true) return { status: 400 };
      if (!await allowed('resolve', clientKey)) return { status: 429 };
      const record = await store.find(hash(reference));
      if (!record || !validId(record.userId) || !Number.isFinite(record.expiresAt) || record.expiresAt <= now()) return { status: 404 };
      return { status: 200, userId: record.userId, idempotencyKey: 'ns-dev-checkout-ref-' + hash(reference) };
    }
  };
}
