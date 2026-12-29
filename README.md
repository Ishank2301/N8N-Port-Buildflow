# Lumina Studio

A local Gemini workspace for text chat with optional Google Search, image generation and voice conversations. React, TypeScript and Tailwind power the browser interface. Vite attaches a Node API during development and preview. The long-lived key stays on that server.

## Local setup

1. Use Node.js 24 and run `npm ci`.
2. Copy `.env.example` to `.env.local`. Set `GEMINI_API_KEY` there and restart the server. Never use a `VITE_` prefix for credentials.
3. Run `npm run dev` and open [the local studio](http://127.0.0.1:3000). Without a key the setup screen disables all three tools.
4. To check a production bundle, run `npm run lint`, `npm test`, `npm run build` and `npm run preview`. Open the loopback URL printed by Vite.

## Configuration and privacy

Optional `GEMINI_CHAT_MODEL`, `GEMINI_IMAGE_MODEL` and `GEMINI_VOICE_MODEL` overrides select models available to your account. See the [Gemini catalog](https://ai.google.dev/gemini-api/docs/models) and [image generation guide](https://ai.google.dev/gemini-api/docs/image-generation). Requests can use paid quota.

Chat history and image prompts are sent to Gemini through the Node API. Voice needs microphone permission. The browser connects directly to Gemini with a [short-lived token](https://ai.google.dev/gemini-api/docs/ephemeral-tokens). Switching tools, stopping the call or leaving the page releases the microphone. Chat history and the image gallery are in memory and clear when leaving each tool. Download any images you want to keep.

The bundled server accepts same-origin requests over HTTP on loopback only. Static hosting alone cannot run this application. A public deployment would require an authenticated backend with usage limits, server-side credentials and HTTPS. The automated tests use simulated SDK responses and make no billable requests.
