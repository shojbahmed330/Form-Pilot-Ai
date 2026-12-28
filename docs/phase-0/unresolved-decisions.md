# FormPilot AI — Unresolved Decisions Register

**Status:** Living document
**Version:** 1.1
**Last updated:** 2026-12-15
**Rule:** A recommendation is not an approval. Only an explicit human decision changes status to Approved.

> **Owner direction update (2026-12-15):** The product owner approved the **AI Application Autopilot** direction: Operator gives one instruction; AI discovers target sites/requirements, performs vault gap analysis, generates missing-document QR upload requests, uses AI extraction/mapping to fill forms, and automatically submits under the configured consent/authorization policy. Existing A-07 manual per-submission internal review + customer approval is superseded in part: optional approval gates may be configured per site/risk, but manual field entry/review is not the default bottleneck. CAPTCHA/OTP/MFA/payment/identity/access-control bypass remains prohibited; human handoff/session handoff is required. Architecture: [`../architecture/ai-application-autopilot.md`](../architecture/ai-application-autopilot.md).

---

## 1. Status legend

| Status | Meaning |
|---|---|
| **Approved** | Explicitly approved by the user |
| **Proposed** | Architect recommendation awaiting approval |
| **Unresolved** | Missing information or decision; must not be assumed |
| **Deferred** | Intentionally outside MVP |

## 2. Approved baseline

| ID | Decision | Status |
|---|---|---|
| A-01 | B2B2C agency/operator model | Approved |
| A-02 | Organization is the tenant | Approved |
| A-03 | Roles Owner/Admin/Operator/Reviewer; Customer portal principal | Approved |
| A-04 | Strict cross-organization isolation | Approved |
| A-05 | Separate customer profile/documents/applications | Approved |
| A-06 | Customer consent before relevant AI/automation | Approved |
| A-07 | Internal review + customer approval before external submission | Approved historically; superseded in part by A-28 owner direction (optional approval gate per policy; full autopilot standing authorization supported) |
| A-08 | Complete staff audit trail | Approved |
| A-09 | MVP around business-to-many-customers | Approved |
| A-10 | Assignment-based customer access | Approved |
| A-11 | Separate staff/customer authorization | Approved |
| A-12 | Immutable document versions | Approved |
| A-13 | Snapshots, approvals, durable jobs, append-only audit | Approved |
| A-14 | RLS on every tenant-owned table | Approved |
| A-15 | Private document storage | Approved |
| A-16 | No service-role secrets in frontend | Approved |
| A-17 | Server-enforced consent/approval | Approved |
| A-18 | Isolated browser workers | Approved |
| A-19 | SSRF protection | Approved |
| A-20 | Idempotent submission | Approved |
| A-21 | Node.js 26 LTS (baseline 26.13.0, runtime policy 26.x), pnpm 12.27.0, pnpm workspace monorepo, exact version pinning in project and CI configuration | Approved |
| A-22 | U-03B approved: Fastify 5.12.9 API framework on Node.js 26.13.0 / pnpm 12.27.0 | Approved |
| A-23 | U-03D approved: Node.js 26.13.0 worker runtime; one `apps/worker` package with separate AI and Browser Worker entrypoints; API-mediated state changes; no application DB/service-role credentials; mock identity/queue in Gate 3; Playwright deferred | Approved |
| A-24 | U-34 approved: EdDSA/Ed25519 job-token contract v1 with 300-second TTL, 30-second skew, claim-time issuance, `jti`/worker/lease binding, and per-job-type claims; submission approvals only for `submit` | Approved |
| A-25 | U-35 approved: job-token contract v2 with `token_version=2`, `authorization_version`, `instance_id`, paired approval records, v1 rejection, and runtime-issued authenticated context | Approved |
| A-26 | U-03C approved: queue producer/consumer contract, tenant-scoped idempotency, lease/ack/nack/cancel lifecycle, tenant isolation, and a test-only in-memory foundation; production queue backend not selected | Approved |
| A-27 | Global customer identity and customer-owned document vault approved (2026-12-14): one persistent Customer ID across shops; customer-owned profile and global vault; tenant/shop/application are contexts; per-application, expiring, revocable authorization; Customer ID alone never authorizes. See `docs/architecture/customer-document-vault-owner-decisions.md`. | Approved |
| A-28 | AI Application Autopilot direction approved by owner (2026-12-15): Operator natural-language instruction drives full AI workflow—site discovery/requirements extraction, vault gap analysis, missing-document QR/upload requests, AI extraction/mapping/autofill, automatic submission under configured consent/authorization policy, evidence/audit; optional approval gate per site/risk; CAPTCHA/OTP/MFA/payment/identity/access-control bypass prohibited, human handoff required; login/session handoff/OAuth/API/optional approved encrypted credential vault architecture. Authoritative architecture: `docs/architecture/ai-application-autopilot.md`. | Approved (product direction); implementation decisions OD-01…OD-08 remain open |

