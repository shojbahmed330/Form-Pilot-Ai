# FormPilot AI — Hosting and Environment Decision

**Status:** U-03A approved (Node 26 / pnpm 12.27.0); U-03B approved (Fastify 5.12.9); U-03D approved (worker runtime/isolation); U-34 approved (job-token contract v1); U-35 approved (job-token contract v2); U-03C approved for the queue contract/foundation with no production vendor selected; U-03E production hosting unresolved; Playwright deferred. Options and proposed baseline only.
**Version:** 1.4
**Last updated:** 2026-12-13
**Implementation state:** No hosting, environment, or deployment exists.

---

## 1. Decision required

Select the hosting and runtime for:

- web frontend,
- trusted API,
- Playwright worker,
- queue,
- Supabase project/region,
- email/notifications,
- secrets/observability.

**No vendor is selected.** This document records requirements, options, and a proposed baseline for approval.

## 2. Requirements

| Requirement | Detail |
|---|---|
| Tenant isolation | Supabase RLS + API; no shared worker state |
| Private storage | Supabase Storage private buckets |
| Worker isolation | Container/VM capable of running Playwright; no serverless-only runtime |
| Queue durability | Retries, leases, cancellation, dead-letter |
| Regions | Data residency decision pending; identity documents are sensitive |
| Secrets | Server-only secret manager; no `VITE_` secrets |
| Observability | Structured logs, metrics, traces, alerts, redaction |
| Backups | PostgreSQL PITR/backup; storage recovery; restore drills |
| CI/CD | GitHub Actions; separate staging/production |
| Cost control | Per-tenant/job budgets; worker autoscaling limits |
| Compliance | DPA, subprocessors, data residency (U-08) |

## 3. Options

### 3.1 Frontend

| Option | Pros | Cons |
|---|---|---|
| Vercel | Fast React/Vite deploys, previews, CDN | Additional vendor/DPA; edge config limits |
| Cloudflare Pages | CDN, cheap, previews | Vendor/DPA; Workers integration complexity |
| Netlify | Simple previews | Vendor/DPA |
| Self-hosted static + CDN | Control | Operational burden |

### 3.2 API

| Option | Pros | Cons |
|---|---|---|
| Fly.io containers | Simple containers, regions, private networking | Ops learning curve |
| Render | Managed containers, simple deploys | Fewer regions |
| AWS ECS/Fargate | Enterprise controls, VPC, regions | Complexity/cost |
| Google Cloud Run | Managed containers, scale-to-zero | Cold starts; VPC/egress setup |
| Supabase Edge Functions | Integrated auth/DB | Not suitable for long jobs/Playwright; runtime limits |

### 3.3 Worker + queue

| Option | Pros | Cons |
|---|---|---|
| Fly Machines + pg-boss | One vendor, Postgres queue, container Playwright | Operational tuning |
| AWS ECS + SQS | Durable, scalable, IAM | Complexity |
| Google Cloud Run Jobs + Pub/Sub | Managed, regional | Cold starts; browser constraints |
| Render Worker + Redis/BullMQ | Simple | Extra Redis vendor |
| Dedicated browser vendor | Managed browsers | Data exposure, cost, less control |

### 3.4 Supabase

| Decision | Options |
|---|---|
| Region | Closest to customers vs legal residency; unresolved |
| Plan | Free/dev vs Pro/production with PITR |
| Auth | Email/password, magic link, OTP; MFA for staff proposed |
| Storage | Private buckets; signed URLs |
| Local dev | Supabase CLI + Docker |

## 4. Baseline (U-03A, U-03B, U-03D, and U-34 approved; other layers proposed)

| Layer | Proposal | Reason |
|---|---|---|
| Runtime | Node.js 26 LTS (baseline 26.13.0; policy 26.x) | **Approved (A-21)**; exact pinning |
| Package manager | pnpm 12.27.0 workspace | **Approved (A-21)**; pnpm workspace monorepo |
| Frontend | Vercel or Cloudflare Pages | Fast previews, CDN, low ops |
| API | Fastify 5.12.9 on Fly.io or Render container | **Framework approved (U-03B / A-22)**; host unresolved (U-03E); simple, regional, supports Node |
| Worker | Separate Node.js AI and Browser Worker containers | **Runtime approved (U-03D / A-23)**; Playwright deferred; host unresolved (U-03E) |
| Queue | pg-boss in Supabase Postgres (MVP) | Fewer vendors, transactional with DB |
| DB/Auth/Storage | Supabase Cloud, one primary region | Integrated platform |
| Email | Transactional provider (e.g. Resend/Postmark/SES) | Deliverability; DPA review |
| Secrets | Hosting secret manager + GitHub Actions secrets | No client secrets |
| CI/CD | GitHub Actions | Existing GitHub repo |
| Observability | Structured logs + hosted metrics/tracing | Redaction first |

