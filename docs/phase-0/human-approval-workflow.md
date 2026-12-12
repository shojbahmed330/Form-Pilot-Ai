# FormPilot AI — Human Approval Workflow

**Status:** Proposed
**Version:** 1.0
**Last updated:** 2026-12-12
**Related:** ADR-004, ADR-005, `role-permission-matrix.md`, `browser-automation-policy.md`
**Implementation state:** Not implemented.

---

## 1. Purpose

Define the exact conditions under which FormPilot may submit an application to an external website. The workflow must prevent:

- submission without customer consent,
- submission without internal review,
- submission without customer approval,
- approval of stale or altered data,
- approval replay across snapshots, sites, or tenants,
- duplicate submissions,
- AI or staff acting as the customer.

## 2. Required preconditions

External submission is allowed only when **all** are true:

| # | Condition | Enforced by |
|---|---|---|
| 1 | Active `external_submission` consent for the customer, current policy version | API + worker |
| 2 | Active internal Reviewer approval | API + worker |
| 3 | Active customer approval | API + worker |
| 4 | Approvals bound to the current immutable snapshot SHA-256 | API + worker |
| 5 | Approvals unexpired | API + worker |
| 6 | Server-side revalidation immediately before enqueue and execution | API + worker |
| 7 | Integration enabled for tenant and ToS approved | API + worker |
| 8 | No successful submission already recorded for this snapshot | API + worker |
| 9 | Customer approval bound to the same integration | API + worker |
| 10 | Approval request token single-use and consumed | API |
| 11 | Snapshot `integration_id` equals application `integration_id` (both null only for custom forms) | API + DB trigger |
| 12 | Tenant, customer, application, snapshot, and integration match across approval request and approval | API + DB composite FKs/trigger |
| 13 | Each approval references its originating `approval_request_id` | DB unique FK |
| 14 | Custom-form snapshots have no integration and cannot be externally submitted | API + worker |

## 3. End-to-end sequence

```mermaid
sequenceDiagram
    participant OP as Operator
    participant RV as Reviewer
    participant CU as Customer
    participant API as Trusted API
    participant DB as PostgreSQL
    participant Q as Queue
    participant W as Worker
    participant SITE as External Site
    participant AUD as Audit

    OP->>API: Prepare application + values
    API->>DB: Validate tenant, assignment, consent
    OP->>API: Submit for internal review
    API->>DB: status=awaiting_internal_review
    API->>AUD: event
    RV->>API: Review values + sources
    alt changes required
        RV->>API: Request changes
        API->>DB: status=changes_requested
    else approve
        RV->>API: Record internal approval
        API->>DB: Snapshot + hash + approval
        API->>DB: status=awaiting_customer_approval
        API->>CU: Approval request (portal, expiring)
    end
    CU->>API: Review exact snapshot
    CU->>API: Approve (consent required)
    API->>DB: Customer approval bound to hash
    API->>DB: status=approved
    OP->>API: Trigger submission
    API->>DB: Revalidate consent, approvals, hash, expiry
    API->>Q: Enqueue idempotent job
    Q->>W: Job token (tenant/app/snapshot/integration)
    W->>DB: Revalidate immediately before action
    W->>SITE: Fill allowlisted form
    SITE-->>W: Confirmation / error
    W->>DB: Receipt + evidence + status
    W->>AUD: events
```

## 4. Snapshot creation and canonicalization

A snapshot is the exact payload the customer approves and the worker submits.

- Include: tenant, customer, application, form version, target `integration_id` (null for custom forms), field keys, values, file references (document version IDs), submission metadata required by the form.
- Exclude: internal notes, staff comments, audit metadata, AI prompts, confidence scores not needed for submission.
- Canonicalization: stable key order, normalized Unicode, normalized dates, explicit nulls, versioned algorithm (`canonicalization_version`).
- Hash: SHA-256 over the canonical bytes; store hex.
- Snapshot is immutable; any change creates a new snapshot.
- The customer-facing review must render the same canonical values, with human-readable labels.
- **Custom forms:** `integration_id` is null; snapshot approval is for the internal/export workflow, not external submission. External submission endpoints reject it.
- **External forms:** `integration_id` is mandatory and must equal the application's enabled integration. A snapshot with a different or missing integration is invalid.

## 5. Internal review

- Assigned Reviewer only; not the preparer or last editor.
- Reviewer sees source document/locator next to each AI-derived value.
- Reviewer may annotate and request changes; cannot silently rewrite values.
- Reviewer records `internal_review` approval against the snapshot, consuming the originating `approval_request_id`.
- If values or integration change, the snapshot is superseded and internal approval is revoked.
- Owner/Admin cannot approve by role (correction to v0.2).

## 6. Customer approval

- Customer must be authenticated in the portal.
- Portal shows the exact snapshot: every field, document reference, target site, and consequences.
- Customer must have active `external_submission` consent.
- Customer approval is a distinct act; it does not reuse a general consent click.
- Approval binds: tenant, customer, application, snapshot hash, snapshot `customer_id`, snapshot `integration_id`, approval type, approver, expiry, and the originating `approval_request_id`.
- Approval request token is single-use, expiring, and bound to the snapshot, customer, application, and integration.
- An approval request can be consumed at most once; consuming it creates exactly one `approvals` row.
- Customer can decline; application returns to `changes_requested` or `cancelled`.

