import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import handler from './api/[operation].mjs';
import { postgresWorkspace } from './postgres.mjs';

test('transaction limits, retention and hosted session revocation', async () => {
  const origin = 'https://private.example.org';
  const url = new URL(process.env.TEST_DATABASE_URL);
  assert.equal(url.hostname, 'db');
  assert.equal(url.pathname, '/ci');
  const key = randomBytes(36).toString('hex');
  Object.assign(process.env, { APP_ORIGIN: origin, LUMINA_ACCESS_KEY: key, DATABASE_URL: url.href });
  delete process.env.GEMINI_API_KEY;
  const store = postgresWorkspace(process.env);
  const server = createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  const headers = { origin, 'content-type': 'application/json' };
  const post = (name, body = {}) => fetch(base + '/api/' + name, {method:'POST', headers, body: JSON.stringify(body)});
  try {
    assert.equal((await fetch(base + '/api/live')).status, 200);
    assert.equal((await fetch(base + '/api/health')).status, 503);
    const operation = randomUUID();
    const quota = await Promise.all([1, 2, 3].map(() => store.allow(operation, 2, 86400000)));
    assert.equal(quota.filter(Boolean).length, 2);
    assert.equal(await store.claim(operation), true);
    assert.equal(await store.claim(operation), false);
    for (const [kind, limit] of [['chat',30],['image',6]]) {
      await store.clear(kind);
      await store.save(kind, Array.from({length:limit+2}, (_,i)=>({content:String(i)})));
      const history = await store.list(kind);
      assert.equal(history.length, limit);
      assert.equal(history[0].content, '2');
    }
    const login = await post('login', {key});
    assert.equal(login.status,200);
    headers.cookie = login.headers.get('set-cookie').split(';')[0];
    assert.equal(await store.authorized({headers}), true);
    const revision = await store.revision('chat');
    assert.equal((await post('logout')).status,200);
    assert.equal(await store.authorized({headers}),false);
    assert.equal(await store.save('chat',[{content:'late'}],revision),false);
  } finally {
    server.close();
    await store.close();
  }
});
