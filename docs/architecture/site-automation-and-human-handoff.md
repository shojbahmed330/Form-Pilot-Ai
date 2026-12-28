# FormPilot AI — External Site Automation, Credentials & Human Handoff

**Status:** Architecture specification for owner-approved AI Application Autopilot direction (2026-12-15, updated 2026-12-19). Local-safe layers implemented: Integration Registry/discovery/UI; submission authorization/idempotency/evidence schema+RPCs with 180-day hash-only retention purge with 30-day evidence retention (Owner decision 2026-12-27); customer standing submit authorization with dispatch-time revocation/consent revalidation; human-handoff/session schema+RPCs; browser submission service with mock-site tests; assisted/remote handoff token broker; customer handoff status page and staff/customer handoff API status/complete/cancel/expire routes; Supabase session resolver; hosted Supabase migrations 45/45 + 30/30 hosted rollback RLS suites. **Approved Playwright 1.66.1 browser driver/runtime implemented:** isolated Chromium per job, ephemeral context, route egress allowlist + redirect/final-URL validation, mapped field fill, authorized document upload loader, CAPTCHA/OTP/login/payment/identity/terms/drift/unexpected-field handoff detection without bypass, hash-only evidence, browser worker loop/bootstrap/main, Dockerfile Chromium install, real-browser local synthetic-site tests. Remaining pending: live external site ToS/allowlist approval and rollout, actual remote browser screen/session relay, production API-mediated browser worker adapters/queue deployment, and formal pre-launch review.

**Related:** [`ai-application-autopilot.md`](ai-application-autopilot.md), [`document-requirements-and-qr-upload.md`](document-requirements-and-qr-upload.md), [`../phase-0/browser-automation-policy.md`](../phase-0/browser-automation-policy.md)

---

## 1. Scope

This document defines how FormPilot discovers external websites, maintains site automation specifications, executes form filling/submission in an isolated browser worker, and handles login, account creation, CAPTCHA, OTP/MFA, payment, identity checks, site drift, and other blockers without bypassing controls.

---

## 2. Site discovery and integration registry

### Discovery outputs

For each target site/program, the AI discovery agent produces a structured **Integration Spec** draft:

- canonical domain and allowed URL/path patterns
- target program/post/department identifiers
- field map: external field key/label → semantic key → vault/profile source
- required documents and constraints (links to RequirementSet)
- authentication method: public, account login, OAuth/SSO, account creation needed
- CAPTCHA/OTP/MFA/payment/identity blockers
- submission/confirmation signal and receipt format
- rate/usage notes, known failure modes, last verified timestamp

### Registry lifecycle

```text
candidate → draft_spec → policy_review → approved → tenant_enabled → monitored → disabled
```

- AI-discovered specs are **draft** until validated (schema validation + selector checks against a safe/local mock or synthetic account where permitted).
- Live submission enablement requires site ToS/legal status `approved`; unreviewed or prohibited sites cannot submit.
- Revision history is versioned; jobs pin the integration revision used.
- Canary checks detect selector/layout drift; repeated failure disables or flags the integration.
- Owner/Admin enablement per tenant and global/per-tenant kill switches exist.

---

## 3. Browser worker execution

- Separate isolated worker runtime; one ephemeral browser context per job.
- No broad service-role/secret access in worker; short-lived job token binds tenant, customer, application, snapshot hash, integration revision, authorization IDs, expiry.
- Egress restricted to integration host allowlist; SSRF protections (DNS/IP checks, redirect validation, no file/data URLs).
- Worker fills only mapped fields from the authorized snapshot; never invents values.
- Uploads only files referenced by the snapshot and permitted by the site spec.
- Captures evidence: canonical target URL, timestamps, redacted screenshots/metadata hashes, confirmation receipt/reference.
- Bounded runtime/CPU/memory; cancellation/kill switch honored before external dispatch; uncertain post-dispatch outcomes become `needs_review`.
- Duplicate prevention: idempotency key per application/snapshot/integration; reconcile before any retry.

---

## 4. Login, account creation, and credentials

Many external sites require login or account creation; walk-in customers cannot be expected to manually manage site accounts. The architecture supports these options in order of preference:

### 4.1 Official API / OAuth / SSO / partner integration (preferred)
- No password handling; strongest reliability and compliance.
- Site-specific integration uses official endpoints/credentials.

### 4.2 Assisted kiosk/session handoff (MVP-safe default)
- Shop has an isolated browser/tablet session; customer physically enters their own login credentials/OTP privately in that session; Operator does not see the password.
- If account does not exist: AI pre-fills registration fields; customer reviews/accepts site terms/privacy and completes email/phone verification; then automation resumes.
- Session is ephemeral per job; cookies/local storage destroyed after job; no cross-job reuse.
- If customer is remote: secure time-limited handoff link can instruct customer to complete login/OTP on their device (future remote browser/session relay design required; do not share passwords in chat).

