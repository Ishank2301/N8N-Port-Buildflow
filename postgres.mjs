import postgres from 'postgres';
import { sessionBinding } from './workspace.mjs';

export function postgresWorkspace(env, localDev = false) {
  const origin = env.APP_ORIGIN;
  const owner = env.LUMINA_ACCESS_KEY?.trim();
  const loopback = localDev && origin === 'http://127.0.0.1:3000';
  if ((!loopback && !origin?.startsWith('https://')) || new URL(origin).origin !== origin ||
      !owner || owner.length < 32 || !env.DATABASE_URL) {
    throw Error('Set a canonical HTTPS origin, private access key and database connection.');
  }
  const { bound, authenticate, setCookie } = sessionBinding(origin, owner);
  const sql = postgres(env.DATABASE_URL, {
    max: 2, prepare: false, ssl: 'verify-full', idle_timeout: 15, connect_timeout: 10,
    onnotice() {},
  });
  let setup;
  async function initialize() {
    await sql.begin(async tx => {
      await tx`SELECT pg_advisory_xact_lock(105519, 1)`;
      await tx`CREATE TABLE IF NOT EXISTS lumina_sessions (id BYTEA PRIMARY KEY, expires TIMESTAMPTZ NOT NULL)`;
      await tx`CREATE TABLE IF NOT EXISTS lumina_quota (operation TEXT PRIMARY KEY, bucket BIGINT NOT NULL, used INTEGER NOT NULL)`;
      await tx`CREATE TABLE IF NOT EXISTS lumina_items (id BIGSERIAL PRIMARY KEY, kind TEXT NOT NULL, payload JSONB NOT NULL)`;
    });
  }
  function query(fn) {
    return async (...args) => {
      try {
        setup ??= initialize().catch(error => { setup = undefined; throw error; });
        await setup;
        return await fn(...args);
      } catch {
        throw Object.assign(Error('Workspace storage is unavailable.'), { storage: true });
      }
    };
  }
  return {
    storage: 'postgresql',
    close: () => sql.end(),
    ready: query(async () => {
      await sql`SELECT s.id, q.used, i.id FROM lumina_sessions s, lumina_quota q, lumina_items i LIMIT 0`;
      return true;
    }),
    authorized: query(async req => {
      if (!req.headers.cookie) return false;
      const rows = await sql`SELECT 1 FROM lumina_sessions WHERE id = ${bound(req)} AND expires > now()`;
      return rows.length > 0;
    }),
    login: query(async (res, key) => {
      const session = authenticate(key);
      if (!session) return false;
      await sql`DELETE FROM lumina_sessions WHERE expires <= now()`;
      await sql`INSERT INTO lumina_sessions VALUES (${session.hash}, now() + interval '8 hours')`;
      setCookie(res, session.id, 8 * 3600);
      return true;
    }),
    logout: query(async (req, res) => {
      await sql`DELETE FROM lumina_sessions WHERE id = ${bound(req)}`;
      setCookie(res, '', 0);
    }),
    allow: query(async (operation, limit, interval) => {
      const bucket = Math.floor(Date.now() / interval);
      const rows = await sql`
        INSERT INTO lumina_quota AS q VALUES (${operation}, ${bucket}, 1)
        ON CONFLICT (operation) DO UPDATE SET bucket = excluded.bucket,
          used = CASE WHEN q.bucket = excluded.bucket THEN q.used + 1 ELSE 1 END
        WHERE q.bucket < excluded.bucket OR (q.bucket = excluded.bucket AND q.used < ${limit})
        RETURNING used`;
      return rows.length > 0;
    }),
    list: query(async kind => {
      const rows = await sql`SELECT id, payload FROM lumina_items WHERE kind = ${kind} ORDER BY id`;
      return rows.map(row => ({ id: String(row.id), ...row.payload }));
    }),
    clear: query(async kind => { await sql`DELETE FROM lumina_items WHERE kind = ${kind}`; }),
    save: query(async (kind, records) => {
      await sql.begin(async tx => {
        await tx`SELECT pg_advisory_xact_lock(105519, 2)`;
        for (const record of records) {
          const payload = { ...record, timestamp: new Date().toISOString() };
          await tx`INSERT INTO lumina_items(kind,payload) VALUES (${kind}, ${tx.json(payload)})`;
        }
        await tx`DELETE FROM lumina_items WHERE id IN (
          SELECT id FROM lumina_items WHERE kind = ${kind} ORDER BY id DESC OFFSET ${kind === 'chat' ? 30 : 6})`;
      });
    }),
  };
}