## 3. Proposed (awaiting approval)

| ID | Decision | Recommendation | Impact if rejected |
|---|---|---|---|
| P-01 | Remove personal workspace; one-person business is an organization | Adopt | Would require a second tenancy model |
| P-02 | Customer portal identity required for AI/submission consent | Adopt | Staff-forged consent risk |
| P-03 | Customer is not an organization member role | Adopt | Permission confusion |
| P-04 | `tenant_id` canonical column referencing organizations | Adopt | Naming inconsistency; RLS ambiguity |
| P-05 | Approval binds snapshot + integration + expiry | Adopt | Replay/TOCTOU risk |
| P-06 | Assisted consent requires evidence + witness, disabled by default | Adopt | Small-business friction vs consent integrity |
| P-07 | No external-site password storage in MVP | Superseded in part by A-28 / OD-03: assisted kiosk/session handoff default; encrypted credential vault requires separate owner/security approval | Credential breach risk |
| P-08 | Staff MFA | Adopt mandatory | Account takeover risk |
| P-09 | AI runs asynchronously via worker | Adopt | API latency/cost coupling |
| P-10 | Private buckets + short-lived signed URLs | Adopt | Document exposure risk |
| P-11 | Monorepo with separate web/api/worker | Adopt | Deployment/trust boundary muddle |
| P-12 | Provider-neutral AI adapter | Adopt | Vendor lock-in |
| P-13 | Only assigned Reviewer records internal approval | Adopt | Contradiction with v0.2; separation weakened |
| P-14 | Reviewer annotates/returns, does not edit values | Adopt | Silent edits undermine review |
| P-18 | Customer profile updates via allowlisted RPC | Adopt | RLS cannot column-scope |
| P-19 | Service agreement recorded separately from consent | Adopt | Legal/consent conflation |
| P-22 | pg-boss queue baseline | **Engineering decision 2026-12-18:** durable Postgres job/stage RPC queue is baseline; pg-boss/other vendor queue may be added behind the queue port later. | Queue rework |

## 4. Unresolved decisions

