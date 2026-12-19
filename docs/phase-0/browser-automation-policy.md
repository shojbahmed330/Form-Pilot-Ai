# FormPilot AI — Browser Automation Policy

**Status:** Updated 2026-12-19. **Playwright/browser runtime approved by owner and implemented locally:** `apps/worker/src/browser/playwright-driver.ts` (pinned Playwright 1.66.1, isolated Chromium per job, ephemeral BrowserContext, route-level egress allowlist, redirect/final-URL revalidation, blocker detection with human handoff and no bypass, hash-only evidence, timeouts/cleanup), browser worker loop/runtime/bootstrap/main, and `Dockerfile.browser` Chromium install; real-browser tests pass against a local synthetic site. Hosted Supabase migrations 45/45 applied and 30/30 hosted rollback RLS suites verified. Live external site submission remains gated on per-site owner/legal ToS/allowlist approval; remote browser screen relay and production API-mediated browser adapter deployment remain pending. Supersedes conflicting older restrictions on discovery/manual-only workflow; safety prohibitions remain non-negotiable.

**Related:** [`../architecture/ai-application-autopilot.md`](../architecture/ai-application-autopilot.md), [`../architecture/site-automation-and-human-handoff.md`](../architecture/site-automation-and-human-handoff.md), [`human-approval-workflow.md`](human-approval-workflow.md)

---

## 1. Scope

This policy governs AI site discovery, integration specifications, the isolated browser worker, account login/session handling, and automated form filling/submission on external websites after an Operator instruction and required customer authorization/consent.

AI may discover broad target sites and draft integration specs. Live execution is allowed only for integrations enabled under policy (approved ToS/risk status, tenant enablement, kill switch ready).

## 2. Non-negotiable prohibitions

- No CAPTCHA bypass, solving-farm abuse, or bot-detection evasion.
- No OTP/MFA interception or bypass.
- No payment execution or card entry by AI without explicit human authorization; no payment bypass.
- No identity-verification bypass.
- No rate-limit or access-control circumvention.
- No stolen, shared, or scraped credentials.
- No use of AI-controlled browser tools outside the approved integration/snapshot scope.
- No open-web arbitrary URL execution outside the integration allowlist/approval policy (discovery may research candidates; execution needs an approved integration spec).
- No submission after consent/authorization revocation or snapshot mismatch.

If a site requires a prohibited step, the job pauses for human handoff or manual-assisted fallback.

## 3. Site discovery and integration registry

Each integration has a versioned spec:

| Field | Requirement |
|---|---|
| Site name and canonical domain | Exact host; URL patterns reviewed |
| Approved URL patterns | Paths permitted for the workflow |
| Target program/post resolution | How program/department is mapped |
| ToS/legal status | `approved` / `prohibited` / `unreviewed`; unreviewed/prohibited disabled for live submission |
| Risk tier | Standard/high-risk; high-risk may require approval gate |
| Authentication method | Public, user-assisted session handoff, OAuth/SSO/API, or approved credential vault |
| Required fields/documents | Versioned RequirementSet mapping |
| File upload rules | Types/sizes accepted |
| Confirmation signal | Receipt/reference/confirmation text proving success |
| Rate limits/quotas | Per tenant/account/site |
| Known blockers/failure modes | CAPTCHA, OTP, drift, maintenance |
| Test target | Synthetic/mock/local test account where allowed |
| Change owner/version | Who maintains spec and revision history |
| Kill switch | Per integration, tenant, global |

AI-discovered specs start as `draft`; schema validation, selector checks, and policy/ToS review are required before `approved` and tenant enablement.

## 4. Credentials and sessions

**Preferred order:**

1. Official API/OAuth/SSO/partner integration (no password handling).
2. Assisted kiosk/session handoff: customer enters credentials/OTP privately in an isolated browser/tablet session; Operator never sees passwords; session ephemeral; context destroyed after job.
3. Remote secure handoff link for customer to complete login/OTP on their own device (session relay design required).
4. Encrypted credential vault (future) only with separate owner/security approval: KMS/envelope encryption, short-lived worker decryption tokens, full access audit, rotation, revocation, compromise playbook, separate threat model.

Rules:

- No plaintext credentials in DB/logs/screenshots/error messages.
- OTPs/MFA codes never stored by FormPilot; entered directly via human handoff.
- Account creation: AI may pre-fill forms; human explicitly accepts terms/privacy and completes verification. AI does not silently consent for the customer.
- Cookies/local storage are job-scoped and destroyed; no cross-job/cross-tenant/cross-customer reuse.

