import test from 'node:test';
import assert from 'node:assert/strict';
import {deliverPurchase} from '../lib/heap-purchase-delivery.mjs';

test('purchase delivery safeguards',async t=>{
 const keys=['VERCEL_ENV','HEAP_PURCHASE_DEV_ENABLED','HEAP_PURCHASE_DELIVERY_DEV_ENABLED'];
 const old=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
 const originalFetch=globalThis.fetch;
 t.after(()=>{for(const k of keys){if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];}globalThis.fetch=originalFetch;});
 Object.assign(process.env,{VERCEL_ENV:'preview',HEAP_PURCHASE_DEV_ENABLED:'true',HEAP_PURCHASE_DELIVERY_DEV_ENABLED:'true'});
 const claim={order_hash:'a'.repeat(64),heap_user_id:'123',order_value:175,currency:'USD',item_count:1,is_preorder:true,discount_amount:0};
 function mock({available=true,active=true,reference=true,upstream=200,fail=false}={}){
  const calls={rpc:0,fetch:0,marks:[]};let reserved=false;
  globalThis.fetch=async(url,opts)=>{calls.fetch++;calls.payload=JSON.parse(opts.body);if(fail)throw Error('network');return {ok:upstream===200};};
  const db={async rpc(){calls.rpc++;if(!available||reserved)return {data:null};reserved=true;return {data:claim};},from(table){const q={select(){return q;},eq(){return q;},is(){return q;},gt(){return q;},update(v){calls.marks.push(v.status);return q;},async single(){return {data:{order_hash:claim.order_hash}};},async maybeSingle(){return {data:(table==='heap_checkout_dev_references'?reference:active)?{reference_hash:'b'.repeat(64)}:null};}};return q;}};
  return {db,calls};
 }
 await t.test('production blocked',async()=>{const {db,calls}=mock();process.env.VERCEL_ENV='production';assert.equal(await deliverPurchase(db,'x'),'disabled');assert.equal(calls.rpc,0);process.env.VERCEL_ENV='preview';});
 await t.test('flag disabled',async()=>{const {db,calls}=mock();process.env.HEAP_PURCHASE_DELIVERY_DEV_ENABLED='false';assert.equal(await deliverPurchase(db,'x'),'disabled');assert.equal(calls.rpc,0);process.env.HEAP_PURCHASE_DELIVERY_DEV_ENABLED='true';});
 await t.test('missing signals or prior claim',async()=>{const {db,calls}=mock({available:false});assert.equal(await deliverPurchase(db,'x'),'not_claimed');assert.equal(calls.fetch,0);});
 await t.test('successful delivery and duplicate',async()=>{const {db,calls}=mock();assert.equal(await deliverPurchase(db,'x'),'delivered');assert.equal(await deliverPurchase(db,'x'),'not_claimed');assert.equal(calls.fetch,1);assert.equal(calls.payload.app_id,'1742238913');assert.equal(calls.payload.event,'Store - Purchase Completed');assert.equal(calls.payload.idempotency_key,'ns-dev-purchase-'+claim.order_hash);assert.deepEqual(calls.marks,['delivered']);});
 await t.test('revoked attribution',async()=>{const {db,calls}=mock({active:false});assert.equal(await deliverPurchase(db,'x'),'uncertain');assert.equal(calls.fetch,0);});
 await t.test('expired reference',async()=>{const {db,calls}=mock({reference:false});assert.equal(await deliverPurchase(db,'x'),'uncertain');assert.equal(calls.fetch,0);});
 await t.test('upstream failure',async()=>{const {db,calls}=mock({upstream:500});assert.equal(await deliverPurchase(db,'x'),'uncertain');assert.equal(await deliverPurchase(db,'x'),'not_claimed');assert.equal(calls.fetch,1);assert.deepEqual(calls.marks,['uncertain']);});
 await t.test('network failure',async()=>{const {db,calls}=mock({fail:true});assert.equal(await deliverPurchase(db,'x'),'uncertain');assert.deepEqual(calls.marks,['uncertain']);});
});
