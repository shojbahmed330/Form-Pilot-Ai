# Hybrid Production Deployment: Vercel + Azure Container Apps + Supabase

**Status:** Architecture and configuration prepared 2026-12-20. **Nothing in this document has been deployed or purchased.** Executing any cloud step requires explicit owner approval under `AGENTS.md` (cost, region, exact target, migration list). See [`azure-free-plan-region-assessment.md`](azure-free-plan-region-assessment.md) for the owner Free-plan-only assessment, region/latency findings, and the recommendation to keep local development until the Free-plan upgrade/billing limitation is resolved.

## 1. Fixed target architecture

| Layer | Platform | Responsibility |
|---|---|---|
| Customer Portal + Shop Dashboard (React/Vite) | **Vercel** | Static/CDN frontend, preview deployments, lightweight serverless endpoints only where appropriate. Browser receives only `VITE_*` public values. |
| Trusted API + Orchestrator | **Azure Container Apps** | Fastify API (`apps/api`), server-side Supabase service-role access, OpenRouter model OCR/extraction, consent/audit enforcement, worker API mediation (`/internal/v1/workers/*`). |
| Background workers | **Azure Container Apps** | Isolated browser worker (`apps/worker`, Playwright/Chromium), AI/maintenance/deletion/vault worker containers as enabled. Workers use API job tokens and never receive Supabase service-role keys. |
| Durable job queue | **Azure Service Bus** (target) + existing Postgres job state | Service Bus delivers wake-ups/durable dispatch; `automation_jobs`/`submission_attempts` remain authoritative state with leases, idempotency, and audits. |
| Document storage | **Azure Blob Storage** (target) | Private containers separated into quarantine and clean, server-side promotion after ClamAV scan; no public access. |
| Secrets | **Azure Key Vault** | Server-only secrets referenced by Container Apps via managed identity/Key Vault references. Never in Vercel `VITE_*`, images, git, or logs. |
| Images | **Azure Container Registry (ACR)** | `api`, `browser-worker`, `ai-worker`, `maintenance`, `vault` images built from repo Dockerfiles. |
| Observability | **Azure Monitor / Log Analytics / Application Insights** | Structured redacted logs, metrics, alerts; no document content/PII/secrets in logs. |
| Database/Auth/RLS | **Existing hosted Supabase project** | Keep existing PostgreSQL, Auth, RLS, and applied migrations. Do not replace or migrate the database. |

## 2. Current implementation gaps that must be closed before production deploy

These are real code gaps, not documentation shortcuts:

1. **Document storage migration to Azure Blob is partially implemented.** Provider-neutral Azure Blob REST client (`packages/shared/src/azure-blob.ts`, Shared Key auth + short-lived read service SAS, no SDK dependency) and adapters now cover: API signed read URLs (`DOCUMENT_STORAGE_PROVIDER=azure`), API model-OCR clean-object download, worker document-byte streaming, vault scan quarantine download/clean promotion, and deletion-worker blob listing/removal/versioning checks. Azure uses private containers `customer-document-quarantine` and `customer-document-clean` (same bucket names as existing DB metadata). **Remaining gap:** the customer portal vault upload still writes directly to Supabase Storage from the browser; add an API-mediated (or Vercel serverless proxy) upload + clean registration path before switching production uploads to Azure Blob. Production should also prefer managed-identity/user-delegation SAS over account-key Shared Key if required by security review.
2. **Service Bus queue adapter is not implemented.** Current durable job state/leases run through Supabase RPCs. Add an Azure Service Bus publisher/consumer behind the existing queue boundary; keep Postgres state authoritative and idempotent. Do not replace `automation_jobs` state with Service Bus messages.
3. **Worker API mediation is wired for the browser worker; AI worker queue remains disabled.** API-mediated worker endpoints, EdDSA v2 job-token issuance/JWKS, durable replay/revocation (`workers/*`, migration `20261215500000_worker_api_mediation.sql`), and browser-worker HTTP adapters (`http-worker-api.ts`, browser `main.ts`) are implemented. The browser worker enables them when `WORKER_API_BASE_URL` + `WORKER_API_TOKEN_FILE` are configured (token read from a mounted secret file, never env value); otherwise it fails closed. AI worker claims currently return no jobs because AI extraction/mapping runs server-side in the API orchestrator.
4. **API CORS/public ingress.** API CORS preflight and allowlist handling are wired (`apps/api/src/http/cors.ts`): `APP_PUBLIC_URL` origin is allowed in every environment, local Vite origins (`http://127.0.0.1:5173`, `http://localhost:5173`) are allowed only outside production, and production with no `APP_PUBLIC_URL` fails closed (CORS disabled). Browser-facing `VITE_API_BASE_URL` still must be configured for the deployed web app. WAF/rate limits and production ingress hardening remain pending.
5. **Vault/ClamAV placement.** ClamAV must run as an isolated service/container with no customer-facing ingress and private Blob access; scan verdict still writes through trusted API/RPC.
6. **OpenRouter production activation** remains gated by `docs/architecture/openrouter-provider-verification.md` (DPA/legal review, ZDR-only dashboard setting, cross-border consent, re-verification).
7. **Remote browser screen relay** remains pending; browser worker can pause for assisted kiosk/remote handoff but no live screen relay is built.

