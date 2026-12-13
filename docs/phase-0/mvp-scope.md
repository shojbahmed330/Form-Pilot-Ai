# FormPilot AI — MVP Scope

**Status:** Proposed; product scope corrected 2026-12-14

**Version:** 1.1

**Implementation state:** Partially implemented. Customer identity/profile contracts and local schema, deletion lifecycle, and a WIP customer portal foundation exist. External-site application preparation, AI runtime, review/approval persistence, browser submission, and production deployment are not implemented.

---

## 1. MVP definition

The MVP is a **B2B2C agency workspace** for processing customer applications on **existing third-party websites**. The agency manages many customers, prepares applications using reusable customer data and documents, obtains internal review and exact customer approval, and submits through controlled browser automation to a small allowlist of approved external sites.

The MVP must prove:

1. An agency can manage multiple customers without cross-customer or cross-tenant leakage.
2. Customer consent and human approval can be enforced server-side with auditable evidence.
3. AI can extract and map data from customer documents to existing external form fields without inventing missing facts.
4. A submission can be prepared, reviewed, approved, submitted, and evidenced safely.

## 2. In scope

### 2.1 Tenancy and staff

- Organization creation, staff invitation, and roles (Owner, Admin, Operator, Reviewer).
- Customer records and customer portal invitations.
- Assignment of Operators/Reviewers to customers.
- Strict organization isolation and audit trail.

### 2.2 Customer identity and Master Profile

- Permanent, agency-independent Customer ID.
- Customer profile with versioned fields and source/status metadata.
- Customer-owned portal identity and profile editing.
- Reuse of authorized customer information across agencies.

### 2.3 Customer Document Vault (supporting)

- Private document storage with immutable versions.
- SHA-256, MIME/size validation, and malware scan before availability.
- Short-lived signed downloads after authorization.
- Reuse only through explicit, purpose-specific authorization.
- The Vault supports application processing; it is not the main product.

### 2.4 External application processing

- Allowlisted external website selection (2–3 integrations initially; unresolved).
- Capture or reference the external site's existing fields.
- Map customer profile and document data to those fields.
- AI extraction and field mapping with source references and confidence.
- Missing-information detection and staff correction.
- Review, preview, internal approval, and exact customer approval.
- Isolated browser worker for approved submissions.
- Receipt, evidence, status tracking, and reconciliation.

### 2.5 AI assistance

- Document extraction and field mapping only after active consent for the relevant purpose.
- Schema-validated output.
- Source and confidence for every AI-derived value.
- No invention of missing personal facts.
- No browser credentials or arbitrary URL access.

### 2.6 Security and operations

- RLS on tenant-owned tables and API authorization.
- Consent and approval gates.
- Append-only audit.
- Idempotent jobs, retries, cancellation, and kill switch.
- CI/CD, tests, environment separation, secret handling.
- Operational runbooks and incident response.

## 3. Explicitly out of scope

| Item | Reason |
|---|---|
| AI form builder / drag-and-drop form designer | FormPilot processes existing third-party forms; it does not create them |
| Public form links, form-template marketplace | Not the product |
| Replacing external application websites | The product assists submissions to existing sites |
| Open-web automation | Unbounded risk and ToS exposure |
| Unlimited website integrations | Each integration needs a spec and test suite |
| Multiple AI providers | Adapter first, one provider for MVP |
| CAPTCHA/OTP/payment/identity-verification bypass | Prohibited; human handoff required |
| Subscription billing, enterprise analytics, marketing automation | Not required to prove the workflow |
| Native mobile apps | Responsive web first |

## 4. MVP modules and boundaries

### Module A — External Application Processing

**Goal:** Prepare an application for an existing external website from authorized customer data and documents, review it, obtain exact customer approval, and submit it through controlled automation.

**Included:** integration allowlist, field mapping, AI extraction/mapping, missing-data detection, review, snapshot, approvals, browser worker, receipt/evidence.

