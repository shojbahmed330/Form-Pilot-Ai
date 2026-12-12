# FormPilot AI — Architecture Decisions

**Status:** Proposed baseline, with explicitly approved items marked
**Version:** 1.0
**Last updated:** 2026-12-13
**Source:** `answer.md` v0.2 plus Phase 0 consistency review
**Implementation state:** None. These are decisions and proposals, not code.

---

## 1. Decision status legend

| Status | Meaning |
|---|---|
| **Approved** | Explicitly approved by the user |
| **Proposed** | Recommended by the architect; awaiting approval |
| **Unresolved** | Missing information or decision; must not be assumed |
| **Deferred** | Intentionally outside MVP |

## 2. Approved decisions

| ID | Decision |
|---|---|
| A-01 | B2B2C agency/operator model is the product direction |
| A-02 | Organization is the business tenant |
| A-03 | Staff roles: Owner, Admin, Operator, Reviewer; Customer is a separate portal principal |
| A-04 | Strict cross-organization isolation |
| A-05 | Each customer has separate profile, document, application, and audit records |
| A-06 | Customer consent is required before relevant AI processing and external automation |
| A-07 | External submission requires internal review and customer approval |
| A-08 | Complete audit trail of staff actions |
| A-09 | MVP is designed around business-to-many-customers, not individual self-service |
| A-10 | Assignment-based customer access for Operators and Reviewers |
| A-11 | Separate staff and customer authorization |
| A-12 | Immutable document versions |
| A-13 | Application snapshots, approval records, durable jobs, append-only audit events |
| A-14 | RLS on every tenant-owned table |
| A-15 | Private document storage |
| A-16 | No service-role secrets in frontend code |
| A-17 | Server-enforced consent and approval |
| A-18 | Isolated browser workers |
| A-19 | SSRF protection |
| A-20 | Idempotent submission processing |
| A-21 | Node.js 26 LTS (baseline 26.13.0, policy 26.x), pnpm 12.27.0, pnpm workspace monorepo, exact version pinning in project and CI |
| A-22 | U-03B approved: Fastify 5.12.9 API framework on Node.js 26.13.0 / pnpm 12.27.0 |

## 3. Architecture decision records

### ADR-001 — Organization as tenant

**Status:** Approved (A-02)
**Context:** The business manages many customers; isolation must be simple and testable.
**Decision:** `organizations.id` is the tenant key; every tenant-owned row carries `tenant_id`.
**Consequences:** One isolation model; personal use is a one-person organization; all queries, storage paths, jobs, and audit rows are tenant-scoped.

### ADR-002 — Customer as record plus portal principal

**Status:** Approved (A-03, A-11); portal consent requirement still Proposed (P-02)
**Context:** The customer is the data subject but is not staff.
**Decision:** A `customers` row is tenant-owned. A `customer_portal_users` row links an `auth.users` identity to exactly one customer per organization in MVP. Customer is not an `organization_members` role.
**Consequences:** Separate guards and RLS branches; consent and approval can be attributed to the customer; customer permissions never mix with staff permissions.
**If rejected:** Staff-only consent/approval would weaken evidence and is not recommended.

### ADR-003 — Assignment-scoped staff access

**Status:** Approved (A-10)
**Context:** Agencies employ multiple Operators/Reviewers; not all staff should see all customers.
**Decision:** Owner/Admin see all tenant customers. Operators/Reviewers see customers explicitly assigned via `customer_assignments`. API and RLS enforce the scope.
**Consequences:** Assignment management UI and audit; unassigned access returns 404 to reduce enumeration.

### ADR-004 — Dual approval gate

**Status:** Approved (A-07), implementation details Proposed
**Context:** Internal quality control and customer control are different obligations.
**Decision:** External submission requires (1) internal Reviewer approval, (2) customer approval, (3) active external-submission consent, (4) matching immutable snapshot hash, (5) unexpired approvals, and (6) server-side revalidation.
**Consequences:** Approval request/expiry/revocation tables; worker must verify before acting; no single actor can submit alone.

### ADR-005 — Immutable snapshot and hash binding

**Status:** Proposed (P-05)
**Context:** Approval of mutable data is meaningless; replay is a risk.
**Decision:** A canonical payload is serialized deterministically, hashed with SHA-256, and stored immutably. Snapshots include `customer_id` and `integration_id` (null for custom forms). Approvals reference the originating `approval_request_id` and bind application, tenant, customer, snapshot, integration, approval type, approver, and expiry.
**Consequences:** Any value or integration change creates a new snapshot and revokes prior approvals; submission checks the hash and integration again.

### ADR-006 — Private storage with signed URLs

**Status:** Approved (A-15), TTL Proposed
**Context:** Identity documents are highly sensitive.
**Decision:** Private buckets; server-generated paths; per-operation authorization; short-lived signed URLs.
**Consequences:** No public links; URL leakage window minimized; download audit events.

