# Windows Browser Worker (no Docker, no Render Background Worker)

**Status (2026-12-31):** The Browser Worker runs on the owner's Windows PC with Node.js LTS only. Render hosts the API + static web; Render Background Workers are **not** used (paid) and Docker is **not** required on the PC. ClamAV/Vault scanning is currently disabled.

## What runs where

| Component | Host | Notes |
|---|---|---|
| FormPilot API | Render Web Service (`https://formpilot-api-ecor.onrender.com`) | Hosts `/internal/v1/workers/*` (shared `WORKER_API_TOKEN`, Ed25519 job tokens) and the API-mediated claim/bundle/authorization flow. |
| FormPilot Web | Render Static Site (`https://formpilot-web-3y7l.onrender.com`) | Staff chat / customer portal. |
| Browser Worker | Owner's Windows PC | Playwright Chromium; polls the Render API with `WORKER_ID=shop-pc-1`; auto-restarts. |
| Vault/ClamAV scan | **Not deployed (paused)** | `DOCUMENT_SCAN_ENABLED` defaults to `false` on the API: uploaded documents are validated (MIME magic bytes, size, hash) and finalized directly into the private clean vault with scan engine `scan_disabled`. No Vault job blocks the API. When ClamAV/Vault returns, deploy `apps/worker` vault mode and set `DOCUMENT_SCAN_ENABLED=true` on the API. |

## Prerequisites on the PC

- Windows 10/11 x64, internet access.
- **Node.js LTS** (repo `.nvmrc` = `26.13.0`; Node 22/24/26 LTS work). No Docker, no admin rights required for the worker itself.
- `WORKER_API_TOKEN` from Render → `formpilot-api` → Environment. Copy it **yourself**; never paste it in chat, email, or git.

The browser worker only needs the API base URL and control token. It does **not** need `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `WORKER_JOB_TOKEN_PRIVATE_KEY`, `OPENROUTER_API_KEY`, or QR Print secrets — the API keeps all database/storage/AI keys and issues short-lived EdDSA job tokens + token-scoped document downloads. If you copy those Render values into `.env`, the launcher ignores them and never passes them to the worker process (they are listed only as ignored key names in the log, never values).

For Render → `formpilot-api` → Environment, make sure these are present (already required for worker routes to boot):

```dotenv
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<Render secret>
WORKER_API_TOKEN=<same token as on the PC .env, >=32 chars>
WORKER_JOB_TOKEN_PRIVATE_KEY=<Ed25519 PKCS8 PEM, API only>
WORKER_JOB_TOKEN_KID=formpilot-worker-v1
WORKER_JOB_TOKEN_TTL_SECONDS=300
BROWSER_RELAY_PUBLIC_WS_URL=wss://<optional-relay-if-used>
```

## One-time setup (PC)

From the repo folder (`C:\Users\rajsh\Form-Pilot-Ai`):

1. Double-click **`setup-worker.bat`** (or run it in a terminal).
   - Installs dependencies with pnpm (corepack/`npm install -g pnpm` fallback).
   - Builds `@formpilot/shared` and `@formpilot/worker`.
   - Installs Playwright Chromium with `npx playwright install chromium` inside `apps\worker`.
   - Copies `scripts\windows-worker\.env.example` → `scripts\windows-worker\.env` on first run.
2. Open **`scripts\windows-worker\.env`** in Notepad and fill:
   ```dotenv
   WORKER_API_BASE_URL=https://formpilot-api-ecor.onrender.com
   WORKER_API_TOKEN=<paste from Render formpilot-api env>
   WORKER_ID=shop-pc-1
   WORKER_POOL=browser
   ```
   Optional tuning: `WORKER_HEALTH_PORT=3002`, `BROWSER_HEADLESS=true`, `WORKER_API_TIMEOUT_MS=30000`, `WORKER_ID` (keep it stable per PC). `.env` is gitignored; keep it private.

## Start / stop / verify

- **One-click start:** double-click **`start-worker.bat`**. The console shows supervisor JSON logs and stays open while this manual run is active.
- **Health:** `http://127.0.0.1:3002/health` and `http://127.0.0.1:3002/ready` (worker runtime).
- **Logs:** `scripts\windows-worker\logs\browser-worker.log` (rotated at 10 MB). Logs contain IDs/outcomes/error codes only — no tokens, OTPs, document bytes or customer PII.
- **Auto-restart:** the supervisor restarts the worker automatically with 2s→30s backoff if the Node process exits/crashes. A single-instance PID lock prevents duplicate workers on the same PC.
- **Auto-start on Windows logon:** double-click **`install-worker-autostart.bat`**. It prefers a per-user Scheduled Task (`FormPilot Browser Worker`, at logon, restart on failure) and falls back to a Startup-folder shortcut if task registration is not permitted. The worker starts hidden via `wscript.exe` (`scripts\windows-worker\start-worker-hidden.vbs`). Remove with **`uninstall-worker-autostart.bat`** (also stops the running worker).
- **Update after `git pull`:** close the worker console (or run `uninstall-worker-autostart.bat`), run `setup-worker.bat` again to rebuild + keep Chromium current, then `start-worker.bat` / reinstall autostart.

