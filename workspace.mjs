import { DatabaseSync } from 'node:sqlite';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const digest = value => createHash('sha256').update(value).digest();
const cookie = 'lumina_session';
export function sessionBinding(origin, owner) {
  const sessionId = req => digest((req.headers.cookie || '').split('; ')
    .find(part => part.startsWith(cookie + '='))?.slice(cookie.length + 1) || '');
  const setCookie = (res, value, age) => res.setHeader('Set-Cookie', cookie + '=' + value +
    '; HttpOnly; SameSite=Strict; Path=/; Max-Age=' + age + (origin && origin !== 'http://127.0.0.1:3000' ? '; Secure' : ''));
  // This is a single-owner workspace. Rotate the access key to invalidate all sessions.
  const binding = digest(owner || '').toString('hex');
  const bound = req => digest(binding + sessionId(req).toString('hex'));
  function authenticate(key) {
    if (!origin || typeof key !== 'string' || !timingSafeEqual(digest(owner), digest(key))) return null;
    const id = randomBytes(32).toString('hex');
    return { id, hash: digest(binding + digest(id).toString('hex')) };
  }
  return { bound, authenticate, setCookie };
}

export function workspace(env) {
  const origin = env.APP_ORIGIN;
  const owner = env.LUMINA_ACCESS_KEY?.trim();
  if (origin && (!origin.startsWith('https://') || new URL(origin).origin !== origin ||
      !owner || owner.length < 32 || !env.LUMINA_DB || env.LUMINA_DB === ':memory:')) {
    throw Error('Hosted mode requires APP_ORIGIN (HTTPS with no path), LUMINA_DB and a long random LUMINA_ACCESS_KEY.');
  }
  const path = env.LUMINA_DB || '.data/studio.sqlite';
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA secure_delete = ON;
    CREATE TABLE IF NOT EXISTS sessions (id BLOB PRIMARY KEY, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS attempts (id TEXT PRIMARY KEY, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS revisions (kind TEXT PRIMARY KEY, value INTEGER DEFAULT 0);
    INSERT OR IGNORE INTO revisions(kind) VALUES ('chat'),('image'),('voice');
    CREATE TABLE IF NOT EXISTS quota (bucket TEXT PRIMARY KEY, used INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS items (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, payload TEXT NOT NULL);
  `);
  const { bound, authenticate, setCookie } = sessionBinding(origin, owner);
  return {
    close() { db.close(); },
    authorized(req) {
      return !origin || Boolean(db.prepare('SELECT 1 FROM sessions WHERE id = ? AND expires > ?')
        .get(bound(req), Date.now()));
    },
    login(res, key) {
      const session = authenticate(key);
      if (!session) return false;
      db.prepare('DELETE FROM sessions WHERE expires <= ?').run(Date.now());
      db.prepare('INSERT INTO sessions VALUES (?, ?)').run(
        session.hash, Date.now() + 8 * 3600_000);
      setCookie(res, session.id, 8 * 3600);
      return true;
    },
    logout(req, res) {
      db.exec('UPDATE revisions SET value=value+1');
      db.prepare('DELETE FROM sessions WHERE id = ?').run(bound(req));
      setCookie(res, '', 0);
    },
    ready() { return db.prepare('SELECT 1 AS ok FROM items LIMIT 1').all() !== undefined; },
    allow(operation, limit, interval) {
      const bucket = operation + ':' + Math.floor(Date.now() / interval);
      db.prepare('DELETE FROM quota WHERE bucket LIKE ? AND bucket != ?').run(operation + ':%', bucket);
      return Boolean(db.prepare('INSERT INTO quota VALUES (?,1) ON CONFLICT(bucket) DO UPDATE SET used = used + 1 WHERE used < ? RETURNING used').get(bucket, limit));
    },
    list(kind) {
      return db.prepare('SELECT id, payload FROM items WHERE kind = ? ORDER BY id').all(kind)
        .map(row => ({ id: String(row.id), ...JSON.parse(row.payload) }));
    },
    revision(kind) {
      return db.prepare('SELECT value FROM revisions WHERE kind=?').get(kind).value;
    },
    claim(id) {
      const now=Date.now();
      db.prepare('DELETE FROM attempts WHERE expires <= ?').run(now);
      return db.prepare('INSERT OR IGNORE INTO attempts VALUES (?,?)').run(id, now+86400000).changes === 1;
    },
    clear(kind) {
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('UPDATE revisions SET value=value+1 WHERE kind=?').run(kind);
        db.prepare('DELETE FROM items WHERE kind = ?').run(kind);
        db.exec('COMMIT');
      } catch (err) { db.exec('ROLLBACK'); throw err; }
    },
    save(kind, records, expected) {
      db.exec('BEGIN IMMEDIATE');
      try {
        if (expected !== undefined && this.revision(kind) !== expected) {
          db.exec('ROLLBACK');
          return false;
        }
        for (const record of records) db.prepare('INSERT INTO items(kind,payload) VALUES (?,?)')
          .run(kind, JSON.stringify({ ...record, timestamp: new Date().toISOString() }));
        db.prepare('DELETE FROM items WHERE kind = ? AND id NOT IN (SELECT id FROM items WHERE kind = ? ORDER BY id DESC LIMIT ?)')
          .run(kind, kind, kind === 'chat' ? 30 : 6);
        db.exec('COMMIT');
        return true;
      } catch (err) { db.exec('ROLLBACK'); throw err; }
    },
  };
}