### ADR-007 — Provider-neutral AI adapter

**Status:** Proposed (P-12); provider Unresolved (U-02)
**Context:** Provider terms, quality, and regions may change.
**Decision:** A server-side adapter isolates provider-specific code; outputs are schema-validated; source/confidence are mandatory.
**Consequences:** One provider for MVP; no provider selected yet; adapter contract and evaluation required.

### ADR-008 — AI and browser automation separated

**Status:** Approved (A-18)
**Context:** AI must not control credentials or privileged browser tools.
**Decision:** AI runs in a trusted service/worker with no browser access. Browser automation runs in a separate worker with a scoped job token and allowlisted integrations.
**Consequences:** Two runtimes; no shared credentials; job boundaries enforce least privilege.

### ADR-009 — Durable queue with idempotency

**Status:** Approved outcome (A-20); queue vendor Unresolved (U-03C)
**Context:** Long-running AI and submission jobs need retries, cancellation, and duplicate prevention.
**Decision:** Durable job records with idempotency keys, attempts, leases, cancellation, and dead-letter state. Queue payloads reference rows, not raw PII.
**Consequences:** Job table and worker protocol; vendor selection deferred.

### ADR-010 — API authorization plus RLS

**Status:** Approved (A-14, A-17)
**Context:** UI checks are insufficient; RLS alone cannot express all business rules.
**Decision:** The trusted API is the primary authorization layer. RLS is defense-in-depth for tenant/row scope. Both are tested.
**Consequences:** Duplicate policy logic must be kept consistent; contract tests compare API and RLS behavior.

### ADR-011 — Append-only audit

**Status:** Approved (A-08)
**Context:** Staff actions must be attributable and tamper-evident.
**Decision:** `audit_events` is insert-only for application roles; no update/delete grants; actor, tenant, action, target, outcome, request ID, and redacted metadata are recorded.
**Consequences:** Audit read policies; retention policy unresolved; optional hash chain for tamper evidence.

### ADR-012 — Customer-granted, purpose-specific consent

**Status:** Approved principle (A-06); legal basis Unresolved (U-08, U-33)
**Context:** Consent is not automatically the correct legal basis for every processing activity.
**Decision:** Separate service delivery (contract evidence), document storage authorization, AI extraction, AI form filling, and external submission. Consent records are used only for consent-based purposes; service delivery is recorded in `service_agreements`, not `consents`. Consent is versioned, revocable, and auditable.
**Consequences:** Consent gates at job creation and execution; assisted capture exception requires evidence; legal review remains; storage legal basis remains unresolved.

### ADR-013 — No external-site password storage in MVP

**Status:** Proposed (P-07)
**Context:** Storing customer site passwords creates severe credential risk.
**Decision:** MVP uses user-assisted login/session handoff; no password vault. If later required, a separate encrypted credential design and threat model are mandatory.
**Consequences:** Some sites may cannot be automated unattended; human handoff is acceptable.

### ADR-014 — Monorepo with separate runtimes

**Status:** pnpm workspace monorepo approved (A-21); separate `web`/`api`/`worker` layout remains Proposed (P-11)
**Context:** Browser, API, and worker need different trust and deployment boundaries.
**Decision:** A pnpm workspace monorepo with shared packages and `supabase/`; the exact `apps/web`, `apps/api`, `apps/worker` split remains proposed.
**Consequences:** Shared types/schemas; exact Node/pnpm pinning; independent deployment remains to be approved.

### ADR-015 — Hosting and vendor selection

**Status:** Unresolved (U-03C queue, U-03D worker runtime/hosting, U-03E production hosting; U-34 token contract); API framework approved (U-03B / A-22)
**Context:** Supabase Edge Functions cannot host Playwright; queue and worker hosting must be chosen.
**Decision:** Not selected. `hosting-and-environment-decision.md` records options and criteria.
**Consequences:** Phase 1 Gate 1 can scaffold after separate authorization; production topology remains blocked.

> **Status update (2026-12-13):** Gate 1 is complete at `8b48b81`. The “can scaffold after separate authorization” consequence above is historical as of 2026-12-12; production topology remains blocked.

### ADR-017 — Approved Node.js and pnpm baseline

**Status:** Approved (A-21)
**Context:** The toolchain must be reproducible across local, CI, and future hosting.
**Decision:** Node.js 26 LTS, baseline `26.13.0`, runtime policy `26.x`; pnpm `12.27.0`; pnpm workspace monorepo; exact version pinning in project and CI. Gate 1 still requires separate explicit human authorization.
**Consequences:** No package/workspace/CI files are created by this decision record; Gate 1 implementation remains unstarted.

