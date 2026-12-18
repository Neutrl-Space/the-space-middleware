import test from 'node:test';
import assert from 'node:assert/strict';
import { createCheckoutReferenceService } from '../lib/heap-checkout-reference.mjs';
import handler from '../lib/heap-checkout-auto.mjs';
function fixture(){
 let time=1700000000000; const records=new Map(),counts=new Map();
 const store={async consumeRateLimit(k,l){const n=(counts.get(k)||0)+1;counts.set(k,n);return n<=l;},async insert(r){records.set(r.referenceHash,r);},async find(k){return records.get(k);}};
 return {records,advance:n=>time+=n,service:createCheckoutReferenceService({store,secret:'x'.repeat(32),now:()=>time})};
}
const input={userId:'1234567890123456',analyticsAllowed:true,clientKey:'test-client'};
test('reference is opaque and resolves with stable deduplication key',async()=>{
 const {service,records}=fixture();const a=await service.issue(input);
 assert.equal(a.status,200);assert.match(a.reference,/^[a-f0-9]{64}$/);assert.equal(records.has(a.reference),false);
 const b=await service.resolve({...input,reference:a.reference});const c=await service.resolve({...input,reference:a.reference});
 assert.equal(b.userId,input.userId);assert.equal(b.idempotencyKey,c.idempotencyKey);
});
test('expired and revoked references cannot resolve',async()=>{
 const {service,advance,records}=fixture();const a=await service.issue(input);
 advance(30*60*1000);assert.equal((await service.resolve({...input,reference:a.reference})).status,404);
 const b=await service.issue(input);records.clear();assert.equal((await service.resolve({...input,reference:b.reference})).status,404);
});
test('invalid input and absent consent rejected',async()=>{
 const {service}=fixture();
 for(const v of [false,undefined,'true']) assert.equal((await service.issue({...input,analyticsAllowed:v})).status,400);
 assert.equal((await service.issue({...input,userId:'invalid'})).status,400);
 const a=await service.issue(input);assert.equal((await service.resolve({...input,reference:a.reference,analyticsAllowed:false})).status,400);
 assert.equal((await service.resolve({...input,reference:'invalid'})).status,400);
});
test('per-client and global rate limits enforced by service',async()=>{
 const {service}=fixture();
 for(let i=0;i<10;i++) assert.equal((await service.issue(input)).status,200);
 assert.equal((await service.issue(input)).status,429);
 const f=fixture();for(let i=0;i<120;i++) assert.equal((await f.service.issue({...input,clientKey:'client-'+i})).status,200);
 assert.equal((await f.service.issue({...input,clientKey:'new'})).status,429);
});
test('handler blocks production, disabled preview, unapproved origins and malformed requests',async()=>{
 const names=['VERCEL_ENV','HEAP_CHECKOUT_AUTO_DEV_ENABLED','HEAP_CHECKOUT_DEV_SECRET','HEAP_CHECKOUT_DEV_ORIGINS'];const old=names.map(k=>process.env[k]);
 async function call(req){let status;const res={setHeader(){},status(n){status=n;return this;},json(){return status;},end(){return status;}};return handler(req,res);}
 const req={method:'POST',headers:{origin:'https://example.test','x-vercel-forwarded-for':'192.0.2.1'},body:{action:'issue',extra:true}};
 try{
 Object.assign(process.env,{VERCEL_ENV:'production',HEAP_CHECKOUT_AUTO_DEV_ENABLED:'true',HEAP_CHECKOUT_DEV_SECRET:'x'.repeat(32),HEAP_CHECKOUT_DEV_ORIGINS:'https://example.test'});
 assert.equal(await call(req),404);process.env.VERCEL_ENV='preview';process.env.HEAP_CHECKOUT_AUTO_DEV_ENABLED='false';assert.equal(await call(req),404);
 process.env.HEAP_CHECKOUT_AUTO_DEV_ENABLED='true';assert.equal(await call({...req,headers:{origin:'null'}}),403);
 assert.equal(await call({...req,method:'OPTIONS'}),204);assert.equal(await call(req),400);
 }finally{names.forEach((k,i)=>old[i]===undefined?delete process.env[k]:process.env[k]=old[i]);}
});
