# Manual-Assisted Mode (No Site Automation)

**Status:** Implemented locally and verified against hosted `rpxyaemdmcxwszulzhuw` on 2026-12-28. Used when a destination site is not approved for automation (no ToS permission, login/payment/CAPTCHA/human-handoff only, or technical blocker such as HTTP/expired TLS). No browser worker or automated site access is involved.

## Operator flow

On `/app/applications`, non-reviewer staff see a **Manual-assisted mode** panel for each application:

- **Copy-ready values:** latest immutable snapshot fields (`application_snapshots.fields`, supporting camelCase and snake_case field entries), falling back to prepared `application_fields`; each value appears in a read-only input with a **Copy** action.
- **Vault documents:** active documents for the application's customer (metadata filtered by staff RLS `customer_documents` read policy). **Get document link** calls `POST /v1/documents/:documentId/signed-url` with the staff session and shows an **Open document** link (5-minute signed URL; staff document-access authorization still applies).
- **Checklist:** customer approval status, prepared field count, active document count, deadline from the linked autopilot job plan when available (otherwise "check the destination site"), and the reminder that login/OTP/CAPTCHA/payment/final declaration are completed manually by the human on the site.
- **Record manual submission:** for applications in `approved` status, enter **Receipt or reference** (required, 1–200 chars) and an optional note (≤1000 chars). On success the application becomes `submitted`, and the panel later shows the stored manual submission record on reload via status history.

## Backend contract

`POST /v1/applications/:applicationId/manual-submission` (staff session):

- Only active `owner`, `admin`, `operator` staff; non-staff/unauthorized callers fail closed (`401`/`403`).
- Validates UUID, receipt (1–200 chars), optional note (≤1000 chars).
- Loads the application with the service role, requires matching `tenant_id`, and verifies customer scope via `automation_staff_can_manage_customer`.
- Requires current status `approved` (customer approval recorded); rejects `submitted` (409 conflict) and other statuses (409) so the customer approval/submission gate is not bypassed.
- Updates `applications.status = 'submitted'`, `submitted_at = now()`; appends `application_status_history` (`approved → submitted`, `actor_type = staff`, note `Manual-assisted submission. Receipt/reference: <receipt>. Note: <note>`) — the existing history trigger notifies the customer; writes `organization_audit_events` action `application.manual_submission_recorded` (`source: manual_assisted`, `receipt_reference`, `note_present`, no secrets/PII beyond receipt reference).
- Best-effort rollback returns the application to `approved` with `submitted_at = null` if the immutable status history append fails.
- No `submission_attempts`, browser worker jobs, or external network calls are created; receipt/reference is staff-attested, not externally verified by FormPilot.

## UI data loading

`loadStaffWorkspace` additionally loads staff-visible `application_snapshots`, `application_status_history` (latest 500), and `customer_documents` (latest 200). Failures keep the existing workspace load error behavior. `StaffApp` also loads autopilot jobs on the Applications page for operator roles to display the plan deadline when present.

## Validation

- API unit tests `apps/api/src/applications/manual-submission.test.ts`: success path (status, history, audit), role/validation/status/authorization rejections, history failure rollback.
- Live hosted smoke: synthetic approved application marked `submitted` with receipt `MANUAL-SMOKE-20261228`; duplicate call returned `409`; status history and organization audit row verified.
- StaffApp tests: 28/28 pass (manual panel renders copy-ready snapshot values, vault document link, deadline, and records manual submission with receipt/note).
- API/web `typecheck` and builds pass.

## Guardrails

- This mode does not interact with the destination site at all and does not bypass or weaken registry/ToS/CAPTCHA/OTP/payment controls.
- Staff must complete the site interaction manually; FormPilot only organizes values/documents and records the staff-attested receipt and submitted status.
- Real automation still requires an approved registry entry/hostname, approved integration spec, valid HTTPS, and applicable human handoff for blockers.
