# Render-Only Deployment Guide (Static Site + API Web Service)

**Scope:** Host FormPilot entirely on Render and stop using Vercel. Two Render services are required for the web app + API; background workers (browser/vault) can be added later as Render Background Workers.

| Layer | Render service type | What it runs |
|---|---|---|
| Web app (`/`, `/app`, `/portal`) | **Static Site** | Vite build output from `apps/web/dist` |
| FormPilot API (`apps/api`) | **Web Service (Docker)** | Fastify API, chat SSE, QR Print integration, webhook receiver |
| Workers (optional, later) | Background Worker | `apps/worker/Dockerfile.browser` (Playwright), `Dockerfile.vault` (ClamAV scan), etc. |

`vercel.json` can stay in the repository unused; nothing on Render reads it. The Vercel build preflight (`scripts/check-vercel-env.mjs`) skips itself outside Vercel; on Render the static build runs `scripts/check-render-env.mjs` instead.

## 1. Create the API Web Service first

Render Dashboard → **New → Web Service** → connect GitHub repo `shojbahmed330/Form-Pilot-Ai`.

- **Name:** `formpilot-api` (or any name; the URL becomes `https://<name>.onrender.com`)
- **Branch:** `main`
- **Language / Runtime:** Docker
- **Region:** Singapore (closest to Bangladesh)
- **Root Directory:** leave blank (repository root)
- **Dockerfile Path:** `apps/api/Dockerfile`
- **Docker Context:** `.` (repository root — required because the Dockerfile copies `packages/shared` and workspace files)
- **Health Check Path:** `/health`
- **Plan:** Starter is recommended. The Free plan spins the service down after 15 minutes of inactivity: the next request takes ~30–60 seconds, the document-resume timer stops, and QR Print webhooks can be missed while asleep.

Environment variables (Render → Environment):

