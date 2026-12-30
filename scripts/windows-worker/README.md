# FormPilot Browser Worker — Windows PC

Quick start (Node.js LTS only, no Docker):

1. Double-click `setup-worker.bat` in the repo root.
   - installs dependencies, builds worker, runs `npx playwright install chromium`
   - creates `scripts\windows-worker\.env`
2. Edit `scripts\windows-worker\.env` and fill `WORKER_API_TOKEN` yourself (copy from Render → `formpilot-api` → Environment). Keep `WORKER_ID=shop-pc-1`, `WORKER_POOL=browser`, `WORKER_API_BASE_URL=https://formpilot-api-ecor.onrender.com`.
3. Double-click `start-worker.bat`. Health: `http://127.0.0.1:3002/health`.
4. Optional auto-start on Windows logon: double-click `install-worker-autostart.bat` (Scheduled Task; fallback Startup shortcut). Remove with `uninstall-worker-autostart.bat`.

Logs: `scripts\windows-worker\logs\browser-worker.log`. The supervisor auto-restarts the worker if it stops. `SUPABASE_*`, `WORKER_JOB_TOKEN_PRIVATE_KEY`, and other Render API-only secrets are not needed on the PC and are ignored if copied into `.env`.

Resale package build: `node scripts/build-worker-package.mjs --version 1.0.1` → `release\FormPilot-Browser-Worker-1.0.1.zip` (constant root folder `FormPilot-Browser-Worker/`; no `.env`/token/logs in zip).

Full guide: [`docs/architecture/windows-browser-worker.md`](../../docs/architecture/windows-browser-worker.md)