> **Status update (2026-12-13):** Gate 1 is complete at `8b48b81`. The “still requires authorization” and “unstarted” statements above are historical as of 2026-12-12; the Node.js/pnpm decision remains approved.

### ADR-016 — Service agreement is not consent

**Status:** Proposed (P-19)
**Context:** Treating every service activity as consent is legally and conceptually wrong.
**Decision:** Service delivery acceptance is recorded in `service_agreements` with its own version and evidence. It authorizes the service relationship only; it does not authorize AI extraction, AI form filling, or external submission. Document storage legal basis is unresolved (contract vs consent).
**Consequences:** Separate table, API endpoints, RLS, and UI; consent gates remain purpose-specific; legal review must approve the agreement template and basis.

### ADR-018 — Approved API framework: Fastify 5.12.9

**Status:** Approved (U-03B / A-22), 2026-12-13
**Context:** Gate 2 requires a trusted API framework. The Phase 1 plan proposed Fastify but did not approve it; Gate 2 could not start until U-03B was decided.
**Decision:** Use Fastify `5.12.9` on Node.js `26.13.0` with pnpm `12.27.0`.
**Rationale:** Fastify v5.12.9 CI tests Node 20, 22, 24, and 26; first-class TypeScript support; schema-first validation and serialization; plugin encapsulation for staff/portal/internal authorization boundaries; Pino-based structured logging; `app.inject()` testing; low operational complexity.
**Consequences:** Gate 2 may scaffold the API only after separate explicit Gate 2 authorization. The approval covers the framework version only. Plugins, additional packages, OpenAPI generation, rate-limit values/storage, authentication implementation, database integration, Supabase cloud resources, and product endpoints remain proposals or unresolved implementation details until separately reviewed.
**Caveats:** Fastify's public LTS table still lists Node 20/22 for v5, but Fastify v5.12.9 CI includes Node 26; add a Node `26.13.0` smoke test. No Fastify dependency is installed and no API code exists.

## 4. Corrections to v0.2

| ID | Correction | Reason |
|---|---|---|
| C-01 | Only an assigned Reviewer may record internal approval; Owner/Admin cannot approve by virtue of role | Removes contradictory “✓ C” approval rights in v0.2 |
| C-02 | Solo-operator self-review is not approved; default requires a distinct Reviewer | v0.2 proposed an exception without approval; moved to U-16 |
| C-03 | Added `invitations`, `customer_profile_fields`, `approval_requests`, `application_status_history`, `legal_holds` | Closes missing relationships for invites, profiles, approval replay, status tracking, retention |
| C-04 | Customer profile edits use server RPCs, not direct table updates | RLS is row-level, not column-level; prevents customers editing sensitive fields |
| C-05 | Service agreement/privacy notice are not treated as consent for AI/submission | Legal basis is unresolved; avoid implied consent |
| C-06 | Customer portal organization visibility uses a restricted view/RPC | Avoid exposing organization rows broadly |
| C-07 | Document deletion is soft/retention-based; Operators cannot delete | Preserves audit and legal-hold integrity |
| C-08 | Submission approval is single-use and expiry-bound | Prevents replay |
| C-09 | Operator/Reviewer access is assignment-scoped in API and RLS | Least privilege for agencies |
| C-10 | Internal review does not imply customer approval | Distinct legal/control roles |
| C-11 | Snapshots now carry `customer_id` and nullable `integration_id`; approvals reference `approval_request_id` | Closes approval/snapshot/integration binding gap |
| C-12 | Service delivery is recorded in `service_agreements`, not consent | Separates contract basis from consent |
| C-13 | Document processing and retention states are separate enums | Removes undefined lifecycle states |
| C-14 | Application `needs_review` added; job retry returns to `queued` | Aligns state machines with enums |
| C-15 | U-03 split into U-03A-E | Makes Phase 1 decisions actionable |
| C-16 | U-03A approved: Node 26 LTS (26.13.0 policy 26.x), pnpm 12.27.0, pnpm workspace, exact pinning | Records approved toolchain; Gate 1 still unauthorized |
| C-17 | U-03B approved: Fastify 5.12.9 API framework; Gate 2 still requires separate authorization | Records approved framework; plugin/product/database details remain unresolved |

> **Status update (2026-12-13):** C-16 records the U-03A approval as of 2026-12-12. Gate 1 is now complete at `8b48b81`; the “still unauthorized” wording is historical.

## 5. Deferred decisions

Billing, QR workflows, open-web automation, multiple AI providers, marketplace, enterprise analytics, native mobile apps, white-label branding.

## 6. Consequences and open dependencies

- Customer identity verification (U-04) affects consent/approval assurance.
- AI provider (U-02) affects data residency and cost.
- External sites (U-01) affect form mapping and worker design.
- Retention (U-07) affects storage, audit, and deletion.
- Solo-operator policy (U-16) affects small-business usability.
