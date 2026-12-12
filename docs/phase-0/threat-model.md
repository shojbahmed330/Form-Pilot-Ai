# FormPilot AI — Security Threat Model

**Status:** Proposed
**Version:** 1.1 (expanded for Phase 0 scope)
**Last updated:** 2026-12-12
**Related:** `rls-policy-matrix.md`, `browser-automation-policy.md`, `consent-and-privacy.md`
**Implementation state:** No runtime exists. This is a design-stage threat model, not a penetration test.

---

## 1. Scope and method

This threat model covers the B2B2C agency workspace, Document Vault, AI processing, customer consent/approval, and allowlisted browser submission.

Method: asset/actor/trust-boundary analysis plus STRIDE-style scenarios. Severity reflects impact if the control fails. Status:

- **Designed:** architecture addresses it; implementation still required.
- **Planned:** control must be built and tested.
- **Proposed:** requires approval.
- **Unresolved:** decision/vendor/legal input missing.

## 2. Assets

| Asset | Sensitivity |
|---|---|
| Customer PII (names, addresses, DOB, IDs) | Critical |
| Identity documents (passport, ID, proof of address) | Critical |
| Application values and submitted payloads | Critical |
| Consent evidence | High |
| Service agreement acceptance evidence | High |
| Approvals and snapshot hashes | High |
| Approval lifecycle events | High |
| Audit logs | High |
| Staff/customer sessions | High |
| External-site credentials/sessions | Critical |
| AI prompts/outputs and provider keys | High |
| Service-role/database keys | Critical |
| Submission authorizations | High |
| Submission receipts/evidence | High |

## 3. Actors

- Anonymous internet attacker.
- Malicious or compromised staff member.
- Curious/over-privileged Admin.
- Offboarded employee.
- Malicious or impersonated customer.
- External website or its anti-automation system.
- AI provider or its subprocessors.
- Supply-chain attacker (npm, browser binary, SDK).
- Automated bot / credential stuffer.
- Insider exporter.

## 4. Trust boundaries

1. Staff browser → API.
2. Customer portal browser → API.
3. API → PostgreSQL.
4. API → Storage.
5. API → AI provider.
6. API → Queue.
7. Worker → external site.
8. Worker → API/DB.
9. Organization → organization.
10. Staff → customer (assignment boundary).
11. Operator ↔ Reviewer (separation of duties).
12. Customer ↔ staff (consent/approval boundary).

## 5. Threat register

