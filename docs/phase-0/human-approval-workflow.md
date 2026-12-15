# FormPilot AI — Human Approval & Auto-Submit Authorization Workflow

**Status:** Updated for owner-approved AI Application Autopilot direction (2026-12-15). Supersedes the old mandatory Operator-field-entry + internal Reviewer + customer per-snapshot approval flow. Implementation state: snapshot/approval foundations exist; autopilot auto-submit policy/worker are not implemented.

**Related:** [`../architecture/ai-application-autopilot.md`](../architecture/ai-application-autopilot.md), [`browser-automation-policy.md`](browser-automation-policy.md), [`consent-and-privacy.md`](consent-and-privacy.md)

---

## 1. Purpose

Define how AI-driven application preparation and automatic submission are authorized, bound to exact data, auditable, and stoppable—without requiring manual Operator field entry.

## 2. Authorization modes

| Mode | Policy | Behavior |
|---|---|---|
| **Full Autopilot (owner target)** | Customer has active required consents/authorization (AI processing, vault access, external submission) or standing submission authorization for the agency/site | AI discovers requirements, collects missing docs via QR, fills, creates immutable snapshot, and submits automatically; Operator only instructs/monitors |
| **Approval-gated autopilot** | Per-site/risk policy or customer preference requires approval | AI prepares snapshot; configured reviewer/customer approves exact snapshot; submission proceeds automatically after approval |
| **Manual-assisted fallback** | Site prohibits automation or requires a prohibited control | Worker stops/hands off; operator/customer completes manually or via approved kiosk handoff; evidence recorded |

The system architecture supports both full autopilot and optional approval gates. High-risk sites (government/visa/financial/identity) can be configured to require an approval gate.

## 3. Required preconditions for automatic submission

| # | Condition | Enforced by |
|---|---|---|
| 1 | Active customer consent/authorization for AI processing, vault use, and external submission (purpose/policy-version current) | API + DB + worker |
| 2 | Customer identity/ownership matches application and vault documents | API + DB |
| 3 | Automation job/snapshot valid, not cancelled, consent not revoked | API + worker |
| 4 | Snapshot hash matches exact prepared data/documents/integration/program | API + DB + worker |
| 5 | Any configured approval gate active, unexpired, bound to same snapshot/integration/customer/application | API + worker |
| 6 | Integration enabled for tenant, ToS/risk approved, kill switch off | API + worker |
| 7 | No existing successful/uncertain duplicate attempt for snapshot/idempotency key | API + DB + worker |
| 8 | No unresolved blocker requiring human handoff (CAPTCHA/OTP/payment/identity) | Worker/orchestrator |
| 9 | Token/job authorization valid, unexpired, single-purpose | API + worker |

Failure = abort/audit/`needs_review`/cancel before dispatch.

## 4. End-to-end sequence

```mermaid
sequenceDiagram
    participant OP as Operator
    participant ORCH as AI Orchestrator
    participant SITE as External Site
    participant CU as Customer
    participant Q as Queue
    participant W as Browser Worker
    participant AUD as Audit

    OP->>ORCH: Natural-language application instruction
    ORCH->>SITE: Discover form/requirements (background)
    ORCH->>ORCH: Gap analysis against customer vault
    ORCH->>CU: Missing-doc QR/secure upload request
    CU->>ORCH: Upload documents → validation/scan/vault
    ORCH->>ORCH: AI extract/map/fill + validate
    ORCH->>ORCH: Immutable snapshot + consent/authorization check
    opt Approval gate configured
        ORCH->>CU: Approve exact snapshot (and/or internal reviewer)
    end
    ORCH->>Q: Enqueue idempotent submission job
    Q->>W: Job token (tenant/customer/app/snapshot/integration)
    W->>ORCH: Revalidate preconditions immediately before submit
    W->>SITE: Fill/upload/submit (or pause for human handoff)
    SITE-->>W: Receipt/confirmation or error/uncertain
    W->>AUD: Receipt/evidence/events
```

## 5. Snapshot and canonicalization

- Snapshot is exact payload submitted: tenant, customer, application, integration revision/program, external field keys, values, document version references, metadata.
- Exclude internal notes, prompts, hidden confidence fields not needed for submission.
- Canonicalization: stable key order, normalized Unicode/dates/phone formats, explicit nulls, versioned algorithm; SHA-256 hash stored.
- Any change to values/documents/integration/program creates a new snapshot and invalidates prior approval/authorization bindings where policy requires.
- Customer/optional approver sees the same canonical values with human-readable labels.