## 3. Vercel frontend configuration

The Vercel project configuration is committed at the repository root as `vercel.json` (mirrored in `deploy/vercel/vercel.json`) and is used automatically when the Vercel project's Root Directory is the repository root. Recommended project settings:

- Framework: Vite
- Root directory: repository root (leave the Vercel "Root Directory" blank)
- Install command: `pnpm install --frozen-lockfile`
- Build command: `node scripts/check-vercel-env.mjs && pnpm --filter @formpilot/shared build && pnpm --filter @formpilot/web build`
- Output directory: `apps/web/dist`
- Node.js version: 26.x (align with `.nvmrc`/CI; pnpm 12.27.0)

The committed `vercel.json` adds SPA rewrites for `/app/*`, `/portal/*` and other client routes, immutable caching for `/assets/*`, and baseline security headers. `scripts/check-vercel-env.mjs` fails the Vercel build fast (naming variables only) when a required public `VITE_*` variable is missing or still points to localhost/http.

Environment variables (Production and Preview; all public):

```dotenv
VITE_APP_NAME=FormPilot AI
VITE_APP_ENV=production
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<public anon/publishable key>
VITE_API_BASE_URL=https://<public-api-host>
```

See [`vercel-deployment.md`](vercel-deployment.md) for the complete Vercel + Supabase Auth + API CORS checklist. Never add `SUPABASE_SERVICE_ROLE_KEY`, `OPENROUTER_API_KEY`, `WORKER_API_TOKEN`, `WORKER_JOB_TOKEN_PRIVATE_KEY`, database URLs, or any server secret to Vercel/browser env. `pnpm check:vite-env`, `check:bundle-secrets`, `check:vercel-env`, and `check:env-example` guard this locally/CI.

If lightweight Vercel serverless endpoints are added later, they must not hold long-lived customer document data, browser sessions, or service-role keys; proxy to Azure API with server-side auth instead.

## 4. Azure Container Apps configuration

Reference template: `deploy/azure/main.bicep` (parameterized; not compiled/deployed). Reference env files:
- `deploy/azure/api.env.example`
- `deploy/azure/worker-browser.env.example`
- `deploy/azure/worker-ai.env.example`

### Container Apps

