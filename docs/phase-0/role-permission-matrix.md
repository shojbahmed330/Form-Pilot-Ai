# FormPilot AI — Role & Permission Matrix

**Status:** Updated for owner-approved AI Application Autopilot direction (A-28, 2026-12-15). Supersedes the old mandatory manual internal-review/customer-approval-per-snapshot matrix. Implementation state: existing portal/staff foundations are partial; autopilot roles/workflows are not implemented.

**Related:** [`../architecture/ai-application-autopilot.md`](../architecture/ai-application-autopilot.md), [`human-approval-workflow.md`](human-approval-workflow.md), [`product-scope-correction.md`](product-scope-correction.md)

---

## 1. Principles

- AI executes end-to-end workflow (site discovery, requirements/gap analysis, QR document requests, extraction/mapping/autofill, submission) after Operator instruction and required customer consent/authorization.
- Tenant isolation and least privilege are enforced by server/RLS; UI visibility never authorizes.
- Customer consent/authorization cannot be granted or edited silently by staff.
- No role may bypass CAPTCHA/OTP/MFA/payment/identity/rate-limit/access controls; jobs pause for human handoff/manual-assisted fallback.
- Customer Document Vault is customer-owned; staff access is scoped by tenant/assignment/grant/purpose.
- Optional approval gates may be configured per site/risk; when configured, only authorized actor(s) record approval.

## 2. Roles

| Role | Allowed | Restrictions |
|---|---|---|
| **Owner** | Organization ownership, staff/admin management, integrations/enablement, security/retention settings, audit/evidence, kill switches | Cannot grant customer consent/authorization; no cross-tenant access; cannot bypass safety controls |
| **Admin** | Manage staff/customers/settings/integrations/operations/audit; enable tenant integrations per policy | Cannot remove/demote Owner; cannot forge customer consent/authorization; cannot bypass safety controls |
| **Operator** | Create customers/documents/applications as permitted; send natural-language autopilot instructions; monitor jobs; handle assigned exceptions/handoffs; trigger/retry authorized jobs | Assigned customers only; cannot forge customer consent/authorization; cannot bypass controls; no blanket vault access |
| **Reviewer** | Optional policy-gate reviewer: inspect AI snapshot/sources/confidence and approve/request changes when approval gate is enabled; handle assigned review tasks | Assigned customers only; cannot silently alter snapshot; cannot forge customer consent/authorization; cannot bypass controls; not required for every autopilot job |
| **Customer** | Own profile/vault/documents, consent/authorization grant/revoke, QR/upload requests, application status/history, optional approval when configured, account deletion request | Own data only; cannot access staff/internal notes or another customer/tenant |
| **AI Orchestrator/AI Agent** | Discover site requirements, compute gaps, request documents, extract/map/fill values, create snapshot, orchestrate submission under policy | Acts only on behalf of tenant/customer/job scope; never grants consent/authorization; never invents facts; never accepts terms on customer's behalf; never bypasses controls |
| **Browser Worker** | Fill/upload/submit approved snapshot within integration spec; capture evidence | Short-lived job-scoped token only; no broad secrets; no cross-job/cross-tenant/cross-customer reuse; stop for human handoff; kill switch |
| **System/Service (server-side only)** | Deletion/scanner/orchestration/audit operations with scoped credentials | Never exposed to browser/client; audited; no bypass |

## 3. Key permissions (target architecture)

| Action | Owner | Admin | Operator | Reviewer | Customer | AI/Worker |
|---|---|---|---|---|---|---|
| Manage organization staff/settings | Yes | Yes (Owner guards) | No | No | Own settings only | No |
| Create/apply customer profile/documents | Scoped | Scoped | Assigned, per consent | Assigned read/review | Own only | Read/write by job scope only |
| Send autopilot instruction | Yes | Yes | Assigned customers | No (unless policy allows) | No | Receives plan only |
| Discover site/requirements | Trigger/read | Trigger/read | Trigger/read | Read when reviewing | See own app status | Executes discovery |
| Generate QR/document request | Yes | Yes | Assigned | Read | Upload own requested docs | Creates/updates job request |
| Use AI extraction/mapping/autofill | Configure/read | Configure/read | Assigned | Review source/confidence | Grant/revoke consent | Executes under consent |
| Configure optional approval gate | Yes | Yes | No | No | Preference where supported | Enforces policy |
| Record snapshot approval (if gate configured) | Per policy | Per policy | No (unless explicitly authorized) | Assigned Reviewer if internal gate | Own customer if customer gate | Cannot forge approval |
| Configure/enable site integration | Yes | Yes (per policy) | Read | Read | No | No |
| Trigger/kill/retry submission jobs | Yes | Yes | Authorized jobs (policy) | No unless gate/role allows | Request cancel own job where supported | Worker executes authorized job |
| Access audit/evidence | Yes | Yes | Own/assigned scoped | Assigned review history | Own activity/consent/status | Write events only, no secrets/PII logs |

## 4. Optional approval gates

- **Full Autopilot:** Operator instruction + active customer consent/authorization → AI prepares and submits automatically.
- **Approval-gated autopilot:** per-site/risk/customer policy requires exact snapshot approval by assigned Reviewer and/or customer before submission; after approval, worker submits automatically.
- **High-risk sites:** policy may require extra/double approval or manual-assisted fallback (OD-08/U-30).
- Any data/document/integration/program change invalidates the snapshot and required approval/authorization.

## 5. Authorization enforcement

- Server/RLS/DB-layer enforcement, not UI-only.
- Deny-by-default for missing/invalid tenant, assignment, grant, consent, snapshot, or expired tokens.
- Separation of duties when approval gate configured: preparer/approver distinct where policy requires; customer consent/authorization never staff-forged.
- Internal notes/staff-only fields hidden from customer; secrets/OTP/raw credentials never readable by roles/browser/logs.
- Audit events record actor/AI/worker, tenant, customer, action, target, outcome.

## 6. Handoff and support

- Operator/customer can complete human handoff for CAPTCHA/OTP/MFA/login/account creation/payment/identity/terms; handoff is audited without storing codes/passwords.
- Customer can revoke consent/authorization; new jobs block; queued/running before dispatch stop; after dispatch record outcome/reconcile.
- Customer account deletion follows approved U-07 (immediate block, max 7 days active data/object deletion, provider backup caveats).
