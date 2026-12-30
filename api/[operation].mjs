import { createApi } from '../api.mjs';
import { postgresWorkspace } from '../postgres.mjs';

let api;
export default async function handler(req, res) {
  try {
    if (!api) {
      const env = { ...process.env };
      // Only a Vercel-issued immutable URL may enable preview access.
      if (env.VERCEL_ENV === 'preview') {
        if (!/^[a-z0-9-]+\.vercel\.app$/i.test(env.VERCEL_URL || '')) throw Error('Missing preview URL');
        env.APP_ORIGIN = 'https://' + env.VERCEL_URL;
      }
      api = createApi(env, undefined, postgresWorkspace(env));
    }
    req.url = req.url.split('?')[0];
    await api(req, res);
  } catch {
    res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ error: 'Workspace service unavailable.' }));
  }
}
