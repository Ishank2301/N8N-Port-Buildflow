import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, unlinkSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { workspace, sessionBinding } from './workspace.mjs';
import { postgresWorkspace } from './postgres.mjs';

test('only a local development binding accepts the loopback origin', () => {
  const env = { APP_ORIGIN: 'http://127.0.0.1:3000', LUMINA_ACCESS_KEY: randomBytes(32).toString('hex'), DATABASE_URL: 'postgres://localhost/example' };
  assert.throws(() => postgresWorkspace(env));
  assert.throws(() => postgresWorkspace({ ...env, APP_ORIGIN: 'http://example.org' }, true));
  let cookie;
  const binding = sessionBinding(env.APP_ORIGIN, env.LUMINA_ACCESS_KEY);
  binding.setCookie({ setHeader(name, value) { cookie = value; } }, 'test', 1);
  assert.match(cookie, /HttpOnly.*SameSite=Strict/);
  assert.doesNotMatch(cookie, /Secure/);
});

test('hosted API refuses unsafe settings', () => {
  assert.throws(() => workspace({ APP_ORIGIN: 'http://example.org' }));
  assert.throws(() => workspace({ APP_ORIGIN: 'https://example.org' }));
});

test('real SQLite survives reopening, limits history, and revokes access', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lumina-'));
  const env = { APP_ORIGIN:'https://example.org', LUMINA_ACCESS_KEY: randomBytes(32).toString('hex'), LUMINA_DB: join(dir, 'test.sqlite') };
  let store = workspace(env);
  try {
    let header = '';
    const res = {setHeader: (name, value) => { header = value; }};
    assert.equal(store.login(res, 'wrong'), false);
    assert.equal(store.login(res, env.LUMINA_ACCESS_KEY), true);
    assert.match(header, /HttpOnly.*SameSite=Strict.*Secure/);
    const req = { headers: {cookie: header.split(';')[0]} };
    assert.equal(store.authorized(req), true);
    assert.equal(store.allow('demo', 1, 3600000), true);
    store.save('chat', Array.from({length: 32}, (_, i) => ({ content: String(i) })));
    store.close();
    store = workspace(env);
    assert.equal(store.authorized(req), true);
    assert.equal(store.allow('demo', 1, 3600000), false);
    assert.equal(store.list('chat').length, 30);
    assert.equal(store.list('chat')[0].content, '2');
    store.save('image', Array.from({length: 8}, (_, i) => ({ content: String(i) })));
    assert.equal(store.list('image').length, 6);
    assert.equal(store.list('image')[0].content, '2');
    store.clear('chat');
    assert.equal(store.list('chat').length, 0);
    store.logout(req, res);
    assert.equal(store.authorized(req), false);
  } finally {
    store.close();
    unlinkSync(env.LUMINA_DB);
    rmdirSync(dir);
  }
});
