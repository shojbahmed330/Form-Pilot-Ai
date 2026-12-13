# FormPilot AI — Human Approval Workflow

**Status:** Proposed; product scope corrected 2026-12-14
**Version:** 1.1
**Last updated:** 2026-12-14
**Related:** ADR-004, ADR-005, `role-permission-matrix.md`, `browser-automation-policy.md`, `product-scope-correction.md`
**Implementation state:** Not implemented. This is a workflow specification only.

> **Product correction:** approval applies to an external application snapshot for an existing third-party website. FormPilot does not operate a custom form builder or a custom-form submission path. An integration is required for every external application snapshot.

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
| 11 | Snapshot `integration_id` equals application `integration_id` and is present | API + DB trigger |
| 12 | Tenant, customer, application, snapshot, and integration match across approval request and approval | API + DB composite FKs/trigger |
| 13 | Each approval references its originating `approval_request_id` | DB unique FK |
| 14 | An application without an enabled external integration cannot be externally submitted | API + worker |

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

- Include: tenant, customer, application, external site integration, external field keys, values, file references (document version IDs), and submission metadata required by the external form.
- Exclude: internal notes, staff comments, audit metadata, AI prompts, confidence scores not needed for submission.
- Canonicalization: stable key order, normalized Unicode, normalized dates, explicit nulls, versioned algorithm (`canonicalization_version`).
- Hash: SHA-256 over the canonical bytes; store hex.
- Snapshot is immutable; any change creates a new snapshot.
- The customer-facing review must render the same canonical values, with human-readable labels.
- **External applications:** `integration_id` is mandatory and must equal the application's enabled integration. A snapshot with a different or missing integration is invalid.
- **No custom-form submission path:** FormPilot processes existing external website forms; it does not create or submit custom-built forms.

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
6. Verify the latest `approval_events` state is `active` and matches the status cache; reject revoked/expired approvals.
7. Verify snapshot `integration_id` equals application `integration_id` and is present; missing integration means submission is rejected.
8. Verify integration is enabled for the tenant and ToS-approved.
9. Verify no successful submission exists.
10. Create job with idempotency key and the same binding fields.

Immediately before action, the worker repeats checks 1–9 using its job token (tenant, customer, application, snapshot, integration, approval request IDs).

Replay prevention:

- Approval bound to snapshot hash + integration + tenant + customer + application + expiry.
- Unique active approval per `(snapshot_id, approval_type)`.
- Unique `approval_request_id` on approvals; request token single-use and consumed.
- Submission idempotency key unique per tenant.
- Any data **or integration** change creates a new snapshot and revokes approvals.
- Cross-site reuse impossible because integration is bound to snapshot, request, and approval.
- Approvals without a matching external integration cannot be used for submission.
- Revoked/expired approval events block submission even if an old status cache says active.

### 8.1 Approval evidence, current validity, and revocation history

Three distinct concepts must not be conflated:

| Layer | Storage | Rule |
|---|---|---|
| **Immutable approval evidence** | `approvals` evidence fields | Who approved, what snapshot/customer/application/integration, when, and expiry. Never overwritten or deleted. |
| **Current validity** | `approvals.status`, `approvals.revoked_at` | Transactionally maintained cache: `active`, `revoked`, `expired`. Used for fast authorization checks; must match the latest event. |
| **Revocation history** | `approval_events` | Append-only `created`, `revoked`, `expired` events with actor, reason, metadata, sequence number, timestamp. |

Rules:

1. Every approval creation appends a `created` event.
2. Revocation appends `revoked`; expiry appends `expired`.
3. Event ordering is `(sequence_no, created_at, id)`; `sequence_no` is monotonic per approval.
4. The event function locks the `approvals` row `FOR UPDATE`, allocates `last_event_sequence + 1`, inserts the event, and updates the validity cache in one transaction.
5. Duplicate `created`/`revoked`/`expired` events are rejected by unique constraints; `created` must exist before a terminal event.
6. Concurrent revoke/expire attempts serialize on the approval row; the first committed terminal event wins, and the second returns a deterministic conflict with no event.
7. Terminal states are mutually exclusive: revoked cannot later expire; expired cannot later be revoked.
8. Direct client inserts/updates/deletes on approval events are denied; only the audited event function writes.
9. **Revocation uses the same lock protocol as authorization:** lock all affected `applications` rows in ascending `id` order `FOR UPDATE`, then all affected approval rows in ascending approval `id` order `FOR UPDATE`, then affected job/submission-attempt rows in ascending `id` order. Append the event, update the status cache, cancel dependent jobs, and audit in the same transaction.
10. Deadlock or serialization failure aborts the whole transaction; retry with bounded backoff (proposed: 3 attempts with jitter) or fail closed. Never commit a partial event/cache/job state.
11. Running worker re-reads approval validity/events immediately before execution and aborts if revoked/expired.
12. Already-submitted applications cannot be unsubmitted; record the event and use the incident flow.
13. Revoked/expired approvals never authorize submission, even if a queued job still exists.
14. Evidence is retained per audit policy; revocation never deletes the original approval.
15. Actor identity is explicit: staff/customer use `actor_user_id`; worker uses `actor_worker_id` plus a tenant-scoped `job_id` derived from the authenticated job token, and `actor_worker_id` must match the token/lease owner; system events require a request/job correlation in redacted metadata. Client-supplied actor identity is never trusted.

### 8.2 Submission authorization boundary

The worker must not treat a status read as authorization. Authorization is a **serialized database transaction** before any external request.

**Transaction and locking strategy (proposed):**

1. Open a transaction with `SERIALIZABLE` isolation or explicit row locks.
2. Lock all affected `applications` rows in **ascending application `id` order** `FOR UPDATE`.
3. Lock all affected approval rows in **ascending approval `id` order** `FOR UPDATE` (never internal/customer order).
4. Lock affected `jobs` and existing `submission_attempts` rows in ascending `id` order, after applications/approvals. A new attempt is inserted after these locks, not before.
5. Re-read `approval_events`/status cache/expiry/consent/snapshot/integration inside the transaction.
6. Verify the job, attempt, snapshot hash, integration, internal approval, and customer approval all match.
7. Insert or transition `submission_attempts` to `authorized`, set `authorized_at`, and bind the exact evidence.
8. Append the submission authorization audit event.
9. Commit. Only after commit may the worker initiate the external request.

**Deadlock/serialization:** on deadlock or serialization failure, abort and retry with bounded backoff (proposed: 3 attempts with jitter), or fail closed. No `authorized` row, external request, or audit success may be left from an aborted transaction. A failed retry is audited and surfaced as `needs_review`/error; it does not authorize submission.

**Race outcomes:**

- If revocation commits before the authorization transaction acquires locks, the transaction sees revoked/expired state and fails closed; no `authorized` row.
- If authorization commits before revocation, the revocation cannot undo `authorized`; it must stop further actions, mark the attempt for reconciliation, and record the event.
- A normal read immediately before submission is not sufficient; the lock/transaction is the serialization point.
- Authorization and revocation share this order. Revocation locks all affected applications/approvals sorted by id, preventing opposite-order deadlocks.

**Durable authorization record:** the `submission_attempts` row in `authorized` status with `authorized_at`, both approval IDs, snapshot hash, integration, and job ID is the database record that authorizes the attempt. It does **not** make the external website action atomic with the database. The external request may still fail or have an unknown outcome after the commit.

**Crash boundary:** if a worker crashes after `authorized` but before `external_started_at` is committed, resumption is allowed only when no external request is known to have been issued. If there is any uncertainty, mark `needs_review` and reconcile before a new attempt.

### 8.3 External action, cancellation, and uncertain outcomes

The worker records `external_started_at` as **dispatch intent** immediately before issuing the external request. `external_request_issued_at` is a best-effort marker that the request was actually initiated; it is not proof of delivery. Confirmed submission requires `submitted` status plus `external_reference`, receipt, or equivalent site evidence.

From the dispatch intent onward, the database cannot guarantee cancellation or rollback.

