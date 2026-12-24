# Local Runtime Configuration (Server Secrets & OpenRouter)

**Status:** 2026-12-19; local toolchain path updated 2026-12-25. Local/development instructions. Never commit real secrets. Portable toolchain now lives on `H:\FormPilotTools`; see `docs/architecture/local-windows-toolchain.md` and dot-source `.\scripts\use-local-toolchain.ps1` in PowerShell before running commands.

## Where secrets go

- **Server/API secrets** → repository root `.env.local` (already ignored by `.gitignore` via `.env.*`; never committed). The API loads it only through the explicit `start:api:env` / `smoke:openrouter` scripts (`node --env-file=../../.env.local`).
- **Browser-safe web values** → `apps/web/.env.local` with `VITE_` prefix only:
  - `VITE_SUPABASE_URL=https://rpxyaemdmcxwszulzhuw.supabase.co`
  - `VITE_SUPABASE_ANON_KEY=<public publishable/anon key>`
- **Never** put `OPENROUTER_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, database passwords, JWT secrets, or any server secret in `VITE_*`, browser code, logs, chat, or git.

## OpenRouter configuration (root `.env.local`)

```dotenv
# API runtime basics
NODE_ENV=development
HOST=127.0.0.1
PORT=8080
LOG_LEVEL=info

# Hosted Supabase (server-side only)
SUPABASE_URL=https://rpxyaemdmcxwszulzhuw.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<server-only service role key>
# Public portal origin used to build QR links (HTTPS; localhost allowed locally)
DOCUMENT_REQUEST_QR_BASE_URL=http://localhost:5173

# OpenRouter AI provider
AI_PROVIDER_ENABLED=true
AI_PROVIDER_BASE_URL=https://openrouter.ai/api/v1
AI_PROVIDER_MODEL=<your-openrouter-model-id>
OPENROUTER_API_KEY=<your-openrouter-api-key>
# Alternative key variable: AI_PROVIDER_API_KEY=<your-openrouter-api-key>
AI_PROVIDER_TIMEOUT_MS=30000
AI_PROVIDER_PROMPT_VERSION=v1
AI_PROVIDER_SITE_URL=http://localhost:5173
AI_PROVIDER_APP_NAME=FormPilot AI
```

Notes:

- `AI_PROVIDER_MODEL` is any model ID OpenRouter exposes (for example an OpenAI/Anthropic/Google/local-compatible model slug); no code change is required to switch models.
- If `AI_PROVIDER_ENABLED=true` but the key is missing or malformed, startup fails closed.
- Default when variables are absent is disabled; no real provider call is made.
- Do not paste the key into chat. Put it in the local file and run the smoke test yourself, or tell the agent only that the file is ready.

## Verify OpenRouter connectivity

```powershell
pnpm build
pnpm smoke:openrouter
```

The smoke command sends one synthetic non-PII JSON prompt and prints only metadata (`provider`, `model`, `durationMs`, `tokenCount`, `responseHash`). It never prints the API key. Requests are routed with `provider: { zdr: true, data_collection: "deny" }` so non-ZDR endpoints (including DeepSeek direct) are excluded; if no compliant endpoint exists the request fails closed.

Model OCR/vision smoke (synthetic rendered PDF page image; no customer data):

```powershell
pnpm smoke:openrouter:vision
```

This sends a synthetic document image to `deepseek/deepseek-v4.1-flash-1214`, validates that the returned JSON extracts the synthetic passport-like number, and prints only metadata. Both smoke tests passed locally on 2026-12-20 (see `docs/architecture/openrouter-provider-verification.md`). Start the API with the same environment:

```powershell
pnpm build
pnpm start:api:env
```

`GET /v1/ai/provider` (Owner/Admin session required) reports the configured provider/model/enabled state without secrets.

## Playwright browser worker

Approved and installed (2026-12-19): `playwright@1.66.1` + Chromium. Local browser tests use an isolated Chromium against a synthetic local HTTP site (no external network). `Dockerfile.browser` installs pinned Chromium/OS dependencies under `/ms-playwright` and runs as non-root `node`.

Browser env variables (root `.env.local` for local runs):

```dotenv
BROWSER_RUNTIME_ENABLED=true
BROWSER_HEADLESS=true
BROWSER_NAVIGATION_TIMEOUT_MS=20000
BROWSER_ACTION_TIMEOUT_MS=20000
BROWSER_SUBMIT_TIMEOUT_MS=30000
```

The browser worker supports API-mediated queue/context/token/bundle/authorization/handoff/document adapters when `WORKER_API_BASE_URL` and `WORKER_API_TOKEN_FILE` are configured together (the token file contains the same secret as API `WORKER_API_TOKEN`, length >=32; keep the file outside git and logs). On startup the worker fetches `/internal/v1/workers/jwks`, verifies job tokens with durable replay/revocation via the API, and only opens a browser after job-scoped context verification. Without those settings the loop serves health/readiness and fails closed (no browser session is opened). AI worker claims currently return no jobs because AI extraction/mapping runs server-side in the API orchestrator.

## API-mediated worker control plane (server-side)

When Supabase, `WORKER_API_TOKEN` (>=32 chars), and an Ed25519 PEM `WORKER_JOB_TOKEN_PRIVATE_KEY` are configured together, the API registers `/internal/v1/workers/*` routes for JWKS, browser job claim/context/heartbeat/complete/fail/cancel, durable replay consumption, revocation checks, and job-token revocation. Missing config leaves these routes disabled; partial config fails startup. Do not commit the worker token or private key. Worker-side HTTP adapters are still pending (workers remain fail-closed for job execution). See `docs/architecture/hybrid-deployment-vercel-azure-supabase.md`.