## 7. Approval expiry

- Approval expiry duration is unresolved (U-17); proposed 24–72 hours.
- Expired approvals are treated as absent.
- Expiry is checked at enqueue and immediately before submission.
- A new approval request is required after expiry.
- A job that outlives approval expiry aborts and marks `needs_review`.

## 8. Revalidation and replay prevention

Before enqueue:

1. Load application, customer, snapshot, integration, approval requests, and approvals.
2. Verify tenant and principal.
3. Verify active consent and policy version.
4. Verify both approvals are active, unexpired, and bound to the current snapshot hash, customer, application, and integration.
5. Verify each approval references a consumed, single-use `approval_request_id` for the same snapshot/type/integration.
6. Verify snapshot `integration_id` equals application `integration_id`; both null means custom form and submission is rejected.
7. Verify integration is enabled for the tenant and ToS-approved.
8. Verify no successful submission exists.
9. Create job with idempotency key and the same binding fields.

Immediately before action, the worker repeats checks 1–8 using its job token (tenant, customer, application, snapshot, integration, approval request IDs).

Replay prevention:

- Approval bound to snapshot hash + integration + tenant + customer + application + expiry.
- Unique active approval per `(snapshot_id, approval_type)`.
- Unique `approval_request_id` on approvals; request token single-use and consumed.
- Submission idempotency key unique per tenant.
- Any data **or integration** change creates a new snapshot and revokes approvals.
- Cross-site reuse impossible because integration is bound to snapshot, request, and approval.
- Custom-form approvals cannot be used for external submission.

## 9. State machine

```text
draft
  → in_preparation
  → awaiting_internal_review
      → changes_requested → in_preparation
      → awaiting_customer_approval
          → changes_requested → in_preparation
          → approved
              → submission_queued → submitting → submitted
                                                → failed → needs_review
              → cancelled
```

Rules:

- `approved` requires both approvals + current snapshot + active consent + matching integration.
- `changes_requested` revokes active approvals.
- Any application value change or integration change invalidates snapshots and approvals and returns to `in_preparation`.
- `submitted` requires a receipt/confirmation.
- `failed` does not auto-retry submission without reconciliation.
- `needs_review` is a manual-inspection state for timeouts, duplicate risk, or integration mismatch; it is not a retry state.
- `cancelled` can occur before external action; after submission, use incident flow.

## 10. Evidence

Record:

- internal approval: reviewer, timestamp, snapshot hash, snapshot id, approval_request_id, integration_id, notes hash
- customer approval: portal user, timestamp, snapshot hash, snapshot id, approval_request_id, integration_id, policy version, IP/UA hash, request token consumption
- submission: job ID, worker ID, integration version, target URL, receipt/confirmation, screenshot hash, timestamps
- audit events for every transition
- redacted error details

Evidence retention is unresolved (U-23).

## 11. Failure and exception handling

| Failure | Behavior |
|---|---|
| Consent revoked | Abort; audit; quarantine output; notify staff/customer |
| Internal approval missing/expired | Block; return to review |
| Customer approval missing/expired | Block; request new approval |
| Snapshot hash mismatch | Critical block; audit; investigate |
| Snapshot/integration mismatch | Critical block; audit; require new snapshot and approvals |
| Custom-form snapshot targeted for external submission | Block; audit; no submission |
| Approval request already consumed/expired | Block; require new request |
| Integration disabled/ToS changed | Block; notify; manual fallback |
| Site requires OTP/CAPTCHA | Pause; human handoff; no bypass |
| Timeout after submit click | Do not retry blindly; reconcile; `needs_review` |
| Duplicate detected | Abort; audit; incident review |
| Worker crash | Lease expiry; retry only after state check |

## 12. Audit events

Minimum events:

- `application.submitted_for_review`
- `application.changes_requested`
- `approval.internal.recorded`
- `approval.customer.requested`
- `approval.request.consumed`
- `approval.customer.recorded`
- `approval.expired`
- `approval.revoked`
- `approval.invalidated` (data or integration change)
- `submission.enqueued`
- `submission.started`
- `submission.succeeded`
- `submission.failed`
- `submission.cancelled`
- `submission.duplicate_detected`
- `consent.revoked` (when it affects submission)

Each event includes actor, tenant, customer, application, snapshot hash, request ID, and outcome.

## 13. Separation of duties

- Preparer ≠ internal Reviewer.
- Reviewer ≠ customer.
- Submitter is Owner/Admin/assigned Operator, not Reviewer.
- Customer consent/approval cannot be granted by staff.
- Solo-operator exception unresolved (U-16); default requires distinct Reviewer.

## 14. Unresolved

- U-16 solo-operator policy.
- U-17 approval expiry.
- U-23 evidence retention.
- Whether customer approval requires re-authentication/step-up.
- Multi-approver requirement for high-risk sites.
- Customer identity assurance level (U-04).
- Notification channel for approval requests (U-13).

## 15. No implementation claim

No snapshot function, approval table, portal, job, or worker exists. This is a workflow specification only.