## 6. Consent and authorization

- Customer grants granular consent/authorization; staff cannot silently grant/edit it.
- Required purposes (policy/legal review may refine): document/vault storage and processing, AI extraction, AI field mapping/autofilling, external submission, credential/session handoff.
- Autopilot submission authorization binds customer, tenant/agency, integration/site, application/purpose, policy version, expiry/revocation semantics.
- Revocation immediately blocks new jobs; stop queued/running jobs before external dispatch; after dispatch record known/uncertain outcome and stop further actions.
- High-risk sites may require explicit exact-snapshot approval even in full autopilot.

## 7. Authorization transaction and replay prevention

- Before external dispatch the worker/orchestrator performs a serialized transaction (row locks or SERIALIZABLE) that revalidates job, snapshot/hash, consent/authorization, approval gate if any, integration/ToS/kill switch, no duplicate/uncertain attempt.
- Create/transition `submission_attempts` to `authorized` with IDs/hash/timestamp inside the transaction; commit before issuing external request.
- Passwords/OTP/secrets never part of approval records; only safe evidence/IDs.
- Unique active attempt per snapshot/idempotency key; unique approval/authorization references; replay across sites/customers/tenants impossible via composite bindings.
- Lock ordering consistent between authorization and revocation to avoid deadlocks; bounded retries or fail closed.

## 8. External action, cancellation, and uncertain outcomes

- Distinct states: `authorized` → `external_started_at` (dispatch intent) → `external_request_issued_at` (best effort) → `submitted` (confirmed receipt/reference) or `failed`/`needs_review`.
- Cancellation/revocation before dispatch prevents external request. After dispatch, cannot undo external action; stop further actions and reconcile.
- Timeout/unknown response = `needs_review`; never blind retry; reconcile against site/receipt/evidence.
- Duplicate risk = block/kill switch/incident; prefer manual review over duplicate submission.

## 9. State model

```text
instruction_received → planning → site_discovery → requirements_discovered → gap_analysis
  → awaiting_documents → documents_ready → filling
  → awaiting_human_handoff (login/OTP/CAPTCHA/payment/identity)
  → awaiting_approval (optional policy gate)
  → ready_for_submission → submitting
      → submitted | failed | needs_review | cancelled
```

Existing application/snapshot/approval tables remain foundations; new automation/submission/handoff tables are proposed in the architecture docs.

## 10. Evidence and audit

Record each stage, snapshot hash, consent/authorization IDs, policy version, handoff completion (never OTP/password), submission attempt, receipt/reference, redacted screenshots/evidence, errors, actor/worker, timestamps. Evidence retention per U-23; append-only audit per U-29.

## 11. Failure matrix

| Failure | Behavior |
|---|---|
| Consent revoked before dispatch | Cancel/block; audit; notify |
| Consent revoked after dispatch | Stop further actions; record known/uncertain; reconcile |
| Missing document | Pause/awaiting_documents; QR request; resume when ready |
| CAPTCHA/OTP/login blocker | Pause/human handoff; no bypass |
| Snapshot/hash mismatch | Critical block; audit; require new snapshot |
| Duplicate/uncertain prior attempt | Block; `needs_review`; reconcile before retry |
| Integration disabled/ToS changed | Block; manual fallback |
| Worker crash after dispatch intent | Reconcile; if uncertain `needs_review`; no blind retry |

## 12. Separation of duties and optional review

- Customer consent/authorization cannot be granted by staff.
- When approval-gated mode is configured, approver is assigned/authorized role or customer as policy defines; preparer/approver separation can be enforced for high-risk or owner-chosen tenants.
- Full autopilot does not require per-field staff review; operator monitors and handles exceptions.
- Owner/Admin retains kill switch/audit/configuration control.

## 13. Open decisions

OD-01 auto-submit authority; OD-02 site scope/discovery; OD-03 credentials/session; OD-04 handoff UX; OD-05 QR upload policy; OD-06 AI provider/consent; OD-07 ToS/evidence retention; OD-08 high-risk approval policy. Tracked in [`unresolved-decisions.md`](unresolved-decisions.md).
