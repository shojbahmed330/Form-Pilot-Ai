# Vercel Deployment Guide (Web Frontend)

**Scope:** Deploy the FormPilot AI React/Vite web app (`apps/web`) to Vercel. This prepares and documents the frontend deployment; the Fastify API and background workers are **not** hosted on Vercel.

## 1. What runs where

| Layer | Host | Notes |
|---|---|---|
| Web app (staff workspace `/app`, customer portal `/portal`, public landing `/`) | **Vercel** (static Vite build) | Built from this repository, served from the Vercel CDN. |
| API (`apps/api`, Fastify) | Container/VM host with a public **HTTPS** domain | Long-running server with SSE chat streaming, document-resume reconciliation timer, and worker API mediation. Not a Vercel Function. |
| Workers (`apps/worker`: Playwright browser, AI/maintenance/deletion/vault) | Container/VM host | Playwright/Chromium and ClamAV cannot run in Vercel's serverless runtime. |
| Database / Auth / Storage | Existing hosted Supabase project `rpxyaemdmcxwszulzhuw` | No change required for the frontend deploy. |

The browser only receives `VITE_*` public values. Server secrets stay on the API/worker host (`docs/architecture/hybrid-deployment-vercel-azure-supabase.md`).

## 2. What is committed for Vercel

- **`vercel.json` (repository root)** — read automatically when the Vercel project Root Directory is the repository root:
  - `framework: vite`, `installCommand: pnpm install --frozen-lockfile`
  - `buildCommand: node scripts/check-vercel-env.mjs && pnpm --filter @formpilot/shared build && pnpm --filter @formpilot/web build`
  - `outputDirectory: apps/web/dist`
  - SPA rewrites to `/index.html` for client routes such as `/app/*`, `/portal/*`, `/portal/accept-invite`, `/portal/reset-password` (static assets, `robots.txt` and `favicon.ico` are excluded)
  - `Cache-Control: public, max-age=31536000, immutable` for `/assets/*`
  - Security headers: `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`