**Compatibility notes:**

- **Node 26 + Fastify 5.12.9:** Fastify v5.12.9 CI tests Node 26; the public LTS table still lists Node 20/22 for v5. Pin Node 26.13.0 in CI and add a smoke test.
- **pg-boss:** needs a direct/session Postgres connection, not a transaction pooler; queue tables must be service-only and excluded from client RLS access.
- **Playwright:** deferred; not approved or installed. The worker runtime is approved, but browser automation requires separate approval. Playwright cannot run in Supabase Edge Functions or serverless-only runtimes; a container with browser dependencies and controlled egress will be required when approved.
- **pnpm:** CI and hosting must use pnpm 12.27.0 and the committed pnpm lockfile; Vercel/Cloudflare build settings must be explicit.
- **Supabase:** region/DPA and connection mode must be confirmed before production.

**Why not Supabase Edge Functions for the worker:** Playwright needs a long-running browser process, larger memory, and controlled egress. `[Proposed]`

## 5. Environments

| Environment | Purpose | Data |
|---|---|---|
| Local | Development, unit/integration tests | Synthetic only |
| CI | Automated tests/build | Synthetic/ephemeral |
| Staging | E2E, migration rehearsal, security tests | Synthetic only |
| Production | Real customers | Real data; restricted access |

Rules:
- No production data in local/CI/staging.
- Separate Supabase projects/keys per environment.
- Staging may not use production service-role keys.
- Production access requires approval and audit.

## 6. Secrets strategy

- Server-only secrets in hosting secret manager; never in Vite client env.
- `VITE_` variables are public; only non-sensitive config.
- `.env.example` contains placeholders only.
- Secrets rotated on schedule and after incidents.
- CI uses masked secrets; no secrets in logs/artifacts.
- Service-role key restricted to API/migrations; worker uses job tokens.
- Separate keys for AI provider, email, malware scanner.

## 7. Network and security

- TLS everywhere.
- API behind WAF/rate limiting where available.
- Worker egress allowlist; block metadata/internal IPs.
- Database not publicly reachable except through Supabase controls.
- Storage private; no public bucket.
- Admin/CI access via MFA and least privilege.
- Backups encrypted; restore access restricted.

## 8. CI/CD

Pipeline stages:

1. Install with lockfile (`--frozen-lockfile`).
2. Lint/format check.
3. Typecheck.
4. Unit tests.
5. Build web/API/worker.
6. Secret scan + dependency audit.
7. Integration tests (mock services).
8. Staging deploy (manual gate).
9. E2E/security tests.
10. Production deploy (manual approval).
11. Post-deploy smoke test.
12. Rollback plan.

Database migrations are separate, reviewed, and applied to disposable/staging first. No automatic production migration in MVP.

## 9. Observability

- Structured JSON logs with request ID, tenant ID (not PII), action, outcome.
- Redaction of tokens, documents, PII.
- Metrics: latency, error rate, queue depth, job duration, AI cost, submission outcomes.
- Alerts: auth failures, cross-tenant denials, queue backlog, submission failures, cost spikes.
- Audit events separate from operational logs.
- Retention for logs vs audit differs (U-07/U-21).

## 10. Backup and recovery

- Supabase PITR/backup plan based on plan tier.
- Storage object recovery/versioning.
- Restore drill before production; record RTO/RPO.
- Deletion propagation to backups documented.
- Incident runbook for data loss/corruption.

## 11. Cost model (to validate)

- Supabase plan + storage/egress.
- API/worker compute.
- AI tokens/pages.
- Browser minutes.
- Email.
- Observability.
- Malware scanning.
- Per-application unit economics; caps/alerts.

## 12. Decision criteria

1. Can run Playwright reliably with isolation.
2. Region/residency acceptable for identity documents.
3. DPA/subprocessor terms acceptable.
4. Secrets and network controls adequate.
5. Cost predictable at MVP volume.
6. Operational burden manageable by the team.
7. Exit/portability acceptable.

## 13. Unresolved

- Production queue backend selection (U-03C approves the queue contract/foundation only; pg-boss remains proposed).
- U-03E production hosting provider; it does not block local repository/toolchain foundation work.
- Playwright 1.66.0 browser automation (deferred; not approved).
- U-08 legal/residency/DPA.
- U-07 backup/retention.
- U-20 MFA requirement.
- Email provider.
- Malware scanner vendor.
- Whether pg-boss is sufficient vs managed queue.
- Production support/on-call model.

## 14. No implementation claim

No account, project, domain, environment, pipeline, or deployment exists. This is a decision framework only.