| Condition | Required behavior | Job status | Submission status |
|---|---|---|---|
| Queued, not authorized | Cancel/block before any external action | `cancelled` | `cancelled` |
| Running, before external action | Abort safely; release lease; no external request | `cancelled` | `cancelled` |
| Revocation/consent revoked before authorization | Fail closed; no authorization record | `failed`/`cancelled` | `cancelled` |
| External action already started | Stop further actions where technically possible; do not claim cancellation | `running` until outcome | `external_started` |
| External outcome known success | Preserve receipt/evidence; no rollback claim | `succeeded` | `submitted` |
| External outcome known failure | Record failure; retry only after reconciliation and a new authorization | `failed` | `failed` |
| External outcome uncertain | Mark for manual review; no blind retry | `failed` (no retry) | `needs_review` |
| Revocation after external start | Stop further actions; record known/failed/uncertain; incident handling | `failed`/`running` | `needs_review` |

Rules:

- Never blindly retry an uncertain submission.
- Reconcile against the external site/receipts before any new attempt.
- A new attempt requires a new job/idempotency key and a fresh authorization transaction.
- Preserve evidence even when the outcome is failure or uncertainty.
- Already-submitted actions cannot be rolled back; do not claim otherwise.
- Do not claim exactly-once external submission unless the external service provides an idempotency/duplicate-protection guarantee. Otherwise treat the outcome as at-least-once/unknown.

### 8.4 Crash recovery matrix

| Crash point | What is known | Conservative recovery |
|---|---|---|
| `authorized` written; `external_started_at` not recorded | Authorization exists; no durable dispatch intent | Resume only if logs/evidence prove no request was issued; otherwise `needs_review` |
| `external_started_at` recorded; `external_request_issued_at` not recorded | Dispatch intent exists; request may or may not have been sent | Reconcile; if not provable, `needs_review`; no blind retry |
| Request issued; worker crashes before response | Request attempted; outcome unknown | `needs_review`; reconcile using external reference/account/site evidence |
| Site accepted; receipt not persisted | External action may have succeeded | `needs_review`; reconcile with site; preserve any evidence; no duplicate attempt |
| Outcome cannot be determined | Unknown external state | `needs_review`; explicit human review before any new attempt |

Dispatch intent (`external_started_at`), actual request (`external_request_issued_at`), and confirmed submission (`submitted` + receipt/reference) are distinct. Only confirmed submission is treated as success. Reconciliation is required before any retry; a new attempt requires explicit approval and a new authorization.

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
- `submission_attempts` must be `authorized` before `external_started`; revocation before `authorized` blocks the attempt.
- After `external_started`, a revoked approval cannot roll back the external action; stop further actions and reconcile.

## 10. Evidence

Record:

- internal approval: reviewer, timestamp, snapshot hash, snapshot id, approval_request_id, integration_id, notes hash
- customer approval: portal user, timestamp, snapshot hash, snapshot id, approval_request_id, integration_id, policy version, IP/UA hash, request token consumption
- approval lifecycle: approval_events rows for created/revoked/expired, sequence, actor, reason
- submission: job ID, worker ID, integration version, target URL, receipt/confirmation, screenshot hash, timestamps
- audit events for every transition
- redacted error details

Evidence retention is unresolved (U-23).

## 11. Failure and exception handling

| Failure | Behavior |
|---|---|
| Consent revoked | Abort; audit; quarantine output; notify staff/customer |
| Approval revoked while job queued | Cancel/block job; audit; require new approval |
| Approval revoked while worker running, before external action | Worker aborts safely; no external request; audit |
| Approval revoked after external action started | Stop further actions if possible; mark `needs_review`; reconcile; no rollback claim |
| Approval expired | Block; request new approval |
| Approval event/cache mismatch | Critical block; audit; investigate |
| Internal approval missing/expired | Block; return to review |
| Customer approval missing/expired | Block; request new approval |
| Snapshot hash mismatch | Critical block; audit; investigate |
| Snapshot/integration mismatch | Critical block; audit; require new snapshot and approvals |
| Application snapshot missing a matching external integration | Block; audit; no submission |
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
- `approval.event.created`
- `approval.event.revoked`
- `approval.event.expired`
- `approval.invalidated` (data or integration change)
- `submission.enqueued`
- `submission.authorization.recorded`
- `submission.external_started`
- `submission.started`
- `submission.succeeded`
- `submission.failed`
- `submission.cancelled`
- `submission.cancelled_before_start`
- `submission.outcome.uncertain`
- `submission.reconciled`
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