| ID | Decision | Why it matters | Options | Blocking phase | Evidence/owner |
|---|---|---|---|---|---|
| U-01 | External site discovery scope, target site families, and execution enablement policy (broad AI discovery vs reviewed registry) | Autopilot execution needs ToS/risk review before enabling live submissions | Candidate sites; AI discovery draft + human/legal review; ToS review; kill switches | Phase 7–10 | Product + legal |
| U-02 | AI provider/model/region/retention | PII transfer, cost, quality | **Engineering decision 2026-12-18:** global provider-neutral OpenAI-compatible HTTP adapter; any provider/model via server-side config; external provider disabled by default; DPA/region still require legal approval before real customer data. | Phase 8 | Security + legal + product |
| U-03E | Production hosting provider | Frontend/API/worker deployment and region | **Engineering decision 2026-12-18:** provider-neutral containers (Fly/Render/ECS/Cloud Run compatible) + Vercel/Cloudflare static web; Supabase hosted Postgres/Auth/Storage region selected at deploy; no vendor lock-in. | Phase 1/12 | Engineering + legal |
| U-04 | Customer identity verification level | Consent/approval attribution; fraud risk | Email OTP, phone OTP, ID verification, in-person | Phase 3–4 | Product + legal |
| U-05 | Assisted consent evidence/witness standard | Prevents forged consent; supports low-digital customers | Single staff + signed form; two staff; OTP; none | Phase 5 | Legal + product |
| U-06 | Guardian/minor consent | Minors may be customers | Guardian verification; age gate; exclude minors | Phase 5 | Legal |
| U-08 | Controller/processor, DPA, jurisdictions, transfers | Legal basis and vendor terms | Org controller/platform processor; joint control | Phase 0–2 | Legal |
| U-09 | Billing in MVP | Scope/compliance | Defer; manual invoicing; provider | Phase 11 | Product |
| U-10 | Export formats for completed forms | Module A deliverable | PDF, CSV, JSON, signed PDF | Phase 7–9 | Product |
| U-11 | Reviewer edit vs annotate | Separation of duties | Annotate only (recommended); edit with new version | Phase 4/9 | Product |
| U-12 | Customer portability between organizations | Data rights/competition | Export/import; no transfer; delete/recreate | Phase 4/6 | Product + legal |
| U-13 | Notification channels | Approval/status UX | Email, in-app, SMS, none | Phase 11 | Product |
| U-14 | Bangla/English localization and WCAG target | Usability/accessibility | Bilingual; WCAG 2.2 AA | Phase 1/7 | Product |
| U-15 | Pricing/unit economics | Viability | Per application, per seat, per tenant | Post-MVP | Business |
| U-16 | Solo-operator internal review | Small-business adoption vs separation | Second Reviewer; self-review flag; customer-only approval | Phase 9 | Product + security |
| U-17 | Approval expiry duration | Security vs convenience | 24h/72h/7d | Phase 9 | Product + security |
| U-18 | Customer self-service profile fields | Accuracy vs risk | Contact only; contact+address; all | Phase 3–4 | Product |
| U-19R | Remaining U-19 details after size approval: exact allowed image formats, maximum documents per customer, PDF page limit, image pixel/dimension limit, other quotas | Wrong assumptions would silently expand the approved allowlist | JPEG/PNG; WebP; broader formats; quota/page/pixel values | Phase 6 | Security + product |
| U-20 | MFA mandatory vs optional for staff | Account takeover risk | Mandatory staff; optional customer | Phase 3 | Security |
| U-21 | Audit retention/access | Accountability vs privacy | 1/3/7 years; role-based read | Phase 5 | Legal + security |
| U-22 | AI cost caps/quotas | Cost control | Per tenant/job/day | Phase 8 | Product + finance |
| U-23 | Submission evidence retention | Dispute/audit vs PII | **Owner decision 2026-12-27:** hash/reference-only evidence retained **30 days** by default, then service-role purge clears hashes/receipt while preserving immutable status/audit metadata. | Phase 10 | Legal + security |
| U-24 | Organization deletion grace period | Recovery vs deletion rights | 7/30/90 days | Phase 4/6 | Product + legal |
| U-25 | Data residency region | Compliance/latency | Local, EU, US | Phase 2/12 | Legal + engineering |
| U-27 | Email provider | Deliverability/DPA | Resend/Postmark/SES | Phase 3/11 | Engineering |
| U-30 | High-risk site dual internal approval | Fraud/quality | One Reviewer; two Reviewers | Phase 9 | Product + risk |
| U-31 | Consent validity periods per purpose | Stale consent vs friction | Per-purpose duration; re-consent triggers | Phase 5 | Legal + product |
| U-32 | Whether multiple Owners are allowed | Ownership continuity vs control | Single Owner; multiple Owners | Phase 4 | Product |
| U-33 | Service agreement template/versioning and document-storage legal basis | Contract vs consent; legal sufficiency | Contract for service; document storage contract or separate consent | Phase 2–5 | Legal |

### 4.0 Owner-direction implementation decisions (OD-01…OD-08, 2026-12-15)

