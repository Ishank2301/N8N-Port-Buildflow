import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Readable } from 'node:stream';
import { createApi } from './api.mjs';

async function run(route, body = {}, client, origin = 'http://127.0.0.1:3000', store) {
  const request = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
    url: '/api/' + route, method: 'POST',
    socket: { remoteAddress: '127.0.0.1' },
    headers: { host: '127.0.0.1:3000', origin, 'content-type': 'application/json' },
  });
  const res = {
    writeHead(status, headers) {
      this.status = status;
      assert.equal(headers['Cache-Control'], 'no-store');
    },
    end(data) { this.body = JSON.parse(data); },
  };
  await createApi({ LUMINA_DB: ':memory:', ...(client ? { GEMINI_API_KEY: 'fixture' } : {}) }, () => client, store)(request, res);
  return res;
}

test('rejects foreign origins and missing configuration', async () => {
  assert.equal((await run('status', {}, null, 'https://example.org')).status, 403);
  assert.deepEqual((await run('status')).body, { configured: false, hosted: false, locked: false });
  for (const path of ['chat', 'image', 'voice']) assert.equal((await run(path)).status, 503);
});

test('refuses invalid and oversized requests before inference', async () => {
  assert.equal((await run('chat', { messages: [] }, {})).status, 400);
  assert.equal((await run('image', { prompt: 'test', aspectRatio: '4' }, {})).status, 400);
  assert.equal((await run('chat', { data: 'x'.repeat(140000) }, {})).status, 413);
});

test('filters grounding links and accepts a new user message', async () => {
  const client = { models: { generateContent: async ({ contents }) => {
    assert.equal(contents[0].role, 'user');
    return { text: 'example', candidates: [{ groundingMetadata: { groundingChunks: [
      { web: { uri: 'https://example.org' } }, { web: { uri: 'javascript:void(0)' } },
    ] } }] };
  } } };
  const res = await run('chat', { prompt: 'hi' }, client);
  assert.deepEqual(res.body, { text: 'example', urls: [{ uri: 'https://example.org' }] });
});

test('handles empty images, missing candidates and upstream errors safely', async () => {
  const image = { prompt: 'test', aspectRatio: '1:1' };
  assert.equal((await run('image', image, { models: { generateContent: async () => ({}) } })).status, 422);
  const res = await run('image', image, { models: { generateContent: async () => { throw Error('fixture'); } } });
  assert.equal(res.status, 502);
  assert.ok(!res.body.error.includes('fixture'));
});

test('only returns single-use voice session credentials', async () => {
  const res = await run('voice', {}, { authTokens: { create: async ({ config }) => {
    assert.equal(config.uses, 1);
    assert.ok(config.liveConnectConstraints.model);
    return { name: 'auth_tokens/test' };
  } } });
  assert.equal(res.body.token, 'auth_tokens/test');
  assert.ok(!JSON.stringify(res.body).includes('fixture'));
});

test('liveness checks storage while health also requires generation configuration', async () => {
  const check = async (path, ready) => {
    const req = { method: 'GET', url: '/api/' + path };
    const res = {
      writeHead(status) { this.status = status; },
      end(data) { this.body = JSON.parse(data); },
    };
    await createApi({}, undefined, { storage: 'postgresql', ready })(req, res);
    return [res.status, res.body];
  };
  const ready = async () => true;
  assert.deepEqual(await check('live', ready), [200, {
    status: 'ok', database: 'connected', storage: 'postgresql',
  }]);
  assert.deepEqual(await check('health', ready), [503, {
    status: 'generation_disabled', database: 'connected', storage: 'postgresql', geminiConfigured: false,
  }]);
  for (const route of ['live', 'health']) {
    assert.deepEqual(await check(route, async () => { throw Error('private'); }),
      [503, { status: 'unavailable', database: 'unavailable' }]);
  }
});

test('an asynchronous authorization result cannot bypass the owner check', async () => {
  const origin = 'https://example.org';
  const req = { method: 'POST', url: '/api/history', headers: { origin, 'content-type': 'application/json' } };
  const res = { writeHead(status) { this.status = status; }, end() {} };
  await createApi({ APP_ORIGIN: origin }, undefined, { authorized: async () => false })(req, res);
  assert.equal(res.status, 401);
});

import { workspace } from './workspace.mjs';
test('disabled or invalid generation consumes no slot, duplicate attempts do not regenerate', async () => {
  const s=workspace({ LUMINA_DB: ':memory:' });
  const call=(route, body, client)=>run(route, body, client, undefined, s);
  let attempts=0;
  const allow=s.allow;
  s.allow=(op, ...args)=>{if(op.startsWith('/api/'))attempts++;return allow(op,...args)};
  const input={prompt:'example',requestId:'1234567890123456'};
  assert.equal((await call('chat',input)).status,503);
  assert.equal((await call('image',input,{})).status,400);
  assert.equal(attempts,0);
  const client={models:{generateContent:async()=>({text:'output'})}};
  assert.equal((await call('chat',input,client)).status,200);
  assert.equal((await call('chat',input,client)).status,409);
  assert.equal(attempts,1);
  s.close();
});
test('clear, logout and timeout cannot leave late history',async()=>{
 const store=workspace({ LUMINA_DB: ':memory:' });
 for (const action of ['clear','logout']) {
   const r=await run('chat',{prompt:'example'},{models:{generateContent:async()=>{
     if(action==='clear') store.clear('chat');
     else store.logout({headers:{}},{setHeader(){}});
     return {text:'late'};
   }}},undefined,store);
   assert.equal(r.status,409);
   assert.deepEqual(store.list('chat'),[]);
 }
 const r=await run('chat',{prompt:'secret'}, {models:{generateContent:async()=>{
   throw Object.assign(Error('secret'),{name:'TimeoutError'});
 }}},undefined,store);
 assert.equal(r.status,504);
 assert.ok(!JSON.stringify(r.body).includes('secret'));
 store.close();
});
