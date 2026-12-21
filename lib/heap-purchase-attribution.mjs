import { createHash, createHmac } from 'node:crypto';

const hex = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export const referenceHash = reference => {
  if (!hex(reference)) throw new Error('Invalid reference');
  return createHash('sha256').update(reference).digest('hex');
};
export function purchaseCheckoutHash(fingerprint, secret) {
  if (!hex(fingerprint) || typeof secret !== 'string' || secret.length < 32) throw new Error('Invalid checkout configuration');
  return createHmac('sha256', secret).update('purchase-checkout:'+fingerprint).digest('hex');
}
export function buildAttribution({reference, fingerprint, userId, analyticsAllowed, secret, now=Date.now()}) {
  if (analyticsAllowed !== true || typeof userId !== 'string' || !/^[1-9][0-9]{0,19}$/.test(userId)) throw new Error('Invalid attribution');
  return {
    checkout_hash: purchaseCheckoutHash(fingerprint,secret),
    reference_hash: referenceHash(reference),
    heap_user_id: userId,
    consent_confirmed_at: new Date(now).toISOString(),
    created_at: new Date(now).toISOString(),
    expires_at: new Date(now+86400000).toISOString()
  };
}
// A historical consent assertion alone is insufficient for delivery.
// Caller must establish fresh consent and verified checkout binding.
export function eligibleAttribution(row,{freshConsent=false,verifiedBinding=false,now=Date.now()}={}) {
  return freshConsent === true && verifiedBinding === true && !!row &&
    row.revoked_at == null && Number.isFinite(Date.parse(row.expires_at)) &&
    Date.parse(row.expires_at)>now && typeof row.heap_user_id==='string' &&
    /^[1-9][0-9]{0,19}$/.test(row.heap_user_id);
}
