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

// This local development and preview API is not a public inference proxy.
export function createApi(env, clientFactory = options => new GoogleGenAI(options)) {
  const apiKey = env.GEMINI_API_KEY?.trim();
  return async function api(req, res, next) {
    if (!req.url.startsWith('/api/')) return next();
    const reply = (code, data) => respond(res, code, data);
    const host = req.headers.host;
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) ||
        !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ||
        req.headers.origin !== 'http://' + host) {
      return reply(403, { error: 'Use the local app on localhost or 127.0.0.1.' });
    }
    if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json') {
      return reply(400, { error: 'A JSON POST is required.' });
    }
    if (req.url === '/api/status') return reply(200, { configured: Boolean(apiKey) });
    if (!apiKey) return reply(503, { error: 'Set GEMINI_API_KEY on the local server and restart.' });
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
        const { messages, search } = body;
        if (!Array.isArray(messages) || !messages.length || messages.length > 31 ||
            messages.some(m => !m || !['user', 'assistant'].includes(m.role) || !isPrompt(m.content))) {
          return reply(400, { error: 'Check your message and conversation length.' });
        }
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
        if (!response.text) return reply(422, { error: 'No text returned. Try another prompt.' });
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
        return reply(200, { imageUrl: 'data:' + image.mimeType + ';base64,' + image.data });
      }
      return reply(404, { error: 'Unknown operation.' });
    } catch (error) {
      if (error?.status === 429) return reply(429, { error: 'Quota exceeded. Try later.' });
      return reply(502, { error: 'Gemini request failed. Check the server key, model availability and network.' });
    }
  };
}
