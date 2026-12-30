import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Readable } from 'node:stream';
import { createApi } from './api.mjs';

async function run(route, body = {}, client, origin = 'http://127.0.0.1:3000') {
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
  await createApi({ LUMINA_DB: ':memory:', ...(client ? { GEMINI_API_KEY: 'fixture' } : {}) }, () => client)(request, res);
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
