# FormPilot AI — Browser Automation Policy

**Status:** Proposed; external sites unresolved (U-01). U-03D worker runtime approved; Playwright `1.66.0` deferred; no browser automation authorized.
**Version:** 1.1
**Last updated:** 2026-12-13
**Related:** ADR-008, ADR-013, `human-approval-workflow.md`, `threat-model.md`
**Implementation state:** No worker, integration, or automation exists.

> **Status update (2026-12-13):** U-03D approves the worker runtime and isolation model. Playwright `1.66.0` and `@playwright/test` are deferred and must not be installed. Historical policy text below remains unchanged.

---

## 1. Scope

This policy governs the isolated browser worker that may fill and submit an application on an allowlisted external website after all approvals are valid.

**MVP scope:** 2–3 explicitly approved integrations, selected by the user after technical and ToS review. **No open-web automation.**

## 2. Non-negotiable prohibitions

- No CAPTCHA bypass.
- No OTP bypass or interception.
- No payment execution or card entry.
- No identity-verification bypass.
- No rate-limit or access-control circumvention.
- No use of stolen, shared, or scraped credentials.
- No open-web crawling or arbitrary URL navigation.
- No AI control of browser tools or credentials.
- No unattended submission without both approvals.
- No evasion of bot detection or site security controls.

If a site requires a prohibited step, the job stops and hands off to a human.

## 3. Integration allowlist

Each integration must have a versioned specification containing:

| Field | Requirement |
|---|---|
| Site name and canonical domain | Exact host; no wildcards without review |
| Approved URL patterns | Paths permitted for the workflow |
| ToS status | `approved` / `prohibited` / `unreviewed`; unreviewed = disabled |
| Legal review reference | Owner/date |
| Authentication method | User-assisted login, session handoff, or approved mechanism |
| Required fields | Mapping to the existing external site's fields |
| File upload rules | Types/sizes accepted |
| Confirmation signal | What proves successful submission |
| Rate limits | Per tenant/account/site |
| Known failure modes | Selector drift, OTP, CAPTCHA, maintenance |
| Test account | Synthetic only |
| Change owner | Who maintains the spec |
| Kill switch | Per-integration flag |

Integrations are global reference data; each tenant must explicitly enable one via `organization_site_access`.

## 4. Credentials and sessions

**MVP default:** no storage of external-site passwords. Use user-assisted login/session handoff.

- The worker uses an ephemeral browser context per job.
- Cookies/local storage are destroyed after the job.
- No cross-job or cross-tenant profile reuse.
- If a site requires MFA/OTP, the job pauses for human entry.
- If credential storage is later approved, it requires a separate design: envelope encryption, KMS, access audit, rotation, and a new threat model.
- Secrets are never logged, screenshotted, or included in error messages.

## 5. Worker isolation

- Separate runtime/container from API and database.
- One job per ephemeral browser context.
- Read-only filesystem except a job-scoped temp directory.
- CPU/memory/time limits.
- No broad service-role key; use a short-lived job token.
- Egress restricted to the integration allowlist.
- No inbound access.
- Browser binaries pinned and verified; supply-chain review.
- Job token binds `iss=formpilot-api`, `aud=formpilot-worker`, `token_version=1`, `kid`, `jti`, `job_id`, `tenant_id`, `customer_id`, `application_id`, `snapshot_id`, `snapshot_hash`, `approval_request_ids`, `approval_ids`, `integration_id`, and expiry.

## 6. SSRF and network controls

- Target URL comes from the integration spec, not user input.
- Resolve DNS and reject private, loopback, link-local, multicast, and metadata addresses.
- Re-check after redirects; limit redirects.
- Block `169.254.169.254`, cloud metadata hostnames, and internal service names.
- Egress firewall allowlist by host.
- No arbitrary file://, ftp://, or data: navigation.
- Uploads only to the integration's approved endpoints.

## 7. Submission preconditions

The worker must verify all of the following immediately before acting:

1. Job is queued/running and not cancelled.
2. Job token is valid and unexpired; it binds `job_id`, `tenant_id`, `customer_id`, `application_id`, `snapshot_id`, `snapshot_hash`, `approval_request_ids`, `integration_id`, and expiry.
3. Tenant, customer, application, snapshot, and integration match the approved snapshot.
4. `external_submission` consent is active and policy-current.
5. Internal approval is active, references its `approval_request_id`, and is bound to the snapshot hash/customer/application/integration.
6. Customer approval is active, unexpired, references its `approval_request_id`, and is bound to the same hash/customer/application/integration.
7. Application status is `approved` or `submission_queued`.
8. Integration is enabled for the tenant and `tos_status='approved'`.
9. No existing successful submission for this application/snapshot (idempotency).
10. Snapshot hash, snapshot `integration_id`, and application `integration_id` match.
11. The snapshot is not a custom-form snapshot (`integration_id` is not null).
12. No approval request is unconsumed, replayed, or expired.

