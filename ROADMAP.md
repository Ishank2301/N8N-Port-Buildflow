# Lumina Studio engineering roadmap

[Setup and current behavior](README.md) · [Live application](https://ishank-lumina-studio.vercel.app/) · [API liveness](https://ishank-lumina-studio.vercel.app/api/live)

Lumina stores owner sessions and history in PostgreSQL on Vercel or SQLite in the self-hosted container. The most recent deployment check found the database available and generation disabled. A server-side Gemini key and compatible models are required to test actual generation.

The tasks below are proposed work. Complete each phase’s checks before expanding the release.

## Phase 1 · Immediate hardening and technical debt

Make provider readiness, quota use and history clearing reliable.

- [x] In `api.mjs`, validate prompt and aspect ratio before reserving a quota slot. Define a request ID for retries. Count a provider attempt once even if the client reconnects, while retaining rate limits for invalid requests.
- [x] Keep `/api/live` scoped to storage and `/api/health` scoped to generation configuration. Use storage liveness for process restarts and show a clear provider-disabled state. Confirm model access separately with an owner-authorized, bounded smoke run.
- [x] Coordinate clear and save operations in `postgres.mjs` and `workspace.mjs` using a history revision. Discard late results from requests started before a clear or logout. Handle provider timeouts and empty responses without exposing prompts or diagnostics.

**Acceptance check** — A missing key leaves history accessible, generation disabled and the quota unchanged. An invalid image request uses no generation slot after the fix. A response arriving after clear cannot restore old content.

**Phase 1 verification** — 12 Node tests, TypeScript checks and production build passed. Gemini access remains unverified pending a server key. Provider tests used isolated fixtures.

## Phase 2 · Production infrastructure and CI/CD

Exercise both persistence adapters before Vercel promotion.

- [x] Retain the Node 24 multi-stage `Dockerfile` and non-root runtime. Add Docker Compose for the SQLite service with a persistent volume and a separate PostgreSQL test harness using the Vercel handler. Keep the current container’s SQLite behavior explicit.
- [x] Extend the GitHub Actions workflow in `.github/workflows/container.yml` to pull requests. Run `npm ci`, `npm run lint`, `npm test` and `npm run build` with the full dependency set before pruning. Keep offline SDK tests in CI and add transaction, quota and revocation tests against disposable PostgreSQL.
- [ ] Exercise `api/[operation].mjs` on the exact Vercel preview origin with separate owner credentials and Neon storage. Check logout, history and provider-disabled behavior before release. Rehearse a rollback against the current schema.

**Acceptance check** — Both adapters pass quota and retention checks for 30 chat messages and six images. The previous release opens existing history, respects revocation and cannot read another environment’s sessions.

**Phase 2 implementation** — Both SQLite and PostgreSQL run under CI, including the hosted handler and stale writes after logout. A live owner-session rollback must be separately confirmed.

## Phase 3 · Observability and benchmarking

Measure model latency, token use and quality per operation.

- [ ] Emit structured JSON logs with request ID, operation, model ID, elapsed time, provider outcome and quota result. Capture reported input and output tokens, image count and voice-session duration where available. Mark unavailable measurements as unknown. Never log prompts, images, audio, session cookies or provider keys.
- [ ] Separate API latency, upstream generation time and database save time. Publish p50 and p95, throttle rate, failed attempts and estimated cost using a versioned price schedule. Keep voice token issuance separate from actual streaming activity.
- [ ] Build repeatable tests for chat grounding links, image aspect ratio, empty provider output and voice authorization expiry. Run live model comparisons only with an explicit cost budget and synthetic inputs.

**Acceptance check** — Simulated 429, timeout and empty-response cases are counted separately. A model revision produces a comparable evaluation report and no prompt text in telemetry.

## Phase 4 · Advanced features

Give the owner a reviewable generation history and budget controls.

- [ ] Add an opt-in quality rating and regeneration reason tied to a history item. Preserve provenance for grounded URLs, model ID and selected generation settings. Remove ratings and derived references when the owner clears history.
- [ ] Show remaining quota, reset time and an owner-set generation budget. Enforce limits on the server and keep prior results available when generation is paused.

**Acceptance check** — Two simultaneous requests at the budget boundary cannot overspend the configured allowance. Clearing a rated item removes its feedback and the dashboard reconciles with the usage ledger.