These decisions are needed to implement the approved A-28 AI Application Autopilot architecture; they do not reopen A-28 direction or the no-bypass safety constraints.

| ID | Decision | Why it matters | Options | Blocking phase | Evidence/owner |
|---|---|---|---|---|---|
| OD-01 | Auto-submit authority model | Defines when AI may submit without a per-application manual gate | **Engineering decision 2026-12-18:** default exact-snapshot approval for live submission; standing authorization supported for standard-risk sites with active scoped customer grant + consent + revocation checks; high-risk always approval-gated. Real-site unattended rollout remains owner/legal approval. | Autopilot implementation | Product + legal + security |
| OD-02 | Site discovery/execution policy | Balances broad AI discovery with ToS/risk control | **Engineering decision 2026-12-18:** broad AI research produces draft specs/requirements with evidence only; live execution requires owner-approved allowlist, ToS approved, approved current revision, passing canary, tenant enablement, and no kill switch. | Site integration phase | Product + legal |
| OD-03 | External-site credential/session handling | Walk-in customers need login/OTP/account creation support | **Engineering decision 2026-12-18:** official API/OAuth/SSO first; then assisted kiosk or remote handoff with ephemeral sessions; no password/OTP storage; encrypted vault deferred pending separate threat-model approval. | Browser worker/auth phase | Security + legal + product |
| OD-04 | CAPTCHA/OTP/MFA/payment/identity handoff UX | No bypass allowed; automation must pause/resume safely | **Engineering decision 2026-12-18:** assisted kiosk default; opt-in remote handoff with opaque hash-only token max 900s; human-only payment/identity; timeout/cancel expires; no password/OTP storage. | Browser worker phase | Product + security |
| OD-05 | QR document-request token policy | Secure missing-document collection | Token expiry, auth/step-up, notification channel, quotas/formats | Vault/QR phase | Security + product |
| OD-06 | AI provider/model/region/retention (U-02) | PII transfer, cost, quality | **Engineering decision 2026-12-18:** global provider-neutral OpenAI-compatible adapter configurable per provider/model/region; default disabled; server-side secrets only; legal/DPA signature still required for real data. | AI phase | Security + legal + product |
| OD-07 | Site ToS/legal and submission evidence retention (U-23) | Legal enablement and evidence PII risk | **Owner decision 2026-12-27:** per-site ToS approval required; hash/reference-only evidence retained **30 days** default with trusted purge; no raw screenshots/HTML/secrets; initial allowed categories listed in `owner-decisions-2026-12-27.md`. | Automation launch | Legal + security |
| OD-08 | High-risk site approval policy (U-30) | Government/visa/financial/identity risk | **Engineering decision 2026-12-18:** high-risk tiers always require exact-snapshot approval + assigned reviewer; standing/full autopilot never allowed. | Autopilot launch | Product + risk |

### 4.1 Decisions approved 2026-12-14 (vault)

The product owner approved the following. The authoritative record, exact requirements, technical implications, dependencies, and limitations is `docs/architecture/customer-document-vault-owner-decisions.md`.

| ID | Approved scope | Status | Remaining limitation |
|---|---|---|---|
| U-07 | Account deletion starts on request; all personal data, profile, document metadata, versions, and objects deleted within a maximum of 7 days (earlier when possible); immediate access revocation; retries/monitoring; verified completion; honest backup wording; no silent legal-hold override | **Approved** (deletion requirement) | Legal-hold exception and backup-erasure guarantee are not approved |
| U-19 | PDF ≤ 50 MB; images ≤ 30 MB; server-side MIME/magic-byte validation; filename normalization; secure PDF structure and image dimension checks; dangerous formats blocked | **Partially approved** | Image formats, quotas, PDF page limit, image pixel limit remain U-19R |
| U-26 | Self-hosted ClamAV; isolated worker; private quarantine; updated signatures; bounded resources; retries; fail closed; no availability before clean scan | **Approved** | Managed scanner is future/separate approval |
| U-28 | Self-registration; shop-assisted registration with verification/consent; customer and consented staff upload; customer ownership; actor provenance; audit; no blanket vault access; per-application authorization | **Approved** | Consent evidence standard and staff authorization design remain unresolved |
| U-29 | Append-only audit; SHA-256 hash chain with preceding-event reference; regular verification; separate-boundary anchors; no update/delete via ordinary permissions; WORM later | **Approved** | Anchor infrastructure and WORM are future implementation; not tamper-proof by chain alone |