**Excluded:** creating the external form, public form authoring, open-web navigation, CAPTCHA solving, unattended submission, bulk submission.

### Module B — Customer Identity, Profile, and Portal

**Goal:** Give customers a secure, agency-independent identity and a reusable Master Profile, and let them review and approve submissions.

**Included:** registration/login/logout, session handling, profile editing, avatar, consent/approval history, document access.

**Excluded:** staff administration UI, internal notes exposure, unrestricted cross-agency access.

### Module C — Supporting Document Vault

**Goal:** Store customer documents safely and reuse them only through explicit authorization.

**Included:** private upload, immutable versions, validation/scanning, signed downloads, retention/deletion.

**Excluded:** treating the Vault as the primary product or as an AI form-building module.

## 5. MVP user journeys

1. **Agency onboarding:** signup → organization → invite staff → configure roles and integrations.
2. **Customer intake:** create customer → invite portal → collect documents → verify profile.
3. **Consent:** customer signs in → reviews purposes → grants document/AI/submission consent separately.
4. **Preparation:** operator selects external site → AI extracts/maps values → resolves missing data → submits for review.
5. **Internal review:** reviewer compares source and values → requests changes or records approval → immutable snapshot.
6. **Customer approval:** customer reviews exact snapshot → approves with expiry.
7. **Submission:** authorized staff trigger → server revalidates → worker submits to allowlisted site → receipt/evidence/audit.
8. **Exception:** revocation, expiry, site change, or uncertain outcome → fail closed, reconcile, audit.

## 6. MVP deliverables

| Deliverable | Definition of done |
|---|---|
| Working web app | Customer portal auth/profile and staff workspace routes |
| Trusted API | Authorization, consent/approval gates, job orchestration |
| Database | Schema, migrations, RLS, storage policies, seed data |
| Worker | Isolated browser runtime, allowlist, receipts, kill switch |
| AI adapter | One provider, schema-validated extraction/mapping |
| Tests | Unit, integration, RLS multi-tenant, storage, worker, E2E |
| Operations | CI/CD, environments, secrets, monitoring, backups, runbooks |

## 7. MVP acceptance criteria

- Two organizations cannot read or mutate each other's data through any endpoint or storage path.
- An Operator cannot read an unassigned customer.
- A customer cannot read another customer's data.
- AI cannot run without active `ai_extraction` / `ai_form_filling` consent.
- Submission cannot run without active `external_submission` consent, internal approval, customer approval, matching snapshot hash, and unexpired approval.
- Any data or integration change after approval invalidates the approval.
- A duplicate submission attempt is blocked or reconciled.
- Every consequential action appears in audit with the correct actor.
- Revocation cancels pending jobs and blocks execution.
- No service-role key appears in the browser bundle or client-visible configuration.
- All required security tests pass in a disposable environment.

## 8. Dependencies

- Phase 0 decisions: tenancy, roles, consent, retention, AI provider, hosting.
- Selected external sites and ToS review.
- Customer identity verification method.
- Legal review of controller/processor roles and consent basis.
- Provisioned disposable Supabase/Postgres environment.

## 9. MVP risks

| Risk | Mitigation |
|---|---|
| Scope creep into a form builder | Explicit non-goal; review against `product-scope-correction.md` |
| Consent/approval bypass under deadline pressure | Server-enforced gates; no UI-only checks; tests |
| Cross-tenant leakage | Composite FKs, RLS, assignment scope, two-tenant tests |
| AI hallucination | Source/confidence, review, no inference of missing facts |
| Site ToS violation | Legal review before integration approval; kill switch |
| Solo-operator cannot satisfy Reviewer separation | Resolve explicitly; do not silently weaken the rule |

## 10. Decision status

See `unresolved-decisions.md`. External sites, AI provider, hosting, retention, and customer verification remain unresolved. The authoritative product definition is `product-scope-correction.md`.