Failure at any check = abort, audit, and mark `needs_review` (or `cancelled` before external start).

**Authorization boundary:** before starting the external request, the worker must complete the serialized authorization transaction described in `human-approval-workflow.md` §8.2. The `submission_attempts` row must be `authorized` with `authorized_at`, approval IDs, snapshot hash, integration, and job ID before `external_started_at` is set. A status read alone is not authorization. If a crash leaves `authorized` without a known external send, reconcile before resuming.

## 8. Execution rules

- Navigate only within the integration's URL patterns.
- Fill only mapped fields; never invent values.
- Stop on unexpected fields, consent banners requiring legal acceptance, or account-selection ambiguity.
- If the site displays multiple accounts/profiles, stop for human selection.
- Record `external_started_at`/status `external_started` as dispatch intent immediately before issuing the external request.
- Record `external_request_issued_at` best-effort when the request is initiated; it is not proof of delivery.
- Confirmed submission requires `submitted` status plus receipt/reference/evidence.
- Take a screenshot before submission and after confirmation (redacted where possible).
- Capture confirmation text/reference.
- Do not retry a submission blindly after a timeout; reconcile first.
- A revocation after `external_started` cannot roll back the external action; stop further actions and record known/failed/uncertain outcome.
- Bound total runtime; cancel on approval expiry before external start.

## 9. Idempotency and duplicates

- Each submission job has a unique idempotency key.
- At most one active attempt per application/snapshot (`pending_authorization`, `authorized`, `external_started`, `submitted`, `needs_review`).
- Before retry, check for an existing confirmation or site-side record.
- `needs_review` is preferable to a duplicate submission.
- Manual reconciliation is a first-class outcome.
- A known-failed attempt may be retried only after reconciliation and a new authorization transaction; an uncertain attempt may not be retried blindly.

## 10. Evidence and audit

Store:

- job ID, worker ID, integration version
- start/end timestamps
- target URL (canonical, no secrets)
- snapshot hash, snapshot ID, customer ID
- approval IDs and `approval_request_id`s
- confirmation reference/text
- screenshot hash/object path
- redacted error details
- audit event for every state transition

Evidence retention is unresolved (U-23). Screenshots may contain PII; restrict access and retention.

## 11. Rate limits and quotas

- Per tenant, per integration, per account.
- Concurrency limits.
- Daily submission caps.
- Backoff on site errors.
- Cost/usage alerts.
- Kill switch per integration and globally.

## 12. Kill switch

Owner/Admin can disable:

- one integration for the tenant,
- all submissions for the tenant,
- the worker globally (platform operator).

A kill switch:

1. Stops new jobs.
2. Requests cancellation of running jobs.
3. Prevents retries.
4. Emits audit and alerts.
5. Requires explicit re-enable with audit.

## 13. ToS and legal

- Each integration requires written ToS/legal review before enablement.
- User consent does not override a site's prohibition on automation.
- The product must not advertise or facilitate circumvention.
- If a site prohibits automation, the integration is disabled; manual workflow remains.
- Legal review owner/date is stored in the integration spec.

## 14. Testing

- Unit tests for precondition checks and token validation.
- Integration tests against a local mock site.
- SSRF test suite (private IPs, redirects, DNS rebinding).
- Isolation test: two jobs cannot share cookies.
- Cancellation test mid-run.
- Duplicate-submission reconciliation test.
- Approval mismatch/expiry test.
- ToS-disabled integration test.
- Evidence/redaction test.

No test may use a real customer account or real documents.

## 15. Incident response

| Incident | Response |
|---|---|
| Wrong account/application | Stop worker, preserve evidence, notify, manual correction |
| Duplicate submission | Disable integration, reconcile, incident review |
| Credential/session leak | Destroy contexts, rotate secrets, notify |
| SSRF attempt | Block, alert, review egress logs |
| Site ToS complaint | Disable integration, legal review |
| Worker compromise | Kill worker, rotate tokens, audit jobs, isolate tenant |

## 16. Unresolved

- U-01 selected sites and ToS.
- Playwright `1.66.0` and `@playwright/test` (deferred; not approved).
- U-23 submission evidence retention.
- Credential storage (deferred; default no).
- Human handoff UX for OTP/CAPTCHA.
- Per-site rate limits and quotas.
- Whether screenshots can be retained or must be hashed only.

## 17. No implementation claim

No Playwright worker, allowlist, browser context, SSRF control, or kill switch exists. This is a design policy only.