| App | Image | Ingress | Health | Notes |
|---|---|---|---|---|
| `formpilot-api` | `apps/api/Dockerfile` | External HTTPS (WAF/rate-limit in front) or internal until CORS ready | `/health`, `/ready` on port 3000 | Min 1 replica for worker API/API availability; scale on CPU/queue depth. Has Supabase service role + OpenRouter key via Key Vault. |
| `formpilot-browser-worker` | `apps/worker/Dockerfile.browser` | Internal only (health port 3002) | `/ready` | Chromium pinned; egress allowlist to approved sites + Azure API internal URL; no service-role/AI keys. |
| `formpilot-ai-worker` | `apps/worker/Dockerfile.ai` | Internal only (health 3001) | `/ready` | Currently health/fail-closed until API-mediated adapters wired; AI extraction runs API-side. |
| `formpilot-maintenance` | `apps/worker` maintenance target | Internal/none | health port 3005 | Handoff/authorization expiry + evidence retention purge. |
| `formpilot-clamav` | isolated ClamAV image (separate supply-chain review) | Internal only | ClamAV healthcheck | No internet ingress; private Blob/clean pipeline. |

### Key Vault secrets (API app only unless specified)

- `supabase-url`
- `supabase-service-role-key` (API only; never workers/browser)
- `openrouter-api-key`
- `worker-api-token` (API + future worker control-plane auth; rotate independently)
- `worker-job-token-private-key` (API only; Ed25519 PKCS8 PEM)
- `document-request-qr-base-url`
- `email-api-key` / `resend-api-key` when email delivery is approved
- `azure-storage-account-name` / `azure-storage-account-key` for the implemented Shared Key REST adapter (migrate to managed identity/user-delegation SAS before production if required); `DOCUMENT_STORAGE_PROVIDER=azure` selects Azure Blob (unset/`supabase` keeps Supabase Storage)

Container Apps should use a **user-assigned managed identity** with:
- `Key Vault Secrets User` on the vault;
- `AcrPull` on ACR;
- Blob Data Contributor restricted to quarantine/clean containers (API/scanner only);
- Service Bus Data Sender/Receiver (API/workers) once the adapter is implemented.

Workers must not receive database connection strings or Supabase service-role keys. Browser worker accesses only the API-mediated job endpoints with short-lived EdDSA job tokens and scoped job bundle/authorization endpoints.

### API environment

```dotenv
NODE_ENV=production
HOST=0.0.0.0
PORT=3000
LOG_LEVEL=info
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<Key Vault reference>
DOCUMENT_REQUEST_QR_BASE_URL=https://app.<domain>
# Private document storage provider (Azure Blob) — see remaining portal-upload gap
DOCUMENT_STORAGE_PROVIDER=azure
AZURE_STORAGE_ACCOUNT_NAME=<storage-account-name>
AZURE_STORAGE_ACCOUNT_KEY=<Key Vault reference>
AI_PROVIDER_ENABLED=true
AI_PROVIDER_BASE_URL=https://openrouter.ai/api/v1
AI_PROVIDER_MODEL=deepseek/deepseek-v4.1-flash-1214
AI_PROVIDER_API_KEY=<Key Vault reference>
AI_PROVIDER_TIMEOUT_MS=30000
AI_PROVIDER_PROMPT_VERSION=2026-12-20
AI_PROVIDER_SITE_URL=https://app.<domain>
AI_PROVIDER_APP_NAME=FormPilot AI
# API-mediated worker plane (server-only; required together)
WORKER_API_TOKEN=<Key Vault reference, >=32 chars>
WORKER_JOB_TOKEN_PRIVATE_KEY=<Key Vault reference, Ed25519 PKCS8 PEM>
WORKER_JOB_TOKEN_KID=formpilot-worker-v1
WORKER_JOB_TOKEN_TTL_SECONDS=300
# Email disabled until provider/domain approval
EMAIL_PROVIDER=disabled
```

### Worker environment (must remain non-secret)

The worker env loader rejects database/AI secrets and secret-looking env values. The worker control token is supplied only as a file path (`WORKER_API_TOKEN_FILE`) mounted from an approved secret mechanism (Key Vault/secret volume/workload identity); never embed the token value in env or logs:

```dotenv
NODE_ENV=production
WORKER_ID=browser-<instance>
WORKER_POOL=browser
WORKER_INSTANCE_ID=<hostname-or-explicit>
WORKER_CONCURRENCY=1
WORKER_HEALTH_HOST=0.0.0.0
WORKER_HEALTH_PORT=3002
BROWSER_RUNTIME_ENABLED=true
BROWSER_HEADLESS=true
BROWSER_NAVIGATION_TIMEOUT_MS=20000
BROWSER_ACTION_TIMEOUT_MS=20000
BROWSER_SUBMIT_TIMEOUT_MS=30000
LOG_LEVEL=info
# API mediation (API internal URL + mounted token file path; both required together)
WORKER_API_BASE_URL=https://formpilot-api.<internal-domain>
WORKER_API_TOKEN_FILE=/mnt/secrets/worker-api-token
WORKER_API_TIMEOUT_MS=10000
```

Vault scan and deletion workers also honor `DOCUMENT_STORAGE_PROVIDER=azure` with `AZURE_STORAGE_ACCOUNT_NAME` / `AZURE_STORAGE_ACCOUNT_KEY` (private containers same names as existing metadata buckets); otherwise they use Supabase Storage. Worker browser/AI configs do not receive storage or service-role credentials.

## 5. Service Bus and Blob target design (not yet deployed/implemented)

- **Service Bus**: namespace + queue `formpilot-automation-jobs` (and optional dead-letter). API publishes opaque job references (`tenantId`, `jobId`, `jobType`, `attempt` hint) after durable Postgres/RPC state commit. Workers receive messages only to wake up and then call mediated API endpoints; all authorization remains in DB/API. Duplicate delivery is safe because claims/authorization are idempotent and lease-bound.
- **Blob Storage**: storage account with `allowBlobPublicAccess: false`, `minimumTlsVersion: TLS1_2`, private containers `customer-document-quarantine` and `customer-document-clean`. Uploads use short-lived scoped SAS or API proxy; promotion to clean happens server-side after ClamAV clean verdict; deletion follows retention/customer deletion policy. Never put customer documents or Blob URLs in logs.

## 6. Deployment sequence after explicit owner approval

1. Confirm Azure subscription, region/data residency, budget, and owner approvals (including Supabase migration approval if any new migrations exist).
2. Provision Log Analytics, ACR, Key Vault, Storage, Service Bus, Container Apps environment using reviewed Bicep/CLI; capture outputs.
3. Build and scan images; push to ACR with immutable tags/digests.
4. Store secrets in Key Vault; verify worker apps have no service-role/AI keys and use private ingress.
5. Configure Vercel project with the build settings/env above; deploy preview first with synthetic data.
6. Run staged checks: `/health`/`/ready`, worker JWKS/claim auth failure tests, OpenRouter synthetic smoke (`smoke:openrouter`, `smoke:openrouter:vision`), RLS rollback suite on staging DB if applicable.
7. Enable live traffic only after legal/DPA/consent dashboard items and site allowlist approvals close.
8. Production deploy requires manual approval; automatic production DB migrations are not part of CI.

## 7. Observability and alerts

- Application Insights/Log Analytics: request latency/error rates, queue depth, worker lease/claim errors, token revocation/replay failures, AI latency/token/cost metrics (no document text/content), OpenRouter failure rates, ClamAV scan failures, submission outcomes.
- Alerts: 5xx spike, worker heartbeat/readiness failures, repeated replay/revocation rejections, Service Bus dead-letter growth, Key Vault access failures, budget thresholds.
- Never log: service-role key, OpenRouter key, worker token, private key, raw job token, document content, OTP/password, raw AI prompts/responses.

## 8. Cost controls (no resources purchased)

- Set Container Apps min/max replicas (API min 1 in production; workers scale to zero where safe; browser worker concurrency 1 initially).
- Set Service Bus queue max delivery count and dead-letter TTL.
- Set Log Analytics retention/alerts and Azure budget alerts before purchase.
- Use OpenRouter ZDR routing + per-job cost budgets in automation jobs; monitor token spend.