## How the worker handles jobs

1. Worker polls `POST /internal/v1/workers/claim` every 5s using `WORKER_ID` + `WORKER_POOL=browser`.
2. API returns a `submit` job only after operator **Approve & Submit** (customer approval + external submission consent + approved integration + no kill switch). The worker then fetches context/bundle, opens Playwright Chromium, fills mapped fields, handles blockers (CAPTCHA/OTP/login/payment/etc. → human handoff; never bypasses), and submits only after authorization records `external_started`.
3. Results are recorded through the API; the job/application become `submitted` with hash-only evidence. Browser worker **never auto-submits without the operator's approval**.

### Vault / ClamAV behaviour

- There is **no Vault worker on the PC** and no Docker; `start-worker.bat` runs only the browser pool.
- API-side `DOCUMENT_SCAN_ENABLED` defaults to **false**: uploads are finalized directly into `customer-document-vault` (`scan_engine = scan_disabled`) so document upload and application workflows continue without ClamAV. New uploads return `scanStatus: "clean"`; existing pending scan jobs are ignored by the browser worker and do not block anything.
- If a non-submit/vault job ever reaches the browser worker, it is rejected by the submission loop as `invalid_context` and logged as a failed job; the worker continues polling the next job. Other API work is unaffected.
- **Security note:** with scanning disabled, uploaded files are not virus-scanned. This is an explicit temporary owner decision; re-enable scanning only when the Vault worker + ClamAV are back.

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `Worker configuration error: WORKER_API_TOKEN is missing` | Fill `WORKER_API_TOKEN` in `scripts\windows-worker\.env` (same value as Render API `WORKER_API_TOKEN`). |
| Worker logs `worker_api_http_401` / `403` | Token mismatch with Render API `WORKER_API_TOKEN`; re-copy it (both sides must match, ≥32 chars, no spaces). |
| `worker_api_unavailable` after idle | Render free API slept; `WORKER_API_TIMEOUT_MS=30000` allows wake-up. Starter plan avoids sleep. |
| `browser_runtime_unavailable` | Chromium missing/mismatched: run `setup-worker.bat` or `cd apps\worker && npx playwright install chromium`. |
| Port 3002 already in use | Another worker/process uses the port; close it or change `WORKER_HEALTH_PORT` in `.env`. |
| Autostart not running | Check Task Scheduler (`FormPilot Browser Worker`) or `shell:startup`; open `scripts\windows-worker\logs\browser-worker.log`. |
| Vault scan pending on an old document | Old pre-change uploads remain pending; new uploads bypass scan. Upload the document again or wait for a future Vault worker. |

## Real-PC verification evidence (2026-12-31, actual run — not a mock)

- **Worker on this PC:** `start-worker.bat` launched the supervisor + Playwright Chromium worker (`WORKER_ID=shop-pc-1`, `WORKER_POOL=browser`); `GET http://127.0.0.1:3002/health` returned `{"status":"ok","worker_id":"shop-pc-1","pool":"browser","active_jobs":0,...}` and `/ready` returned `200`; logs `browser.worker.ready`.
- **Real job created + filled + submitted:** local API (hosted Supabase) + AI worker + this browser worker processed httpbingo trial job `0a439f0b-d11b-43ca-8d8c-ff76f0458a93`:
  - job: `submitted`, receipt `https://httpbingo.org/post`, finished `2026-12-30T20:25:49Z`
  - submission attempt `68a3e071-b43c-47d9-a512-7696598e1659`: `submitted`, `authorized_at=20:25:37Z`, `external_started_at=20:25:47Z`, `finished_at=20:25:48Z`, hash-only evidence (`pageUrlHash`, `receiptHash`, `confirmationTextHash`, `screenshotHashes`)
  - application `2a59f129-f64d-4c3a-863c-e2b73de3e712`: `submitted`; history `draft → awaiting_customer_approval → approved (staff) → submitted (worker)`
  - worker log: `browser.job.outcome {"outcome":"submitted"}` and `browser.job.cycle {"claimed":1,"completed":1,"awaitingHandoff":0,"needsReview":0,"failed":0}`
