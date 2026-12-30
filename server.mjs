import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createApi } from './api.mjs';

if (!process.env.APP_ORIGIN || !process.env.GEMINI_API_KEY?.trim()) {
  throw Error('Set APP_ORIGIN and GEMINI_API_KEY before starting the production server.');
}
process.umask(0o077);
const api = createApi(process.env);
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer(async (req, res) => {
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' wss://generativelanguage.googleapis.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  try {
    if (req.url.startsWith('/api/')) return await api(req, res);
    const path = req.url.split('?')[0];
    if (!['HEAD','GET'].includes(req.method) || !/^\/(?:index\.html|assets\/[\w.-]+\.(?:js|css))?$/.test(path)) {
      res.writeHead(404).end();
      return;
    }
    const file = resolve('dist', path === '/' ? 'index.html' : path.slice(1));
    const info = await stat(file);
    res.writeHead(200, { 'Content-Type': types[extname(file)], 'Content-Length': info.size,
      'Cache-Control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' });
    if (req.method === 'HEAD') return res.end();
    await pipeline(createReadStream(file), res);
  } catch (err) {
    if (res.headersSent) res.destroy();
    else res.writeHead(err.code === 'ENOENT' ? 404 : 500).end();
  }
});
server.listen(Number(process.env.PORT || '8080'), process.env.HOST || '127.0.0.1');
process.on('SIGTERM', () => server.close());

