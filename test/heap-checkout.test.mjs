import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProjectRouter } from '../lib/project-router.js';
const handler = createProjectRouter();

test('development checkout endpoint', async t => {
  const keys = ['VERCEL_ENV','HEAP_CHECKOUT_DEV_ENABLED','HEAP_CHECKOUT_DEV_SECRET'];
  const original = Object.fromEntries(keys.map(k => [k, process.env[k]]));
  const originalFetch = globalThis.fetch;
  const calls = [];
  const valid = {userId:'1234567890123456',eventId:'test-event',analyticsAllowed:true};
  async function request({method='POST', authorization='Bearer test-secret', body=valid}={}) {
    const result = {};
    const res = {setHeader(){},status(code){result.status=code;return this;},json(body){result.body=body;return this;}};
    await handler({method,headers:{authorization},query:{__projectAction:'heap-checkout'},body},res);
    return result;
  }
  try {
    process.env.VERCEL_ENV='preview';
    process.env.HEAP_CHECKOUT_DEV_ENABLED='true';
    process.env.HEAP_CHECKOUT_DEV_SECRET='test-secret';
    globalThis.fetch=async (url,options)=>{calls.push({url,body:JSON.parse(options.body)});return {ok:true};};
    await t.test('production disabled',async()=>{
      process.env.VERCEL_ENV='production';
      assert.equal((await request()).status,404);
      process.env.VERCEL_ENV='preview';
    });
    await t.test('feature disabled',async()=>{
      process.env.HEAP_CHECKOUT_DEV_ENABLED='false';
      assert.equal((await request()).status,404);
      process.env.HEAP_CHECKOUT_DEV_ENABLED='true';
    });
    await t.test('method and authentication',async()=>{
      assert.equal((await request({method:'GET'})).status,405);
      assert.equal((await request({authorization:'wrong'})).status,401);
    });
    await t.test('invalid payloads never forwarded',async()=>{
      for(const body of [null,{...valid,analyticsAllowed:false},{...valid,userId:'9007199254740992'},{...valid,userId:'0'},{...valid,eventId:'bad event'},{...valid,email:'test@example.invalid'}]){
        assert.equal((await request({body})).status,400);
      }
      assert.equal(calls.length,0);
    });
    await t.test('development routing and stable deduplication key',async()=>{
      assert.equal((await request()).status,200);
      assert.equal((await request()).status,200);
      assert.equal(calls[0].body.app_id,'1742238913');
      assert.equal(calls[0].body.user_id,valid.userId);
      assert.equal(calls[0].body.event,'Store - Checkout Started');
      assert.equal(calls[0].body.idempotency_key,calls[1].body.idempotency_key);
      assert.equal((await request({body:{...valid,eventId:'different'}})).status,200);
      assert.notEqual(calls[0].body.idempotency_key,calls[2].body.idempotency_key);
    });
    await t.test('upstream failure',async()=>{
      globalThis.fetch=async()=>({ok:false});
      assert.equal((await request()).status,502);
      globalThis.fetch=async()=>{throw new Error('network');};
      assert.equal((await request()).status,502);
    });
  } finally {
    globalThis.fetch=originalFetch;
    for(const k of keys){if(original[k]===undefined)delete process.env[k];else process.env[k]=original[k];}
  }
});