### 4.3 Encrypted credential vault (future; requires separate owner/security approval)
If owner wants fully unattended repeat submissions without kiosk handoff:
- Credentials stored encrypted with KMS/envelope encryption; never in DB plaintext or logs.
- Only worker job token for that tenant/customer/site may request short-lived decryption; every access audited.
- Rotation, revocation, compromise response, MFA policy, and separate threat model required.
- This replaces current P-07 default “no external password storage in MVP”; needs explicit decision.

### 4.4 Account creation rules
- AI may pre-fill registration forms from authorized vault data.
- Terms/privacy/consent acceptance is a human/legal action—AI must not silently accept on customer’s behalf.
- Generated passwords: only stored if credential vault approved; otherwise customer sets/enters via handoff and session is ephemeral.

---

## 5. CAPTCHA, OTP/MFA, payment and identity checks

**No bypass, evasion, solving-farm abuse, interception, or circumvention.**

On detecting a blocker:

1. Worker pauses safely (`awaiting_human_handoff`), preserving job/context within allowed limits.
2. System notifies Operator/customer through configured channel (portal notification, in-shop screen, secure handoff link).
3. Human completes the step:
   - CAPTCHA: human solves in the isolated browser/tablet view.
   - OTP/MFA: code goes to customer’s registered contact; customer enters via handoff UI; OTP value never stored/logged by FormPilot.
   - Payment: human explicitly authorizes/performs payment; no card entry by AI; if site supports payment link/invoice, show to human.
   - Identity verification: human completes; job resumes only after approved completion signal.
4. Timeout → cancel/handoff ended; audit event; no retry storm.
5. Resume only if job not expired/cancelled and authorization still valid.

If a site prohibits automation or requires a control the human cannot complete (e.g. unavailable official integration), mark integration blocked/manual-assisted only; do not evade.

---

## 6. Automation blockers and resilience

| Blocker | Handling |
|---|---|
| Layout/selector change | Detect via validation/canary; mark job `needs_review`; capture redacted evidence; create draft spec revision; disable if repeated |
| Unexpected field/step | Stop before submit; AI proposes mapping; policy decides clarification/handoff/manual review |
| Multiple accounts/profiles on site | Pause for human selection; never guess |
| Session expiry | Re-authenticate via approved handoff/session policy; no credential guessing |
| Rate limit/anti-bot | Respect site limits; backoff/pause; mark blocked; no evasion |
| Site maintenance/down | Bounded retry/backoff; notify operator; fallback manual |
| Submission timeout/unknown outcome | `needs_review`; reconcile before any retry; never duplicate blindly |
| File upload rejection | Surface safe reason; request replacement via document request; resume |
| Site requires terms acceptance | Human explicit acceptance; record evidence |
| Accessibility/legacy UI | Use semantic/accessible selectors first; AI visual/DOM assist allowed only within approved spec; no unsanctioned new origins |

---

## 7. Evidence, audit, and observability

- Every stage/attempt has audit events with actor/worker, job, tenant, customer, application, snapshot hash, integration revision, timestamps, outcome.
- Store confirmation text/reference, receipt metadata, screenshot hashes/redacted objects per retention decision U-23.
- No secrets/OTP/passwords/raw document content in logs; structured redacted logging.
- Dashboards/alerts: pause/handoff rate, submission success, drift, duplicate risk, cost, integration health.

---

## 8. Testing requirements (future implementation)

- Unit tests for integration spec schema, mapping, validation, authorization gates.
- Local mock external site end-to-end (fill, upload, submit, receipt) — no real customer data/accounts.
- SSRF/egress tests, isolation tests (no cross-job cookies), kill switch/cancel tests.
- Selector drift/canary tests, uncertain-outcome reconciliation tests, duplicate prevention.
- Human handoff tests for CAPTCHA/OTP/login/session expiry without bypass paths.
- RLS/tenant isolation tests for new tables and worker tokens.

---

## 9. Open decisions

- Which sites/integrations are approved first and how broad AI discovery may go before human/legal review.
- Whether to adopt encrypted credential vault (KMS) vs kiosk/session handoff only.
- Exact human-handoff UX/channels for CAPTCHA/OTP/payment/identity.
- Evidence retention/redaction rules (U-23), high-risk dual approval (U-30).
- Browser runtime/tooling dependency approval (Playwright deferred previously).
