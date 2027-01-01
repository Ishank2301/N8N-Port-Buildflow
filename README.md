# Lumina Studio

A single-owner React and TypeScript workspace for Gemini chat, image generation and live voice. The Node 24 server serves both the Vite build and the same-origin API. Vercel uses PostgreSQL. Local Vite supports a separate development PostgreSQL database or SQLite. Both hold revocable sessions, hourly usage limits, the last 30 messages and the last six images. Clear controls delete the corresponding database records. When configured, voice streams directly to Gemini through a short-lived session. Transcripts remain transient.

## Hosted workspace

**[Live Demo](https://ishank-lumina-studio.vercel.app/)** · Use the private workspace access key. [Database liveness](https://ishank-lumina-studio.vercel.app/api/live) checks the PostgreSQL schema. [Generation readiness](https://ishank-lumina-studio.vercel.app/api/health) also checks whether the server has a Gemini key. Without that key the readiness endpoint returns HTTP 503 with `generation_disabled`. Sign-in, sign-out and the authenticated history endpoints remain available.

On Vercel, deploy the repository root with the Vite preset and Node 24. The function in `api/[operation].mjs` handles the same-origin API. Use independent Neon databases and random owner keys for each deployment environment. The server reads `DATABASE_URL` and initializes its tables on first access. In production, set `APP_ORIGIN` to the exact public HTTPS origin without a trailing slash. Preview functions derive this value from their immutable `VERCEL_URL`. Open the deployment URL directly. Set a randomly generated `LUMINA_ACCESS_KEY` of at least 32 characters and `GEMINI_API_KEY` as server-side secrets. Redeploy after changing environment variables. Never use a Vite prefix for secrets. Keep preview credentials and data separate.

## Next-stage engineering plan

[Engineering roadmap](ROADMAP.md) · Planned work and release checks

1. **Harden** — Make provider readiness, quota use and history clearing reliable.
2. **Deliver** — Exercise both persistence adapters before Vercel promotion.
3. **Measure** — Measure model latency, token use and quality per operation.
4. **Expand** — Give the owner a reviewable generation history and budget controls.

## Development

Run `npm ci` with Node 24. Copy `.env.example` to `.env.local` and set `GEMINI_API_KEY` there. Run `npm run dev` and use the local server on port 3000. Local Vite accepts loopback traffic only. For PostgreSQL, load only your development settings into `.env.local` with `DATABASE_URL`, `LUMINA_ACCESS_KEY` and `APP_ORIGIN=http://127.0.0.1:3000`, then open that exact address. Without a database URL, local Vite uses `.data/studio.sqlite`. A missing Gemini key disables generation. Use separate credentials for development, preview and production.

Run `npm test`, `npm run lint` and `npm run build`. Tests use a real SQLite database and isolated SDK fixtures. They do not verify Gemini access. Check the model IDs against the models available to your account and override `GEMINI_CHAT_MODEL`, `GEMINI_IMAGE_MODEL` and `GEMINI_VOICE_MODEL` as needed.

## Self-hosted HTTPS service with SQLite

1. Use one long-running container or Node 24 process behind HTTPS. Build the supplied Dockerfile or run `npm ci && npm run build` followed by `npm start`. Pass environment variables to that process. Never add secrets to Vite client variables.
2. In production, set `APP_ORIGIN` to the exact public HTTPS origin without a trailing slash. Preview functions derive this value from their immutable `VERCEL_URL`. Open the deployment URL directly. Set `GEMINI_API_KEY` and a separate randomly generated `LUMINA_ACCESS_KEY` of at least 32 characters in the host secret manager. Use the access key to sign in. Rotating it invalidates previous sessions.
3. Mount an encrypted persistent volume writable by the service at `/data` in the container and set `LUMINA_DB=/data/studio.sqlite`. For a noncontainer process set the path to a private persistent directory. The process defaults to `HOST=127.0.0.1` and `PORT=8080`. Containers use `HOST=0.0.0.0`. Keep the origin and data isolated per environment. Static uploads and ephemeral filesystems cannot run this server.
4. Check `GET /api/health` for database access and key presence. The Docker health check uses this route, so missing Gemini credentials mark the container unhealthy even when `/api/live` passes. Then sign in, send a real prompt, reload and verify the stored reply. Health alone does not verify provider billing or model availability. Sign out to revoke the eight-hour HTTP-only cookie.

The server limits the entire workspace to 60 chat, eight image and four voice requests per clock hour. Once a generation request reaches the quota check, the server charges an available slot before validating the prompt or contacting the provider. A missing provider key returns 503 before this check. Apply an upstream spending cap and protect the private database and backups. Prompts and image requests leave the server for Gemini. Never share the owner key or use this single workspace as a multi-user application.


## Generation attempts

Submit a unique `requestId` for each chat, image or voice request. Reuse the same ID for a transport retry. Replays within 24 hours return 409 without a second provider attempt. Check history before starting a new request. Clearing a gallery or logging out invalidates outstanding saves. The server returns 504 for provider timeouts and keeps the history and database probes available when generation is disabled.

## Containers and release checks

The runtime container stores SQLite under /data. Set APP_ORIGIN to the canonical HTTPS origin on your reverse proxy and set a private LUMINA_ACCESS_KEY. Run `docker compose --profile sqlite up --build --wait`. Keep the history volume across restarts. The liveness endpoint works with generation disabled.

For the separate Vercel adapter test set PG_TEST_PASSWORD to a fresh hexadecimal value and run `docker compose --profile postgres run --build --rm check`. PostgreSQL is disposable. Its development certificate is trusted only inside the test container. Use the production Neon connection only on Vercel. Verify preview access, history and revocation with preview credentials. Roll back to a previous deployment while keeping the additive schema.