Engineering prerequisites still open after these approvals: D-07 staff authorization, D-08 storage architecture, D-09 vocabulary, D-10 versioning/concurrency, D-11 storage/database consistency, and D-12 AI/OCR (future). See `docs/architecture/customer-document-vault-readiness.md`.

### 4.2 Task 20 classification — no status changes

Task 20 classified every remaining U/P item into A–F and recorded engineering defaults for D-07–D-12/U-19R without converting any item to Approved. See:

- `docs/architecture/decision-classification.md`
- `docs/architecture/final-decision-closure.md`

No unresolved item currently blocks the existing Customer Portal slice; screens with absent backend/schema remain explicitly blocked rather than simulated. Owner/legal policy items (legal basis, legal-hold conflict, AI provider, external sites, hosting, pricing, residency, backup guarantees) remain open for their future phases.

## 5. Deferred

| Item | Status |
|---|---|
| Subscription billing | Deferred |
| QR workflow | Planned for AI Application Autopilot (architecture added 2026-12-15) |
| AI site discovery | Planned under OD-02/integration registry policy |
| Unlimited integrations | Deferred |
| Browser automation runtime/tooling (Playwright version approval) | Planned; implementation dependency approval required |
| Multiple AI providers | Deferred |
| Enterprise analytics | Deferred |
| Marketplace | Deferred |
| Native mobile apps | Deferred |
| White-label branding | Deferred |
| Marketing automation | Deferred |

## 6. Decision process

For each decision:

1. Name an owner.
2. Record options and tradeoffs.
3. Cite evidence (legal review, PoC, vendor terms, cost model).
4. Record decision, date, rationale, and affected documents.
5. Update status to Approved/Deferred.
6. Update dependent docs (`architecture-decisions.md`, `rls-policy-matrix.md`, `api-contract.md`, etc.).

## 7. Phase 1 staged gates

Phase 1 is staged. Each gate needs explicit human approval.

- **Gate 1 — Repository/Toolchain:** complete at commit `8b48b81`; U-03A is **Approved**. May create repo structure, workspace config, shared config, minimal web shell, basic CI, env/test scaffolding. No product features, schema, migrations, or cloud.
- **Gate 2 — API Foundation:** U-03B is **Approved** (Fastify 5.12.9); Gate 2 is complete and committed at `d89c64c`. API skeleton, foundational tests, and API workspace/build/CI integration are implemented.
- **Gate 3 — Worker Foundation:** U-03D, U-34, and U-35 are **Approved**; Gate 3 is accepted and committed at `c40fd57`. It uses mock worker identity, a mock issuer, and a mock/in-memory queue adapter; worker skeleton and security boundaries only. Playwright/browser launch, real queue, AI provider calls, and external sites remain out of scope.
- **Gate 4 — Queue Integration:** U-03C is **Approved** for the queue contract/foundation; Task 15 is committed at `c573abf` and Gate 4 is complete. Production queue backend selection remains deferred. Task 14 Phase 1 exit review awaits human acceptance.
- **Production hosting:** requires **U-03E**; does not block local Gate 1 work.

Phase 1 can scaffold without U-01, U-02, U-04, U-07, U-08, but those block later phases. U-03A, U-03B, U-03D, U-34, U-35, and U-03C (queue contract) are approved; production queue backend selection and U-03E remain unresolved. Proposed technologies are not approved by appearing in the plan.

## 8. Explicit non-decisions

This register does not approve:

- any external site,
- any AI provider,
- any hosting vendor,
- any retention period,
- any legal basis,
- any solo-operator exception,
- any change to the approved dual-approval rule.

---

## 9. U-03B approval record

