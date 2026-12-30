import { createApi } from '../api.mjs';
import { postgresWorkspace } from '../postgres.mjs';

let api;
export default async function handler(req, res) {
  try {
    api ??= createApi(process.env, undefined, postgresWorkspace(process.env));
    req.url = req.url.split('?')[0];
    await api(req, res);
  } catch {
    res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ error: 'Workspace service unavailable.' }));
  }
}