| Key | Value |
|---|---|
| `NODE_ENV` | `production` |
| `HOST` | `0.0.0.0` |
| `LOG_LEVEL` | `info` |
| `SUPABASE_URL` | `https://rpxyaemdmcxwszulzhuw.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | from local root `.env.local` (server secret) |
| `OPENROUTER_API_KEY` | from local root `.env.local` |
| `AI_PROVIDER_ENABLED` | `true` |
| `AI_PROVIDER_BASE_URL` | `https://openrouter.ai/api/v1` |
| `AI_PROVIDER_MODEL` | `deepseek/deepseek-v4.1-flash-1214` |
| `AI_PROVIDER_PROMPT_VERSION` | `2026-12-20` (or the value used locally) |
| `APP_PUBLIC_URL` | `https://<static-site>.onrender.com` (fill in after step 2) |
| `DOCUMENT_REQUEST_QR_BASE_URL` | `https://<static-site>.onrender.com` |
| `QRPRINT_PUBLIC_BASE_URL` | `https://print.livocal.tech` (customer-facing QR/poster/customer page/share link base) |
| `QRPRINT_BASE_URL` | `https://print.livocal.tech` (server-to-server API base; old Render host only for internal compatibility) |
| `QRPRINT_ADMIN_TOKEN` | QR Print admin token (owner-provided) |
| `QRPRINT_STORAGE_KEY` | QR Print storage key (same as local) |
| `QRPRINT_WEBHOOK_BASE_URL` | `https://<formpilot-api>.onrender.com` (this API service's own URL) |
| `BROWSER_RELAY_PUBLIC_WS_URL` | `wss://<formpilot-api>.onrender.com/v1/relay` (must be `wss://` in production) |
| `WORKER_API_TOKEN` | copy from local root `.env.local` (32+ chars) |
| `WORKER_JOB_TOKEN_PRIVATE_KEY` | copy from local root `.env.local` (Ed25519 PKCS8 PEM) |
| `OTP_HASH_SECRET` | optional (recommended) |
| `EMAIL_*`, `SMS_*` | optional, only when email/SMS providers are configured |

- **Startup fails fast** unless these groups are complete: `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` + `DOCUMENT_REQUEST_QR_BASE_URL` + `BROWSER_RELAY_PUBLIC_WS_URL` + `WORKER_API_TOKEN` + `WORKER_JOB_TOKEN_PRIVATE_KEY`. Without `BROWSER_RELAY_PUBLIC_WS_URL` (or with a `ws://` non-localhost value) the API exits at boot, so set all of them from the start.
- Do **not** set `PORT`; Render provides it and the Dockerfile listens on it. The Dockerfile already defaults `NODE_ENV=production`, `HOST=0.0.0.0`, `PORT=3000`.
- Never put `SUPABASE_SERVICE_ROLE_KEY`, `OPENROUTER_API_KEY`, `QRPRINT_*`, or other server secrets in the static site's `VITE_*` variables.

Deploy, then open `https://<formpilot-api>.onrender.com/health` — it must return `ok`. Keep this URL; it is the API origin.

## 2. Create the Static Site

Render Dashboard → **New → Static Site** → same GitHub repo.

- **Name:** `formpilot-web` (the URL becomes `https://<name>.onrender.com`)
- **Branch:** `main`
- **Root Directory:** leave blank (repository root)
- **Build Command:**

  ```bash
  corepack enable && node scripts/check-render-env.mjs && pnpm install --frozen-lockfile && pnpm --filter @formpilot/shared build && pnpm --filter @formpilot/web build
  ```

- **Publish Directory:** `apps/web/dist`
- **Environment variables:**

  | Key | Value |
  |---|---|
  | `VITE_APP_NAME` | `FormPilot AI` |
  | `VITE_APP_ENV` | `production` |
  | `VITE_SUPABASE_URL` | `https://rpxyaemdmcxwszulzhuw.supabase.co` |
  | `VITE_SUPABASE_ANON_KEY` | public anon/publishable key from `apps/web/.env.local` |
  | `VITE_API_BASE_URL` | `https://<formpilot-api>.onrender.com` (the API service URL from step 1; no trailing slash, no path) |

  - Node version comes from the repo `.nvmrc` (`26.13.0`). If Render does not pick it up, add the env var `NODE_VERSION=26.13.0`.
  - The build preflight fails fast with the missing variable names if `VITE_APP_ENV`, `VITE_SUPABASE_URL`, or `VITE_SUPABASE_ANON_KEY` are absent. A missing `VITE_API_BASE_URL` only warns (chat, QR Print, uploads would be disabled).

- After the first deploy, add the SPA rewrite: **Settings → Redirects/Rewrites → Add Rule**
  - Source: `/*`
  - Destination: `/index.html`
  - Action: **Rewrite**
  This keeps `/app/chat`, `/app/qrprint`, `/portal/documents`, `/portal/accept-invite?token=...` working on refresh/direct open.

- Optional headers (Settings → Headers):
  - `/assets/*` → `Cache-Control: public, max-age=31536000, immutable`
  - `/*` → `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`

Deploy, then keep the static site URL (`https://<formpilot-web>.onrender.com`).

## 3. Wire the two services together

1. **API service → Environment:** set
   - `APP_PUBLIC_URL=https://<formpilot-web>.onrender.com` (exact origin; production CORS allows only this origin)
   - `DOCUMENT_REQUEST_QR_BASE_URL=https://<formpilot-web>.onrender.com`
   - `QRPRINT_WEBHOOK_BASE_URL=https://<formpilot-api>.onrender.com`
   - `QRPRINT_PUBLIC_BASE_URL=https://print.livocal.tech` (customer QR/poster/share links; default is already this)
   - `QRPRINT_BASE_URL=https://print.livocal.tech` (server-to-server API base; default is already this)
   Save → Render redeploys the API. On startup the API auto-migrates any old saved `qrprint_shop_links.customer_url` values to the public base.
2. **Static site → Environment:** confirm `VITE_API_BASE_URL=https://<formpilot-api>.onrender.com`, then **Manual Deploy → Deploy latest commit** (static site env changes apply only on a new build).
3. **Supabase → Authentication → URL Configuration:**
   - Site URL: `https://<formpilot-web>.onrender.com`
   - Redirect URLs: `https://<formpilot-web>.onrender.com/**` (at minimum `/portal/login`, `/portal/reset-password`, `/portal/accept-invite`).
4. **QR Print webhook:** open `https://<formpilot-web>.onrender.com/app/qrprint` as Owner/Admin → save price settings once (or reconnect the shop). The API sends `https://<formpilot-api>.onrender.com/hooks/qrprint` to QR Print and stores the returned `webhook_secret` encrypted. The connection badge should show `ওয়েবহুক সক্রিয়`.

## 4. Verification checklist

- [ ] `GET https://<formpilot-api>.onrender.com/health` returns 200 `ok`.
- [ ] `GET https://<formpilot-web>.onrender.com/` shows the FormPilot AI landing page (not the old foundation placeholder).
- [ ] Refresh on `/app/chat`, `/app/qrprint`, `/portal/documents` works (SPA rewrite rule added).
- [ ] Staff login at `/portal/login?returnTo=%2Fapp` lands on `/app` chat.
- [ ] Browser Network: API calls go to `https://<formpilot-api>.onrender.com`; no CORS errors; chat reply streams progressively.
- [ ] `/app/qrprint` loads the shop overview; connect/summary/orders/price/print-link work when `QRPRINT_ADMIN_TOKEN` is set; webhook badge shows active after saving settings.
- [ ] No API key, admin token, pairing token (after connect) or webhook secret appears in browser responses or page source.

## 4.1 Auto-redeploy on push via GitHub Actions deploy hooks

Render deploy hooks are triggered by the existing `CI` workflow (`.github/workflows/ci.yml`) in the `deploy-render` job:

- Trigger: `push` to `main` only, and only after the `quality` job (lint, typecheck, tests, build, format) succeeds. Pull requests never trigger deploys.
- Required GitHub repository secrets (**Settings → Secrets and variables → Actions**):
  - `RENDER_API_DEPLOY_HOOK` — Deploy Hook URL of the `formpilot-api` Render service
  - `RENDER_WEB_DEPLOY_HOOK` — Deploy Hook URL of the `formpilot-web` Render static site
- The job POSTs both hook URLs with `curl` (retries transient errors, prints only the HTTP status code — never the hook URL), and fails the workflow if a hook returns a non-2xx response. A missing secret logs a warning and skips that service instead of failing the whole run.
- **Avoid double deploys:** in Render, open each service → Settings → Build & Deploy → set **Auto-Deploy: No** (or disable the Git auto-deploy trigger) so the CI-gated deploy hook is the only deploy trigger. If Auto-Deploy stays on, a push deploys immediately and the hook deploys the same commit again after CI finishes.
- To get the hook URL: Render → service → Settings → Deploy Hook → copy URL. Treat it as a secret (anyone with it can trigger a deploy).
- Manual redeploy is still available from the Render dashboard or by running the workflow's `deploy-render` job via a new push.

## 5. Honest limits and later steps

- **Free plan sleep:** a sleeping API misses QR Print webhook retries and slows the first chat request. Use Starter for reliable chat/webhook use.
- **Workers are separate:** Render Background Workers are **not** used (paid). The Browser Worker now runs on the owner's Windows PC with Node.js LTS only — no Docker — via `setup-worker.bat` / `start-worker.bat` / `install-worker-autostart.bat` (state `WORKER_ID=shop-pc-1`, `WORKER_POOL=browser`, `WORKER_API_BASE_URL=https://formpilot-api-ecor.onrender.com`, `WORKER_API_TOKEN` in `scripts/windows-worker/.env`; see `docs/architecture/windows-browser-worker.md`). The worker polls the API using the Render `WORKER_API_TOKEN`; Render `WORKER_API_TOKEN` + optional `WORKER_API_TOKENS` (comma/space-separated per-shop tokens, each >=32 chars) + `WORKER_JOB_TOKEN_PRIVATE_KEY` remain API-only. A self-contained resale zip is built with `node scripts/build-worker-package.mjs --version 1.0.1` (see `docs/architecture/windows-browser-worker.md`); package tests must not leave the owner's running worker broken. ClamAV/Vault scanning is currently disabled: `DOCUMENT_SCAN_ENABLED` defaults to `false`, uploads are finalized directly into the private clean vault (`scan_disabled`) so document/application workflows do not block; re-enable only when a Vault worker + ClamAV are deployed.
- **QR Print Render free instance:** same ephemeral-disk caveat as before; `qrprint_orders` in Supabase keeps the local order ledger from webhooks.
- **Vercel:** no longer needed for Render-only hosting. The existing `vercel.json`, `scripts/check-vercel-env.mjs`, and `docs/architecture/vercel-deployment.md` stay in the repo as an optional alternative.

## 6. Troubleshooting

| Symptom | Fix |
|---|---|
| Static build fails with `Render environment is not ready` | Add the missing `VITE_*` variables in the static site Environment, then Manual Deploy. |
| `pnpm: not found` in static build | Keep `corepack enable &&` at the start of the Build Command; confirm `NODE_VERSION=26.13.0`. |
| API deploy fails on Docker `COPY` | Dockerfile Path must be `apps/api/Dockerfile` and Docker Context must be `.` (repo root). |
| API crashes with `Cannot find package '@formpilot/shared'` | `@formpilot/shared` must be a production `dependency` of `@formpilot/api` (not `devDependency`) so `pnpm deploy --prod` copies it. The Dockerfile now checks this at image build time. |
| API exits at startup with `... must be configured together` | Set the full group: `DOCUMENT_REQUEST_QR_BASE_URL`, `BROWSER_RELAY_PUBLIC_WS_URL` (`wss://`), `WORKER_API_TOKEN`, `WORKER_JOB_TOKEN_PRIVATE_KEY` alongside Supabase env. |
| Browser shows CORS error | API `APP_PUBLIC_URL` must exactly equal the static site origin (`https://<formpilot-web>.onrender.com`). |
| Deep links return 404 | Add the `/* → /index.html` **Rewrite** rule on the static site. |
| QR Print says webhook not configured | Set API `QRPRINT_WEBHOOK_BASE_URL=https://<formpilot-api>.onrender.com`, redeploy API, then save price settings on `/app/qrprint`. |
| First request after idle is slow | Render Free plan spin-down; upgrade the API service to Starter. |