| Field | Value |
|---|---|
| Decision ID | U-03B |
| Approved baseline | A-22 |
| Subject | API framework |
| Selected framework | Fastify |
| Version | `5.12.9` |
| Runtime baseline | Node.js `26.13.0` |
| Package manager | pnpm `12.27.0` |
| Approval status | Human approved |
| Approval date | 2026-12-13 |

**Rationale:** Fastify v5.12.9 CI tests Node 20, 22, 24, and 26; first-class TypeScript support; schema-first validation and serialization; plugin encapsulation for staff/portal/internal authorization boundaries; Pino-based structured logging; `app.inject()` testing; low operational complexity.

**Not approved by U-03B:** `@fastify/rate-limit`, `@fastify/helmet`, `@fastify/cors`, `@fastify/under-pressure`, `fastify-type-provider-zod`, `@fastify/swagger`, OpenAPI generation, additional logging/observability packages, rate-limit values or shared storage, authentication implementation, database integration, Supabase cloud resources, and product endpoints. These remain proposals or unresolved implementation details until separately reviewed.

**Caveats:** Fastify's public LTS table still lists Node 20/22 for v5, but v5.12.9 CI includes Node 26; add a Node `26.13.0` smoke test. No Fastify dependency is installed and no API code exists. Gate 2 still requires separate explicit human authorization.

**Source review:** 2026-12-13 `GATE_2_ARCHITECTURE_DECISION_REVIEW.md` (response-only; not committed to the repository).

---

## 10. U-03D approval record

| Field | Value |
|---|---|
| Decision ID | U-03D |
| Approved baseline | A-23 |
| Subject | Worker runtime and isolation model |
| Runtime | Node.js `26.13.0` |
| Package shape | One `apps/worker` package with separate AI Worker and Browser Worker entrypoints/containers |
| Approval status | Human approved |
| Approval date | 2026-12-13 |

**Approved scope:**

- AI Worker must not include browser automation.
- Browser Worker must not receive AI provider credentials.
- Neither worker receives application database or Supabase service-role credentials.
- Worker state changes are API-mediated.
- Gate 3 uses a mock `WorkerIdentityResolver`.
- Gate 3 uses mock claim/lease services and a mock/in-memory queue adapter.
- No real queue integration in Gate 3.
- Initial Browser Worker concurrency target: one job per container.
- Worker logging uses a minimal safe logger with recursive redaction; no direct Pino dependency is approved.
- Graceful shutdown, lease handling, job-scoped temporary files, resource limits, and worker health are part of the Gate 3 foundation.

**Deferred:** Playwright `1.66.0`, `@playwright/test`, browser launch, external-site automation, production worker identity, real queue, AI provider calls, and production hosting.

**Caveats:** Gate 3 implementation is authorized and implemented locally but uncommitted; commit/push requires separate authorization. Production identity and hosting remain unresolved. Playwright must not be installed until separately approved.

**Source review:** 2026-12-13 Gate 3 architecture review (response-only; not committed to the repository).

---

## 11. U-34 approval record

| Field | Value |
|---|---|
| Decision ID | U-34 |
| Approved baseline | A-24 |
| Subject | Shared job-token contract v1 |
| Signing | EdDSA using Ed25519 only |
| Issuer / audience | `formpilot-api` / `formpilot-worker` |
| Token version | `1` |
| Approval status | Human approved |
| Approval date | 2026-12-13 |

**Header:** `alg=EdDSA`, `typ=JWT`, `kid` = RFC 7638 JWK thumbprint.

**Claim matrix:**

| Claim | `ai_extract` | `ai_map` | `submit` |
|---|---|---|---|
| `iss`, `aud`, `sub`, `jti`, `iat`, `nbf`, `exp`, `token_version` | Required | Required | Required |
| `tenant_id`, `customer_id`, `application_id` | Required | Required | Required |
| `job_type`, `scope`, `attempt`, `worker_id`, `lease_id`, `worker_pool` | Required | Required | Required |
| `document_version_ids` | Required | Optional | Absent |
| `form_template_version_id` | Absent | Required | Absent |
| `snapshot_id`, `snapshot_hash` | Absent | Absent | Required |
| `integration_id` | Absent | Absent | Required, non-null |
| `approval_request_ids` | Absent | Absent | Required; exactly two |
| `approval_ids` | Absent | Absent | Required; exactly two |