- **Auto-restart verified:** killed worker PID; supervisor logged `worker.exit` → `worker.restart_scheduled` → `worker.spawn`, new PID listening with `/health` 200 after ~2s. (First run exposed an unref'd restart timer bug; fixed and re-tested.)
- **Render connectivity verified:** with `WORKER_API_BASE_URL=https://formpilot-api-ecor.onrender.com` and the Render `WORKER_API_TOKEN`, the worker started via `start-worker.bat`, fetched JWKS (`/internal/v1/workers/jwks` 200), logged `browser.worker.ready`, `/health` + `/ready` 200. Token was checked absent from `logs/browser-worker.log`.
- **Autostart verified:** `install-worker-autostart.bat` registered Windows Scheduled Task `FormPilot Browser Worker` (State: Ready) to start hidden at logon with restart-on-failure settings; Startup-folder fallback exists if task registration is not permitted.
- **Bundle:** `pnpm --filter @formpilot/worker build` + Chromium already installed via `npx playwright install chromium` (Playwright `chromium-1260`, headless shell present under `%LOCALAPPDATA%\ms-playwright`).

## Sellable Windows package (zip)

Build a self-contained resale zip (no repo, no Docker, no `.env`/logs/secrets) with:

```powershell
node scripts/build-worker-package.mjs --version 1.0.1
# or: pnpm pack:worker -- --version 1.0.1
```

Output: `release\FormPilot-Browser-Worker-<version>.zip` + `.sha256` and extracted folder `release\FormPilot-Browser-Worker\` (gitignored). The zip contains a **constant root folder name** `FormPilot-Browser-Worker/` so a newer zip extracted over the existing folder merges files while keeping `.env`, `.run` (token file/PIDs) and `logs`.

Package contents: `setup.bat`, `start-worker.bat`, `stop-worker.bat`, `status-worker.bat`, `update-worker.bat`, `install-worker-autostart.bat` / `uninstall-worker-autostart.bat`, `uninstall.bat`, `guide-bn.txt` (Bengali), `browser-worker-supervisor.cjs`, `tools\` (Node setup/start/status/stop/uninstall + autostart PowerShell/VBS), and `app\` (compiled worker `dist\{browser,runtime,observability,config}` + only runtime node_modules: `jose`, `ws`, `playwright`, `playwright-core`, `zod`, `fflate`, local `@formpilot/shared` package). No `SUPABASE_*`, no token, no `.env`, no logs are in the zip.

Shop flow:
1. Extract zip (e.g. `C:\FormPilotWorker\FormPilot-Browser-Worker`) and double-click `setup.bat`. If Node LTS is missing, `guide-bn.txt` opens.
2. `setup.bat` -> `tools\setup.mjs`: Bengali prompts for shop name, Worker ID (default `shop-pc-1`), and hidden `WORKER_API_TOKEN` (only `*` shown; never printed/logged). Writes `.env` (gitignored/owner-only), runs `npx playwright install chromium` in `app`, installs Windows autostart (`FormPilot Browser Worker` Scheduled Task, Startup-folder fallback), stops any older worker, starts the supervisor hidden, and prints Bengali `✅ Health OK` + worker ID/health URL. Token input is hidden on TTY; piped stdin is supported for automated tests without echoing.
3. Kill/restart: supervisor restarts the worker automatically; `stop-worker.bat` / `start-worker.bat` / `status-worker.bat` work by hand.
4. Update: extract new zip over the same folder (`.env`/token/logs untouched) and run `update-worker.bat` (or `setup.bat`; update mode keeps existing values and restarts worker).
5. Uninstall: `uninstall-worker-autostart.bat` removes autostart; `uninstall.bat` stops worker, removes autostart, asks whether to delete `.env`/token/logs. Hand over/resale only after token deletion.
6. Per-shop tokens: Render API now accepts optional `WORKER_API_TOKENS` (comma/space-separated tokens, each >=32 chars) in addition to the primary `WORKER_API_TOKEN`; use one token per shop PC and set only that shop's token in its setup (removing a shop's token from Render revokes only that PC). Keep `WORKER_API_TOKEN` as the primary/admin token or set both.

### Package verification (real run, 2026-12-31)

- Clean folder extraction `C:\Users\rajsh\FormPilotPackageTest2\FormPilot-Browser-Worker` from `FormPilot-Browser-Worker-1.0.1.zip`; `setup.bat` with piped Bengali shop name `নতুন দোকান`, Worker ID `shop-pc-2`, real Render token -> exit 0, Bengali prompt/output, `✅ Health OK` from `http://127.0.0.1:3002/health` (`worker_id=shop-pc-2`, Render API), Scheduled Task action pointed to package `tools\start-worker-hidden.vbs`, token not present in output or package log.
- Package worker real Playwright submit (clean-folder package 1.0.0 worker against local API on this PC + hosted Supabase + AI worker): job `a7795816-c295-4e92-af86-210e4018cfa2` -> `submitted`, receipt `https://httpbingo.org/post`, application `a1d4fbca-41d8-466b-aab2-72f634999355` -> `submitted`; package worker log `browser.job.outcome {"outcome":"submitted"}`; token not in log.
- Kill/restart in clean folder: worker PID killed -> supervisor restarted new PID within ~2s, health 200.
- Update: extracted 1.0.2 test zip over running 1.0.1 folder -> `version.txt` changed, `.env` unchanged, token same, log preserved/append, `update-worker.bat` restarted worker (new PID), health 200, token not in output/log; Chromium check ran.
- Uninstall: `uninstall.bat` removed Scheduled Task, stopped worker (health stopped), deleted `.env`, `.run`, `logs` after `h` answer.
- Owner's own running repo worker (`shop-pc-1`, Render API) was restored afterwards (health 200, repo Scheduled Task active); package tests did not leave the owner worker broken.

### Package limits

- `Setup.exe` is not produced in this pass (zip only; self-extracting EXE/IPExpress packaging can be added later). Windows SmartScreen may warn on downloaded zip/scripts; keep source trusted and verify SHA256.
- The package still requires Node.js LTS on the PC (not bundled to keep the zip ~6.3 MB and avoid license/installer complexity).
- Playwright Chromium (~150+ MB) is downloaded during setup per PC; first setup needs internet.
- Per-shop tokens rely on Render `WORKER_API_TOKENS` env; tokens share the same worker scope (no per-shop authorization separation inside the worker API yet), so distinct tokens provide revocation hygiene, not tenant isolation.
- ClamAV/Vault scanning is disabled; QR Print desktop app and AI worker are not part of this package.

## Shop-scoped Worker Tokens (Platform Super Admin panel, 2026-12-31)

Platform Super Admin can create, revoke and rotate shop tokens from the staff web app instead of editing Render env per shop. The worker package and its zip are unchanged: the shop still pastes its token into `setup.bat` / `WORKER_API_TOKEN`, and the supervisor sends it as `Authorization: Bearer <token>`.

### Database migration (create-only in repo; host apply needs owner approval)

- File: `supabase/migrations/20261215780000_worker_tokens.sql` (SQL test: `supabase/tests/worker_tokens.sql`).
- Adds `worker_tokens` (id, shop_id, organization_id, worker_id, token_hash, token_prefix, created_by, created_at, last_used_at, revoked_at, expires_at), enables RLS with no anon/authenticated policies, grants table access to `service_role` only, and adds `worker_browser_job_claim_for_org(p_worker_id, p_lease_ms, p_organization_id)` so a shop token claims jobs only for its own organization.
- Hosted Supabase `rpxyaemdmcxwszulzhuw` has this migration **applied** (2027-01-02, owner-approved `supabase db push --linked --include-all --yes`; remote migration `20261215780000` recorded, `worker_tokens` table verified). Render API/Web were redeployed by the CI deploy hooks after CI passed on commit `1e22314` (fix: `scripts/windows-worker-supervisor.test.mjs` used a Windows-only `C:\secrets` path assertion that failed on the Linux runner; now platform-independent). Live checks on Render: `/v1/platform/worker-tokens` returns 401 without a Super Admin session, wrong token returns 401, legacy env token still returns 200.
- Apply (owner, after explicit approval): `supabase db push --linked` (or paste the migration SQL in the Supabase SQL editor), then verify the `worker_tokens` table and `worker_browser_job_claim_for_org` RPC exist.
- Rollback (only if no panel tokens are in use; revoking tokens is preferred): `DROP FUNCTION IF EXISTS public.worker_browser_job_claim_for_org(text, integer, uuid); DROP TRIGGER IF EXISTS worker_tokens_validate_shop_org_trigger ON public.worker_tokens; DROP FUNCTION IF EXISTS public.worker_tokens_validate_shop_org(); DROP TABLE IF EXISTS public.worker_tokens;` and remove the migration row from `supabase_migrations.schema_migrations`.

### Token format and storage

- Format: `fpw_` + 43 base64url characters from 32 bytes of `crypto.randomBytes` (256 bits).
- Database stores only the SHA-256 hex hash (`token_hash`) and first 12 characters (`token_prefix`); the plain token is returned once by `POST /v1/platform/worker-tokens` / `.../rotate` with `Cache-Control: no-store`, and is never logged or listed again.
- SHA-256 without a salt is sufficient here because the input is a 256-bit cryptographically random value (not a human password), so offline guessing is infeasible; hashing still prevents plaintext token disclosure from a database dump.

### Panel and API

- Web: `/app/super-admin` ("Worker Tokens") is rendered only when the workspace reports `platformSuperAdmin: true`; nav link and route are hidden/blocked for all other staff. Bengali UI supports shop select, create, one-time token display + copy button + warning, prefix-only list (created/last used/status), revoke confirmation and rotate confirmation.
- API: `GET /v1/platform/worker-tokens`, `POST /v1/platform/worker-tokens` `{ shopId }`, `POST /v1/platform/worker-tokens/:tokenId/revoke`, `POST /v1/platform/worker-tokens/:tokenId/rotate`. Every request re-checks the user's Supabase access token through `platform_current_super_admin()`; non-Super-Admin callers get 403.
- Worker auth: DB token is checked first (hash lookup, rejects revoked/expired/wrong tokens with 401 and a generic message), then legacy env `WORKER_API_TOKEN`/`WORKER_API_TOKENS` if enabled. `last_used_at` updates are throttled to at most once per 60 seconds per token. Brute-force guard: 25 failed auth attempts per client IP in 60 seconds blocks that IP for 60 seconds (429). Token values are never logged.
- Shop scope: DB tokens are browser-pool only (AI endpoints reject them with 403). Claim uses `worker_browser_job_claim_for_org`; context, bundle, submission, handoff, documents, lease and job revoke routes verify the job's `tenant_id` equals the token's organization. **Limitation:** jobs carry `tenant_id = organization_id` only, so multiple shops inside the same organization share that organization's job pool; full per-shop job isolation would need a `shop_id` on jobs.
- Legacy env tokens remain unrestricted across organizations (browser pool) and keep working for the owner's running `shop-pc-1` worker by default.

### Hosted rollout verification (2027-01-02, real services)

- Panel API as the real Platform Super Admin created a token for shop **FormPilot Main Branch** (prefix `fpw_VnNeVDYd`, record `243e433c-713c-48b4-80f5-c7ae814db0b8`); response was `201`, `Cache-Control: no-store`, plain token never appeared in any list response, DB row held only matching SHA-256 `token_hash` + `token_prefix` (`plainStored: false`), `created_by` set, `last_used_at` updated by worker polling.
- Owner worker `shop-pc-1`: `scripts/windows-worker/.env` switched from the legacy env token to the panel token and restarted via the existing hidden supervisor; `GET http://127.0.0.1:3002/health` = `status ok`; supervisor/worker ready log entries after restart; `last_used_at` advanced while polling; no token in logs.
- Rotation and revoke API E2E: temporary token create `201` -> jwks `200`; rotate `200` -> old token `401`, new token `200`; revoke `200` -> revoked token `401`. All temporary plain tokens were discarded; only revoked prefix rows remain in the list.
- Clean extracted `FormPilot-Browser-Worker-1.0.1.zip` package worker (temp folder, `WORKER_ID=shop-package-e2e`, health port 3010) started healthy on Render using another panel token (prefix `fpw_RAy33vWn`), `last_used_at` updated, then after Super Admin revoke its log repeatedly showed `browser.job.cycle_failed` with `errorCode: worker_api_http_401`; token absent from package logs; temp folder removed.
- Not done yet: `WORKER_LEGACY_TOKENS_ENABLED=false` on Render — requires Render dashboard access and only after every shop is migrated to panel tokens (other shops/orgs still have no panel token). The legacy env token is still accepted (200) until then.

### Turning legacy env tokens off later

1. Create a panel token for each shop and paste it into that shop's `setup.bat` (or update the existing `WORKER_API_TOKEN` value in its `.env`), then restart/update the worker.
2. Set `WORKER_LEGACY_TOKENS_ENABLED=false` on the Render API service (and restart/redeploy). Env tokens are then rejected with 401; DB tokens keep working.
3. Optionally remove `WORKER_API_TOKEN` / `WORKER_API_TOKENS` from Render env after all shops are on panel tokens. Rotating/revoking a panel token takes effect immediately on the next worker request.