| ID | STRIDE | Scenario | Severity | Controls | Status |
|---|---|---|---|---|---|
| T01 | Spoofing | Staff account takeover exposes many customers | High | Staff MFA, strong auth, session revocation, anomaly alerts, rate limits | Planned |
| T02 | Spoofing | Customer magic-link interception enables fake consent/approval | High | Single-use short-lived tokens, OTP, device binding, customer notification | Planned |
| T03 | Tampering | Staff alters data after approval and submits | Critical | Immutable snapshot + hash; snapshot `customer_id`/`integration_id`; approval bound to hash/customer/application/integration; edits invalidate; server recheck | Designed |
| T04 | Repudiation | Staff denies an action | High | Append-only audit with actor, request ID, timestamp, hash | Designed |
| T05 | Information disclosure | Cross-tenant IDOR via missing filter/RLS | Critical | Server-derived tenant; RLS; composite FKs; two-tenant tests | Planned |
| T06 | Information disclosure | Operator browses unassigned customers | High | Assignment-scoped API + RLS; access audit; anomaly detection | Planned |
| T07 | Elevation | Staff self-assigns Admin/Owner | Critical | Server-only role changes; Owner/Admin constraints; last-owner; audit | Designed |
| T08 | Elevation | Customer portal user reaches staff endpoints or another customer | Critical | Separate principals/guards; own-record RLS; no staff claims | Planned |
| T09 | Spoofing | Staff forges customer consent or service-agreement acceptance | High | Portal-first consent/agreement; assisted evidence + witness/OTP; separate records; immutable; notification | Proposed |
| T10 | Tampering | AI/submission runs after consent revocation | High | Gate at enqueue and execution; cancellation; consent epoch; worker recheck | Designed |
| T11 | Elevation | Submission without required approvals | Critical | Approval service; serialized authorization transaction; snapshot/customer/application/integration binding; approval_request_id; approval_events current state; worker denies by default | Designed |
| T12 | Replay | Old approval reused after data change or for another site | High | Approval binds tenant + customer + application + snapshot + integration + type + approver + expiry; single-use approval_request_id; approval_events history | Designed |
| T13 | Tampering | Prompt injection in a document manipulates extraction/exfiltration | High | Untrusted delimiters; no tools/URLs; strict schema; source citations; review; injection tests | Planned |
| T14 | Information disclosure | PII sent to AI without consent/DPA or retained improperly | High | Consent gate; minimization/redaction; DPA/ZDR; region; no training | Unresolved vendor |
| T15 | Tampering | AI hallucination produces false submitted values | High | Source required; confidence thresholds; reviewer + customer approval; no inference of missing PII | Designed |
| T16 | Tampering | Malicious upload/parser exploit/zip bomb | High | Magic-byte validation, size limits, AV scan, sandbox parsing, quarantine | Planned |
| T17 | Information disclosure | Public bucket, guessable path, or leaked signed URL | Critical | Private buckets; tenant/customer paths; short TTL; no listing; referrer policy | Designed |
| T18 | Tampering | SSRF via URL/redirect/DNS rebinding | High | Integration allowlist only; DNS/IP validation; redirect recheck; egress firewall; metadata block | Designed |
| T19 | Elevation | Worker compromise leads to lateral movement | Critical | Ephemeral isolated containers; scoped job token; no broad service key; egress allowlist | Planned |
| T20 | Information disclosure | External-site credentials/session stolen | Critical | No password storage in MVP; user-assisted login; ephemeral context; redaction | Proposed |
| T21 | Repudiation | Duplicate submission after timeout/retry | High | Idempotency key; attempt state; confirmation detection; manual reconciliation | Designed |
| T22 | Tampering | Audit log altered/deleted | High | Append-only; no update/delete grants; restricted read; optional hash chain/WORM | Designed |
| T23 | Information disclosure | Service-role key leaks to client/worker/logs | Critical | Secret manager; env separation; bundle checks; log redaction; rotation | Planned |
| T24 | Compliance | Automation violates site ToS/law | High | Per-site legal review; written approval; allowlist; kill switch; manual fallback | Unresolved |
| T25 | Information disclosure | Deleted data persists in backups/logs/AI | High | Retention jobs; backup expiry; provider deletion; documented exceptions | Unresolved |
| T26 | Information disclosure | Insider bulk export of customer data | High | Export permission; rate limits; watermarking; audit; DLP alerts | Proposed |
| T27 | Denial of service | AI/job cost exhaustion | Medium | Quotas, budgets, rate limits, job caps, alerts | Planned |
| T28 | Supply chain | Compromised npm package/Playwright binary/AI SDK | High | Lockfile, pinned versions, dependency scanning, SBOM, vendor review | Planned |
| T29 | Spoofing | Fake customer intake used to phish or launder data | High | Identity verification (U-04), email/phone verification, document checks, audit | Unresolved |
| T30 | Information disclosure | Notification leaks PII or is spoofed | Medium | Authenticated templates, SPF/DKIM/DMARC, minimal data, signed links | Planned |
| T31 | Spoofing | Invitation token replay or forwarding | High | Single-use hashed tokens, expiry, email binding, acceptance audit, session binding | Planned |
| T32 | Elevation | Assignment manipulation grants access to all customers | High | Owner/Admin-only assignment writes; audit; assignment scope rechecked per request | Planned |
| T33 | Tampering | Customer edits sensitive profile fields via direct API | High | Customer RPC allowlist; column-level server checks; RLS denies direct writes | Designed |
| T34 | Repudiation | Approval request token stolen/replayed | Critical | Single-use token hash, short expiry, snapshot/integration binding, OTP, consumption audit | Designed |
| T35 | Information disclosure | AI provider subprocessor or region mismatch | High | DPA, subprocessor review, region config, data map, annual review | Unresolved |
| T36 | Tampering | Integration selector drift fills wrong field/account | High | Versioned integration spec, canary tests, preview, human approval, kill switch | Planned |
| T37 | Elevation | Offboarded staff retains token/session | High | Session revocation, membership check per request, short token TTL, audit | Planned |
| T38 | Information disclosure | Export contains another customer's data | Critical | Tenant/customer-scoped export query, tests, audit, rate limits | Planned |
| T39 | Tampering | Snapshot/approval/application integration mismatch | Critical | `integration_id` on snapshot/request/approval; composite FKs; trigger validation; worker recheck; custom-form null rule | Designed |
| T40 | Compliance | Service agreement treated as AI/submission consent | High | Separate `service_agreements`; consent gates per purpose; legal review; no inferred consent | Proposed |
| T41 | Tampering | Approval revoked/expired but queued or running job still submits | Critical | Append-only `approval_events`; shared ascending-id lock protocol for authorization/revocation; revocation before authorization blocks; after external start stop further actions, mark uncertain, reconcile; no blind retry | Designed |
| T42 | Repudiation | Uncertain external outcome blindly retried, duplicating submission | Critical | `needs_review`; crash-boundary reconciliation; new authorization/idempotency key; evidence preserved | Designed |
| T43 | Spoofing | Forged/replayed worker job token authorizes a job | High | Asymmetric signing, issuer/audience, `kid` rotation, short expiry, `jti` replay tracking, tenant/job claim + `approval_events.job_id` binding, fail closed | Planned |