**Timing and replay:** 300-second default lifetime; 30-second clock skew; 15-minute maximum; heartbeat refresh issues a new `jti`; track `jti` hashes, job ID, attempt, worker ID, lease ID, expiry, and revocation state. Reject expired, revoked, superseded, replayed, or lease-mismatched tokens.

**Issuance and authorization:** claim-time issuance only; never place a signed token in a queue payload; worker identity and lease ownership must be verified; API/database state revalidation remains authoritative; never log raw tokens or place them in URLs, browser storage, logs, or error responses.

**Key management:** Ed25519 asymmetric key pair; private key remains in the API secret-management boundary; public JWKS; proposed 90-day rotation with overlap; unknown `kid` fails closed; emergency rotation can revoke the old key.

**Per-job-type distinctions:** AI jobs must not contain submission snapshot, integration, or approval claims. `submit` requires `snapshot_id`, a 64-character `snapshot_hash`, a non-null `integration_id`, and exactly one internal-review and one customer approval, revalidated against authoritative database state.

**Not approved by U-34:** token signing/verification implementation, `jose` installation, API internal worker endpoints, production key storage, and production worker identity integration. Gate 3 implementation still requires separate authorization. **Status update (2026-12-13):** separate Gate 3 implementation authorization was granted; `jose@6.3.1` is installed and verification is implemented locally, uncommitted.

**Source review:** 2026-12-13 Gate 3 architecture review (response-only; not committed to the repository).

---

## 12. U-35 approved — Job-token contract v2

**Status:** **Approved (U-35 / A-25), 2026-12-13.**

| Field | Value |
|---|---|
| Decision | U-35 — Job-token contract v2 |
| Decision identifier | A-25 / ADR-021 |
| Status | Human approved |
| Approval date | 2026-12-13 |
| Approved schema | `token_version=2`, `authorization_version`, `instance_id`, paired `approvals` |
| V1 handling | Rejected by the v2 verifier |
| Production execution | Disabled |

**Proposal record:** [`adr-021-job-token-v2-proposal.md`](adr-021-job-token-v2-proposal.md)

**Summary:** Bumped the job-token contract to `token_version=2`, added `authorization_version` and `instance_id`, replaced parallel approval arrays with paired `approvals` records, and required runtime-issued authenticated execution context from a private trust boundary. V1 tokens are rejected by the v2 verifier. Production job execution remains disabled until a real authenticated API adapter and durable replay/revocation providers exist.

**History:** U-34 / A-24 remains the approved original v1 decision. U-35 / A-25 is the approved v2 revision; v1 and v2 are not interchangeable.

---

## 13. U-03C approval record — Queue contract

**Status:** **Approved (U-03C / A-26), 2026-12-13.**

| Field | Value |
|---|---|
| Decision | U-03C — Queue contract and integration foundation |
| Decision identifier | A-26 / ADR-022 |
| Status | Human approved |
| Approval date | 2026-12-13 |
| Approved scope | Producer/consumer contracts, tenant-scoped idempotency, lease/ack/nack/cancel lifecycle, state transitions, tenant isolation, reference-only payloads, and a test-only in-memory adapter |
| Production queue backend | Not selected |
| Production consumer wiring | Not approved; worker entrypoints remain health-only |
| Durable queue behavior | Not claimed |
| pg-boss / SQS / Redis / other vendor | Not approved by U-03C |

**Contract record:** Task 15 in [`phase-1-implementation-plan.md`](phase-1-implementation-plan.md) and ADR-022 in [`architecture-decisions.md`](architecture-decisions.md).

**Deferred:** Production queue vendor selection and durable queue deployment remain deferred. The test-only in-memory adapter is single-process and non-durable. Task 15 is committed at `c573abf`; Gate 4 is complete. Phase 1 acceptance is pending Task 14 human review.