## 5. Worker isolation and network controls

- Separate isolated runtime/container; one job per ephemeral browser context.
- Read-only filesystem except job-scoped temp directory; CPU/memory/time limits.
- No broad service-role key; short-lived job token binds tenant, customer, application, snapshot hash, integration revision, authorization/consent IDs, expiry.
- Egress restricted to integration hosts; SSRF protections (DNS/IP validation, redirect checks, block metadata/private/loopback/link-local, no file/data/ftp navigation).
- Uploads only to integration-approved endpoints; no arbitrary URLs from user/site content.
- Browser binaries/dependencies are pinned and reviewed: `playwright@1.66.1` with pinned Chromium installed in `Dockerfile.browser` under `/ms-playwright`; the browser worker runs as non-root `node` user. Each session launches a fresh browser with no persistent profile and an ephemeral context; off-allowlist requests and redirect targets are blocked and URL policy is revalidated after navigation.

## 6. Submission preconditions

Worker/orchestrator verifies immediately before acting:

1. Job queued/running, not cancelled/killed.
2. Valid unexpired job token matching job/tenant/customer/application/snapshot/integration.
3. Snapshot hash matches current application/submission snapshot; no data/integration change after authorization.
4. Required customer consent/authorization is active and policy-current (AI processing, vault access, external submission).
5. Any configured approval gate is active and bound to the same snapshot/integration/customer/application; full-autopilot policy records standing authorization where enabled.
6. Integration enabled for tenant, ToS/risk policy `approved`, kill switch off.
7. No successful/active duplicate submission for the same snapshot/idempotency key.
8. Site requirements/fees/payment/identity constraints satisfied or handed off; no unpermitted blocker bypass.

Failure = abort/audit/`needs_review` or cancelled as appropriate.

## 7. Execution rules

- Navigate only within approved URL patterns/spec.
- Fill only mapped snapshot fields; never invent values.
- Upload only snapshot document versions.
- Auto-submit according to configured autopilot policy; pause for human handoff on CAPTCHA/OTP/MFA/payment/identity/login/terms/unexpected field/account ambiguity.
- Record dispatch intent (`external_started_at`) before external submission request; distinguish confirmed submission (receipt/reference) from uncertain outcome.
- Capture redacted evidence (screenshots/hashes/confirmation text) per retention policy.
- Never blindly retry after timeout/uncertain response; reconcile first.
- Respect revocation: before dispatch cancel/stop; after dispatch stop further actions and record known/uncertain outcome.

## 8. Idempotency and duplicates

- Unique idempotency key per application/snapshot/integration.
- At most one active attempt for a snapshot.
- Before retry, check site-side/receipt evidence for existing submission.
- `needs_review` is preferable to duplicate submission; manual reconciliation is first-class.
- Known failure retry requires reconciliation/new authorization transaction; uncertain outcome cannot auto-retry.

## 9. Evidence and audit

Record job/worker/integration revision, timestamps, canonical URL, snapshot hash/ID, consent/authorization IDs, handoff outcomes (never OTP/password), confirmation reference/text, redacted screenshot hash/object path, redacted errors, and audit events for every transition. Evidence retention/redaction follows U-23 decision.

## 10. Rate limits, quotas, kill switch

- Per tenant/integration/account/concurrency/daily caps; bounded backoff/retries; cost/time budgets and alerts.
- Kill switch per integration/tenant/global stops new jobs, cancels running where possible, prevents retries, audits/alerts; explicit re-enable with audit.

## 11. ToS and legal

- Each integration requires ToS/legal review before live submission; AI discovery does not replace review.
- Customer consent does not override site prohibitions.
- Prohibited sites are disabled for automation; manual-assisted workflow may remain.
- Store review owner/date and revision in integration registry.

## 12. Testing (when implemented)

Unit tests for spec schema/precondition/token validation; local mock-site end-to-end; SSRF/egress; isolation/no shared cookies; cancellation/kill switch; duplicate reconciliation; selector drift/canary; consent/authorization mismatch; evidence redaction. No real customer accounts/documents in tests.

## 13. Open decisions

See OD-01…OD-08 in [`../architecture/ai-application-autopilot.md`](../architecture/ai-application-autopilot.md): auto-submit authority, site scope/discovery review, credential/session handling, CAPTCHA/OTP/payment/identity handoff UX, QR upload policy, AI provider U-02, ToS/evidence retention U-23, high-risk site policy U-30.
