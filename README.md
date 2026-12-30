# Lumina Studio

A single-owner React and TypeScript workspace for Gemini chat, image generation and live voice. The Node 24 server serves both the Vite build and the same-origin API. Production uses PostgreSQL. Local development uses SQLite. Both hold revocable sessions, hourly usage limits, the last 30 messages and the last six images. Clear controls delete the corresponding database records. Voice streams directly to Gemini through a short-lived session. Transcripts remain transient.

## Hosted workspace

[Open Lumina Studio](https://ishank-lumina-studio.vercel.app/) with the private workspace access key. [Database liveness](https://ishank-lumina-studio.vercel.app/api/live) checks the PostgreSQL schema. [Generation readiness](https://ishank-lumina-studio.vercel.app/api/health) also checks whether the server has a Gemini key. Without that key the readiness endpoint returns HTTP 503 with `generation_disabled`. Sign-in, sign-out and the authenticated history endpoints remain available.

On Vercel, deploy the repository root with the Vite preset and Node 24. The function in `api/[operation].mjs` handles the same-origin API. Connect a dedicated Neon PostgreSQL database to production only. The server reads `DATABASE_URL` and initializes its tables on first access. Set `APP_ORIGIN` to the exact public HTTPS origin without a trailing slash. Set a randomly generated `LUMINA_ACCESS_KEY` of at least 32 characters and `GEMINI_API_KEY` as server-side secrets. Redeploy after changing environment variables. Never use a Vite prefix for secrets. Keep preview credentials and data separate.

## Development

Run `npm ci` with Node 24. Copy `.env.example` to `.env.local` and set `GEMINI_API_KEY` there. Run `npm run dev` and use the local server on port 3000. Development and preview accept loopback traffic only. They store data in `.data/studio.sqlite`. A missing Gemini key disables generation. Use separate credentials for development, preview and production.

Run `npm test`, `npm run lint` and `npm run build`. Tests use a real SQLite database and isolated SDK fixtures. They do not verify Gemini access. Check the model IDs against the models available to your account and override `GEMINI_CHAT_MODEL`, `GEMINI_IMAGE_MODEL` and `GEMINI_VOICE_MODEL` as needed.

## Self-hosted HTTPS service with SQLite

1. Use one long-running container or Node 24 process behind HTTPS. Build the supplied Dockerfile or run `npm ci && npm run build` followed by `npm start`. Pass environment variables to that process. Never add secrets to Vite client variables.
2. Set `APP_ORIGIN` to the exact public HTTPS origin without a trailing slash. Set `GEMINI_API_KEY` and a separate randomly generated `LUMINA_ACCESS_KEY` of at least 32 characters in the host secret manager. Use the access key to sign in. Rotating it invalidates previous sessions.
3. Mount an encrypted persistent volume writable by the service at `/data` in the container and set `LUMINA_DB=/data/studio.sqlite`. For a noncontainer process set the path to a private persistent directory. The process defaults to `HOST=127.0.0.1` and `PORT=8080`. Containers use `HOST=0.0.0.0`. Keep the origin and data isolated per environment. Static uploads and ephemeral filesystems cannot run this server.
4. Check `GET /api/health` for database access and key presence. Then sign in, send a real prompt, reload and verify the stored reply. Health alone does not verify provider billing or model availability. Sign out to revoke the eight-hour HTTP-only cookie.

The server limits the entire workspace to 60 chat, eight image and four voice requests per clock hour. Failed generation attempts count. Apply an upstream spending cap and protect the private database and backups. Prompts and image requests leave the server for Gemini. Never share the owner key or use this single workspace as a multi-user application.