- **`deploy/vercel/vercel.json`** — identical mirror kept for reference.
- **`scripts/check-vercel-env.mjs`** — Vercel build preflight. When `VERCEL=1` or `VERCEL_ENV` is present it fails the build (naming variables only, never values) if:
  - any required variable below is missing (`VITE_APP_ENV`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`),
  - `VITE_APP_ENV` is not `production`,
  - `VITE_SUPABASE_URL` (or `VITE_API_BASE_URL`, when provided) is not `https://` or points at localhost,
  - `VITE_API_BASE_URL` contains a path,
  - `VITE_SUPABASE_ANON_KEY` looks like a service-role/secret key,
  - any server-secret-like `VITE_*` variable name exists.
  If `VITE_API_BASE_URL` is missing the build still succeeds with a warning: the site loads and Supabase-only pages work, but API-powered features (chat, QR Print, uploads, email routes) stay disabled until the public HTTPS API URL is added and the project is redeployed. Outside Vercel the script prints a skip message and exits 0, so local/CI builds are unaffected.
- **Public landing page at `/`** (`apps/web/src/landing/LandingPage.tsx`) with Staff sign-in, Customer sign-in, Create customer account and Health entry points (replaces the old internal Gate 1 foundation placeholder).
- **`apps/web/index.html`** — production title/description, Open Graph tags, theme color, inline SVG favicon. **`apps/web/public/robots.txt`** keeps the app out of search indexes.
- **Staff sign-in return path fix** — `/portal/login?returnTo=/app` (and `/app/*`) now returns staff to the workspace after sign-in instead of falling back to `/portal`.

## 3. Vercel project setup

1. In Vercel: **Add New → Project → Import Git Repository** `shojbahmed330/Form-Pilot-Ai` (branch `main`).
2. Project settings:
   - **Root Directory:** leave blank / repository root (do **not** set `apps/web` — the monorepo build and root `vercel.json` must run from the root).
   - **Framework Preset:** Vite (also set by `vercel.json`).
   - **Install / Build / Output:** leave the dashboard defaults; `vercel.json` overrides them.
   - **Node.js Version:** 26.x (default for new projects; `engines.node: "26.x"` in `package.json` also enforces it). pnpm `12.27.0` is selected from `packageManager`.
3. Add environment variables (next section) for **Production and Preview** before expecting a successful deploy. Each variable change requires a **Redeploy**.
4. Deploy. The build log should show `Vercel environment preflight passed.` followed by the shared + web build.

## 4. Vercel environment variables (public)

Set these in **Project → Settings → Environment Variables** for **Production** and **Preview**:

| Variable | Value | Notes |
|---|---|---|
| `VITE_APP_NAME` | `FormPilot AI` | Brand name shown in the UI. |
| `VITE_APP_ENV` | `production` | Required on Vercel; values are `development`, `test`, `production`. |
| `VITE_SUPABASE_URL` | `https://rpxyaemdmcxwszulzhuw.supabase.co` | Hosted project URL. Copy from Supabase → Project Settings → API or from the existing `apps/web/.env.local`. Must be `https://`. |
| `VITE_SUPABASE_ANON_KEY` | public anon/publishable key | Copy from the same place. **Never** the service-role key or a `sb_secret_...` key. |
| `VITE_API_BASE_URL` | `https://<public-api-host>` | Public HTTPS URL of the deployed Fastify API. Must **not** be `http://127.0.0.1:8081` (the local value in `apps/web/.env.local`) and must not contain a path. Optional for the first deploy: if omitted the build passes with a warning, but chat, QR Print, uploads and email routes stay disabled until it is added and the project is redeployed. |

**Minimum for a first successful deploy (frontend only):** `VITE_APP_NAME`, `VITE_APP_ENV=production`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`. Add `VITE_API_BASE_URL` as soon as the API is hosted on a public HTTPS domain.

Do **not** add to Vercel: `SUPABASE_SERVICE_ROLE_KEY`, `OPENROUTER_API_KEY`, `RESEND_API_KEY`, `EMAIL_API_KEY`, `SMS_*`, `WORKER_API_TOKEN`, `WORKER_JOB_TOKEN_PRIVATE_KEY`, `OTP_HASH_SECRET`, database URLs, or any other server secret. `pnpm check:vercel-env` (on Vercel), `pnpm check:vite-env`, `pnpm check:bundle-secrets`, and `pnpm check:env-example` guard against leaking or misusing them.

Local check of the preflight logic without deploying:

```bash
node --test scripts/check-vercel-env.test.mjs
# Simulate a Vercel build (Bash):
VERCEL=1 VERCEL_ENV=production \
VITE_APP_ENV=production \
VITE_SUPABASE_URL=https://rpxyaemdmcxwszulzhuw.supabase.co \
VITE_SUPABASE_ANON_KEY=<public-anon-key> \
VITE_API_BASE_URL=https://<public-api-host> \
node scripts/check-vercel-env.mjs
```

## 5. API host configuration (CORS and links)

The API must be reachable from the Vercel browser origin over HTTPS. Configure the API service environment:

| API variable | Value | Why |
|---|---|---|
| `NODE_ENV` | `production` | Enables production CORS behavior. |
| `APP_PUBLIC_URL` | `https://<vercel-production-domain>` | Its origin is the only origin allowed by CORS in production and the base for invitation/email action links. Missing in production = CORS fail-closed. |
| `APP_ALLOWED_ORIGINS` | optional comma-separated origins, e.g. `https://formpilot-preview.vercel.app` | Adds explicit Vercel preview/alias origins. Origin-only, HTTPS, no path/localhost in production. |
| `DOCUMENT_REQUEST_QR_BASE_URL` | `https://<vercel-production-domain>` | Customer QR upload links opened on the Vercel app. |

`APP_PUBLIC_URL` must be the exact origin the browser uses (scheme + host, no path required). For example, if the Vercel production URL is `https://formpilot.vercel.app`, set `APP_PUBLIC_URL=https://formpilot.vercel.app`.

- **Preview deployments:** each preview URL is different (`https://<project>-git-<branch>-<team>.vercel.app`). Either test previews against the production origin or add the preview origin(s) to `APP_ALLOWED_ORIGINS`. CORS preflight allows only origins in `APP_PUBLIC_URL` + `APP_ALLOWED_ORIGINS` (+ localhost Vite origins outside production).
- **Custom domain:** add it in Vercel → Domains, then update API `APP_PUBLIC_URL`, Supabase Auth URLs, and `DOCUMENT_REQUEST_QR_BASE_URL` to the custom domain.
- **SSE chat streaming:** make sure the API host/proxy forwards chunked responses without buffering (`/v1/staff/chat/stream`).

Other API/worker secrets and settings remain as documented in `docs/architecture/hybrid-deployment-vercel-azure-supabase.md` and `.env.example`.

## 6. Supabase Auth URL configuration

In the Supabase dashboard for project `rpxyaemdmcxwszulzhuw`: **Authentication → URL Configuration**

- **Site URL:** `https://<vercel-production-domain>`
- **Redirect URLs:** add
  - `https://<vercel-production-domain>/portal/login`
  - `https://<vercel-production-domain>/portal/reset-password`
  - `https://<vercel-production-domain>/portal/accept-invite`
  - `https://<vercel-production-domain>/**` (covers the other portal/auth paths)
  - Add preview URLs (or `https://<project>-git-*.vercel.app/**` style patterns supported by Supabase) if preview sign-in/reset flows should work.

Why: the web app builds password-reset and sign-up redirect URLs from `window.location.origin` (`https://<domain>/portal/reset-password`, `https://<domain>/portal/login`), and the API builds invitation/action links from `APP_PUBLIC_URL`. If these URLs are not allowlisted, Supabase falls back to the Site URL or rejects the redirect.

## 7. Post-deploy verification checklist

- [ ] **Build log:** `Vercel environment preflight passed.` and `apps/web/dist` uploaded.
- [ ] `GET https://<domain>/` shows the FormPilot AI landing page (not the old foundation placeholder); title is `FormPilot AI`.
- [ ] `GET https://<domain>/robots.txt` returns `Disallow: /`.
- [ ] `GET https://<domain>/app` while signed out redirects to `/portal/login?returnTo=%2Fapp`; after staff sign-in the browser lands on `/app` (chat shell), not `/portal`.
- [ ] Deep-link refresh works: `/app/chat`, `/app/staff`, `/portal/documents`, `/portal/accept-invite?token=...` all return the SPA (no 404).
- [ ] `https://<domain>/health` shows `ok`.
- [ ] Browser DevTools → Network: API requests go to `https://<public-api-host>` (never `127.0.0.1`), CORS allows the Vercel origin, and `OPTIONS` preflight returns 204 for allowed origins.
- [ ] Chat streaming produces progressive reply text (SSE works through the API host).
- [ ] Password reset email link opens `https://<domain>/portal/reset-password`.
- [ ] Hashed assets under `/assets/*` return `Cache-Control: public, max-age=31536000, immutable`; responses include `X-Content-Type-Options: nosniff`.
- [ ] `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, and the CI workflow pass on `main`.

## 8. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| Vercel build fails with `Vercel environment is not ready` | Add/repair the listed `VITE_*` variables for the target environment (Production/Preview), then redeploy. Never paste values into logs or chat. |
| Build fails because Node/pnpm is wrong | Keep Root Directory blank; Node 26.x is selected from `engines.node`, pnpm `12.27.0` from `packageManager`. |
| `/app/chat` or `/portal/documents` returns 404 on refresh | `vercel.json` is not being applied — Root Directory is probably set to `apps/web`. Set it back to the repository root. |
| Browser shows CORS error or "Failed to fetch" | API `APP_PUBLIC_URL` must equal the Vercel origin; for preview URLs add them to `APP_ALLOWED_ORIGINS`; API must be HTTPS and reachable. |
| Sign-in/reset emails redirect to localhost or the wrong site | Update Supabase **Site URL** and **Redirect URLs** and the API `APP_PUBLIC_URL`, then redeploy the API if its URL changed. |
| API requests target `127.0.0.1` from the deployed site | `VITE_API_BASE_URL` is still the local value; set the public HTTPS API URL in Vercel and redeploy. |
| Chat reply appears only at the end or times out | The API host/proxy buffers SSE; disable response buffering/timeouts for `/v1/staff/chat/stream`. |

## 9. Rollback and promotions

- Every `main` push creates a production deployment; Vercel dashboard → Deployments → **Promote** a previous deployment to roll back instantly.
- Schema changes are independent of Vercel deployments (migrations are applied separately after explicit approval); rolling back the frontend does not roll back the database.