## 6. Agency-specific abuse cases

1. Rogue Operator exports passports/IDs for assigned customers.
2. Agency A creates a customer record using Agency B's customer email to phish.
3. Staff runs AI or submits without the customer's knowledge.
4. Staff uses assisted consent to manufacture approval.
5. Customer revokes consent; staff re-adds a consent record.
6. Staff belongs to two agencies and copies data across.
7. Offboarded employee retains a session or portal link.
8. Shared worker leaks cookies/session between jobs.
9. Malicious customer uploads a crafted PDF targeting the parser/worker.
10. Integration selectors change; wrong field/account is used.
11. Customer has two accounts on the same site; submission goes to the wrong one.
12. Staff approves a snapshot, then changes the target integration.
13. Reviewer approves their own prepared application.
14. Customer approval link is forwarded to a staff member.
15. Admin quietly assigns themselves to all customers.
16. Owner exports the entire tenant before offboarding.
17. Customer edits passport number directly through an API.
18. Staff changes the target URL after approval.

## 7. Risk ranking

| Rank | Threats |
|---|---|
| Critical | T03, T05, T07, T08, T11, T17, T19, T20, T23, T34, T38, T39, T41, T42 |
| High | T01, T02, T04, T06, T09, T10, T12, T13, T14, T15, T16, T18, T21, T22, T24, T25, T26, T28, T29, T31, T32, T33, T35, T36, T37, T40, T43 |
| Medium | T27, T30 |

## 8. Residual risks

- Legitimate insiders can still exfiltrate data; controls detect/deter, not eliminate.
- Customer device/email compromise can defeat portal approval.
- External site changes and anti-automation behavior can break workflows.
- AI provider breach or policy change.
- Legal/regulatory interpretation of controller/processor roles.
- Browser automation may be prohibited by some sites even with consent.
- No runtime validation exists; this is design-stage only.

## 9. Test mapping

| Test area | Threats |
|---|---|
| Two-tenant/two-customer RLS | T05, T06, T08, T38 |
| Role escalation/last owner | T07, T32, T37 |
| Consent forgery/revocation races | T09, T10 |
| Approval bypass/replay/TOCTOU | T03, T11, T12, T34, T41 |
| Approval revocation/job cancellation | T41 |
| Uncertain outcome/retry | T42 |
| Worker job-token forgery/replay | T43 |
| Snapshot hash/integration binding | T03, T12, T36, T39 |
| Service agreement/consent separation | T09, T40 |
| Prompt injection/PII minimization | T13, T14, T15, T35 |
| Upload validation/malware | T16 |
| Storage isolation/signed URL | T17 |
| SSRF/worker isolation | T18, T19 |
| Credential handling | T20 |
| Idempotency/duplicate submission | T21 |
| Audit tamper/append-only | T22 |
| Secret scanning/bundle checks | T23 |
| ToS/legal gate | T24 |
| Retention/deletion | T25 |
| Export authorization | T26, T38 |
| Cost/rate limits | T27 |
| Supply chain | T28 |
| Identity verification | T29 |
| Notifications | T30 |
| Invitations | T31 |

## 10. Security acceptance gates

| Phase | Gate |
|---|---|
| 1 | Lockfile, secret scan, env separation, CI |
| 2 | Two-tenant RLS, composite FKs, storage policies |
| 3 | Staff MFA, session revocation, portal separation |
| 4 | Role/assignment matrix tests, no self-escalation |
| 5 | Consent gates, revocation races, append-only audit |
| 6 | Upload validation, AV, signed URL expiry |
| 7 | Schema validation, XSS tests |
| 8 | Prompt-injection corpus, PII minimization, cost caps |
| 9 | Approval hash, TOCTOU, replay, idempotency, duplicate tests |
| 10 | SSRF, worker isolation, kill switch, credential redaction |
| 12 | Pen test, restore drill, monitoring, incident runbook |

## 11. Unverified assumptions

- Hosted Supabase project configuration and RLS behavior.
- Selected AI provider terms and actual retention.
- External site ToS and technical feasibility.
- Customer identity assurance level.
- Legal basis and controller/processor allocation.
- Deployment topology and network controls.

## 12. No implementation claim

No control in this document is implemented. No penetration test has been performed.
