import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAttribution, eligibleAttribution, purchaseCheckoutHash, referenceHash } from '../lib/heap-purchase-attribution.mjs';
const now=Date.parse('2026-12-20T12:00:00Z');
const input={reference:'a'.repeat(64),fingerprint:'b'.repeat(64),userId:'1234567890123456789',analyticsAllowed:true,secret:'s'.repeat(32),now};
const row=()=>buildAttribution(input);
const valid={freshConsent:true,verifiedBinding:true,now};
test('attribution stores hashes and preserves exact visitor ID',()=>{
 const r=row(); assert.equal(r.reference_hash,referenceHash(input.reference)); assert.equal(r.checkout_hash,purchaseCheckoutHash(input.fingerprint,input.secret)); assert.notEqual(r.reference_hash,input.reference); assert.notEqual(r.checkout_hash,input.fingerprint); assert.equal(r.heap_user_id,input.userId); assert.equal(Date.parse(r.expires_at)-now,86400000);
});
test('checkout hash stable and separated by secret and checkout',()=>{
 assert.equal(row().checkout_hash,row().checkout_hash);
 assert.notEqual(row().checkout_hash,purchaseCheckoutHash('c'.repeat(64),input.secret));
 assert.notEqual(row().checkout_hash,purchaseCheckoutHash(input.fingerprint,'t'.repeat(32)));
});
test('invalid inputs rejected',()=>{
 for(const patch of [{analyticsAllowed:false},{userId:123},{userId:'0'},{reference:'bad'},{fingerprint:'bad'},{secret:'short'}]) assert.throws(()=>buildAttribution({...input,...patch}));
});
test('fresh consent and verified binding both required',()=>{
 assert.equal(eligibleAttribution(row(),valid),true);
 assert.equal(eligibleAttribution(row(),{...valid,freshConsent:false}),false);
 assert.equal(eligibleAttribution(row(),{...valid,verifiedBinding:false}),false);
 assert.equal(eligibleAttribution(row()),false);
});
test('expired, revoked, missing and malformed attribution rejected',()=>{
 assert.equal(eligibleAttribution(row(),{...valid,now:now+86400000}),false);
 assert.equal(eligibleAttribution({...row(),revoked_at:new Date(now).toISOString()},valid),false);
 assert.equal(eligibleAttribution(null,valid),false);
 assert.equal(eligibleAttribution({...row(),expires_at:'invalid'},valid),false);
 assert.equal(eligibleAttribution({...row(),heap_user_id:'bad'},valid),false);
});
