import { randomUUID } from 'node:crypto';
import { workspace } from './workspace.mjs';
import { GoogleGenAI } from '@google/genai';

function respond(res, code, data) {
  res.writeHead(code, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(data));
}

function isPrompt(value) {
  return typeof value === 'string' && value.trim() && value.length <= 12000;
}

/** @param {ReturnType<typeof workspace> | ReturnType<typeof import('./postgres.mjs').postgresWorkspace>} [store] */
export function createApi(env, clientFactory = options => new GoogleGenAI(options), store = workspace(env)) {
  const apiKey = env.GEMINI_API_KEY?.trim();
  return async function api(req, res, next) {
    if (!req.url.startsWith('/api/')) return next();
    const reply = (code, data) => respond(res, code, data);
    if (['/api/health', '/api/live'].includes(req.url) && req.method === 'GET') {
      try {
        if (await store.ready()) {
          const connected = { database: 'connected', storage: store.storage || 'sqlite' };
          if (req.url === '/api/live') return reply(200, { status: 'ok', ...connected });
          return reply(apiKey ? 200 : 503, {
            status: apiKey ? 'ok' : 'generation_disabled', ...connected, geminiConfigured: Boolean(apiKey),
          });
        }
      } catch { /* Never expose database connection information. */ }
      return reply(503, { status: 'unavailable', database: 'unavailable' });
    }
    const host = req.headers.host;
    const allowed = env.APP_ORIGIN
      ? req.headers.origin === env.APP_ORIGIN
      : ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
        && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) && req.headers.origin === 'http://' + host;
    if (!allowed) return reply(403, { error: 'Use the configured app origin.' });
    if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json') {
      return reply(400, { error: 'A JSON POST is required.' });
    }
    let authorized;
    try { authorized = await store.authorized(req); }
    catch { return reply(503, { error: 'Workspace storage is unavailable.' }); }
    if (req.url === '/api/status') return reply(200, {
      configured: Boolean(apiKey), locked: !authorized, hosted: Boolean(env.APP_ORIGIN),
    });
    if (!authorized && req.url !== '/api/login') return reply(401, { error: 'Sign in again.' });
    let body;
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 128 * 1024) return reply(413, { error: 'Start a shorter conversation.' });
        chunks.push(chunk);
      }
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw Error();
    } catch {
      return reply(400, { error: 'Invalid request body.' });
    }
    try {
      if (req.url === '/api/login') {
        if (!await store.allow('login', 10, 60000)) return reply(429, { error: 'Wait one minute and try again.' });
        return await store.login(res, body.key) ? reply(200, { ok: true }) : reply(401, { error: 'Access denied.' });
      }
      if (req.url === '/api/logout') {
        await store.logout(req, res);
        return reply(200, { ok: true });
      }
      if (req.url === '/api/history' || req.url === '/api/clear') {
        if (!['chat', 'image'].includes(body.kind)) return reply(400, { error: 'Invalid history type.' });
        if (req.url === '/api/clear') await store.clear(body.kind);
        return reply(200, { items: await store.list(body.kind) });
      }
      if (!apiKey) return reply(503, { error: 'The server needs a Gemini key.' });
      const quota = { '/api/chat': 60, '/api/image': 8, '/api/voice': 4 }[req.url];
      if (!quota) return reply(404, { error: 'Unknown operation.' });
      if (!await store.allow('requests', 120, 60000)) return reply(429, { error: 'Wait before retrying.' });
      const id = body.requestId ?? randomUUID();
      if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{16,80}$/.test(id)) {
        return reply(400, { error: 'Invalid request ID.' });
      }
      const kind = req.url.slice(5);
      if (kind !== 'voice' && !isPrompt(body.prompt)) return reply(400, { error: 'Check your prompt.' });
      if (kind === 'image' && !['1:1','4:3','16:9'].includes(body.aspectRatio))
        return reply(400, { error: 'Check your aspect ratio.' });
      const revision = await store.revision(kind);
      if (!await store.authorized(req)) return reply(401, { error: 'Sign in again.' });
      if (!await store.claim(kind + ':' + id))
        return reply(409, { error: 'This attempt was already received. Check history before trying again.' });
      if (!await store.allow(req.url, quota, 3600000)) return reply(429, { error: 'Hourly workspace limit reached.' });
      if (req.url === '/api/voice') {
        const model = env.GEMINI_VOICE_MODEL || 'gemini-3.8-live';
        // The pinned SDK uses v1alpha for constrained WebSocket sessions.
        const client = clientFactory({ apiKey, httpOptions: { apiVersion: 'v1alpha', timeout: 30000 } });
        const token = await client.authTokens.create({
          config: {
            uses: 1,
            expireTime: new Date(Date.now() + 30 * 60_000).toISOString(),
            newSessionExpireTime: new Date(Date.now() + 60_000).toISOString(),
            liveConnectConstraints: { model },
          },
        });
        if (!token.name?.startsWith('auth_tokens/')) throw Error();
        return reply(200, { token: token.name, model });
      }
      const client = clientFactory({ apiKey, httpOptions: { timeout: 90000 } });
      if (req.url === '/api/chat') {
        const { prompt, search } = body;
        if (!isPrompt(prompt)) return reply(400, { error: 'Check your message length.' });
        const messages = (await store.list('chat')).map(({ role, content }) => ({role, content: content.slice(0, 12000)}));
        messages.push({role: 'user', content: prompt});
        const response = await client.models.generateContent({
          model: env.GEMINI_CHAT_MODEL || 'gemini-3.8-flash',
          contents: messages.map(m => ({
            role: m.role === 'user' ? 'user' : 'model',
            parts: [{ text: m.content }],
          })),
          config: { tools: search === true ? [{ googleSearch: {} }] : [] },
        });
        const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
        const urls = chunks.map(chunk => chunk.web)
          .filter(link => link?.uri?.startsWith('https://'))
          .map(({ uri, title }) => ({ uri, title }));
        if (!response.text?.trim()) return reply(422, { error: 'No text returned. Try another prompt.' });
        if (!await store.save('chat', [{ role: 'user', content: prompt },
          { role: 'assistant', content: response.text, groundingUrls: urls }], revision)) return reply(409, { error: 'History changed. Result discarded.' });
        return reply(200, { text: response.text, urls });
      }
      if (req.url === '/api/image') {
        if (!isPrompt(body.prompt) || !['1:1', '4:3', '16:9'].includes(body.aspectRatio)) {
          return reply(400, { error: 'Check your image prompt and aspect ratio.' });
        }
        const response = await client.models.generateContent({
          model: env.GEMINI_IMAGE_MODEL || 'gemini-3.1-flash-image',
          contents: body.prompt,
          config: { imageConfig: { aspectRatio: body.aspectRatio } },
        });
        const image = response.candidates?.[0]?.content?.parts?.find(part =>
          /^image\/(png|jpeg|webp)$/.test(part.inlineData?.mimeType) && part.inlineData?.data)?.inlineData;
        if (!image) return reply(422, { error: 'No image returned. Try another prompt.' });
        const imageUrl = 'data:' + image.mimeType + ';base64,' + image.data;
        if (imageUrl.length > 8 * 1024 * 1024) return reply(422, { error: 'Image exceeds the gallery size limit.' });
        if (!await store.save('image', [{ prompt: body.prompt, url: imageUrl }], revision)) return reply(409, { error: 'History changed. Result discarded.' });
        return reply(200, { imageUrl });
      }
      return reply(404, { error: 'Unknown operation.' });
    } catch (error) {
      if (['AbortError', 'TimeoutError'].includes(error?.name) || error?.status === 504) return reply(504, { error: 'Generation timed out. Check history before retrying.' });
      if (error?.storage) return reply(503, { error: 'Workspace storage is unavailable.' });
      if (error?.status === 429) return reply(429, { error: 'Quota exceeded. Try later.' });
      return reply(502, { error: 'Gemini request failed. Check the server key, model availability and network.' });
    }
  };
}
