# FormPilot AI — API Contract Outline

**Status:** Proposed
**Version:** 1.0
**Last updated:** 2026-12-12
**Related:** `rls-policy-matrix.md`, `role-permission-matrix.md`, `human-approval-workflow.md`
**Implementation state:** No API exists. This is a contract outline, not an OpenAPI implementation.

---

## 1. Conventions

- Base paths: `/v1` for staff, `/portal/v1` for customer portal, `/internal/v1` for worker callbacks (private).
- JSON only; UTF-8.
- Auth: Supabase session JWT in `Authorization: Bearer <token>`; staff and customer sessions are separate audiences/guards.
- Tenant: derived server-side from session + active membership. `tenant_id` in a request body is never authoritative.
- IDs: UUIDs. Unauthorized resource IDs return `404`, not `403`, to reduce enumeration.
- Timestamps: ISO 8601 UTC.
- Money: integer minor units; currency explicit.
- PII: never in URLs; redact logs.
- All responses include `request_id`.

## 2. Error envelope

```json
{
  "error": {
    "code": "consent_required",
    "message": "Human-readable, non-sensitive message",
    "request_id": "req_...",
    "details": {}
  }
}
```

| HTTP | Code examples |
|---|---|
| 400 | `validation_error`, `invalid_state` |
| 401 | `unauthenticated`, `session_expired` |
| 403 | `forbidden` (only when revealing the resource is safe) |
| 404 | `not_found` (also for unauthorized resources) |
| 409 | `conflict`, `duplicate_submission`, `stale_snapshot`, `stale_integration` |
| 422 | `consent_required`, `approval_required`, `approval_expired` |
| 429 | `rate_limited` |
| 500 | `internal_error` |
| 503 | `dependency_unavailable` |

No stack traces, SQL, provider errors, or secrets in responses.

## 3. Common headers

| Header | Use |
|---|---|
| `Authorization` | Bearer session token |
| `Idempotency-Key` | Required for submission and other retryable writes |
| `X-Request-Id` | Optional client correlation; server generates if absent |
| `If-Match` | Optimistic concurrency for application edits |
| `Accept-Language` | `bn`, `en` |

## 4. Pagination, filtering, rate limits

- Cursor pagination: `?limit=50&cursor=...`; response `next_cursor`.
- Max limit 100.
- Filters explicit; no arbitrary SQL.
- Rate limits per principal/tenant/endpoint; `429` with `Retry-After`.
- Expensive AI/submission endpoints have tighter quotas.
- List endpoints never leak cross-tenant counts.

## 5. Authorization model

Every endpoint checks, in order:

1. Valid session and principal type (staff vs customer).
2. Active tenant context and membership.
3. Role and assignment scope.
4. Resource tenant/customer match.
5. Consent/approval/state preconditions where applicable.
6. Rate limit and idempotency.

RLS is a second layer. API checks are authoritative for business rules.

## 6. Staff endpoints

### 6.1 Session and organization

| Method | Path | Purpose | Authorization |
|---|---|---|---|
| GET | `/v1/me` | Current user, memberships, active tenant | Authenticated staff |
| POST | `/v1/organizations` | Create organization | Authenticated user; creator becomes Owner |
| GET | `/v1/organizations/:id` | Organization summary | Member |
| PATCH | `/v1/organizations/:id` | Update settings | Owner/Admin |
| POST | `/v1/organizations/:id/transfer-ownership` | Transfer | Owner |
| DELETE | `/v1/organizations/:id` | Request deletion | Owner |

### 6.2 Members and invitations

| Method | Path | Purpose | Authorization |
|---|---|---|---|
| GET | `/v1/organizations/:id/members` | List staff | Member |
| POST | `/v1/organizations/:id/invitations` | Invite staff | Owner/Admin; Admin cannot invite Owner |
| POST | `/v1/invitations/accept` | Accept invite | Token + authenticated email match |
| PATCH | `/v1/organizations/:id/members/:memberId` | Change role | Owner; Admin for Operator/Reviewer only |
| DELETE | `/v1/organizations/:id/members/:memberId` | Remove | Owner/Admin; not Owner/last Owner |

### 6.3 Customers

| Method | Path | Purpose | Authorization |
|---|---|---|---|
| GET | `/v1/customers` | List visible customers | Owner/Admin all; Operator/Reviewer assigned |
| POST | `/v1/customers` | Create customer | Owner/Admin/Operator |
| GET | `/v1/customers/:id` | Detail | `can_access_customer` |
| PATCH | `/v1/customers/:id` | Update profile | Owner/Admin/assigned Operator |
| POST | `/v1/customers/:id/invite-portal` | Invite customer | Owner/Admin/assigned Operator |
| POST | `/v1/customers/:id/assignments` | Assign staff | Owner/Admin |
| DELETE | `/v1/customers/:id/assignments/:assignmentId` | Unassign | Owner/Admin |
| POST | `/v1/customers/:id/deletion-request` | Request deletion | Owner/Admin; customer via portal |
| GET | `/v1/customers/:id/profile-fields` | Profile fields | `can_access_customer` |
| PATCH | `/v1/customers/:id/profile-fields/:key` | Update field | `can_manage_customer` |
| GET | `/v1/customers/:id/service-agreement` | Agreement status/version | `can_access_customer`; customer own via portal |
| POST | `/v1/customers/:id/service-agreement/assisted` | Assisted acceptance with evidence | Owner/Admin/assigned Operator; disabled unless approved |

### 6.4 Documents

| Method | Path | Purpose | Authorization |
|---|---|---|---|
| POST | `/v1/customers/:id/documents/upload-request` | Create document + signed upload | Owner/Admin/assigned Operator; customer via portal |
| POST | `/v1/documents/:id/versions/complete` | Finalize upload, validate/scan | Upload initiator/server |
| GET | `/v1/customers/:id/documents` | List metadata | `can_access_customer` |
| GET | `/v1/documents/:id/versions` | List versions | `can_access_customer` |
| POST | `/v1/documents/:id/versions/:versionId/download-url` | Signed download | `can_access_customer`; audit |
| DELETE | `/v1/documents/:id` | Soft delete | Owner/Admin |
| POST | `/v1/documents/:id/legal-hold` | Place hold | Owner/Admin |
| DELETE | `/v1/documents/:id/legal-hold` | Release hold | Owner/Admin |

### 6.5 Consent

| Method | Path | Purpose | Authorization |
|---|---|---|---|
| GET | `/v1/consent-policies` | List current policies | Authenticated |
| GET | `/v1/customers/:id/consents` | Consent status/history | Owner/Admin/assigned staff; customer own via portal |
| POST | `/v1/customers/:id/consents/assisted` | Assisted capture | Owner/Admin; evidence + witness; disabled by default |
| POST | `/v1/customers/:id/consents/:consentId/revoke` | Not exposed to staff | **Denied**; customer revokes via portal; assisted process is a separate audited RPC |

### 6.6 Forms

| Method | Path | Purpose | Authorization |
|---|---|---|---|
| GET | `/v1/form-templates` | List | Member |
| POST | `/v1/form-templates` | Create | Owner/Admin |
| PATCH | `/v1/form-templates/:id` | Update draft | Owner/Admin |
| POST | `/v1/form-templates/:id/versions` | Create version | Owner/Admin |
| POST | `/v1/form-templates/:id/versions/:versionId/publish` | Publish | Owner/Admin |
| GET | `/v1/form-templates/:id/versions/:versionId` | Detail | Member |

### 6.7 Applications and AI

| Method | Path | Purpose | Authorization |
|---|---|---|---|
| GET | `/v1/applications` | List visible | Owner/Admin all; Operator/Reviewer assigned |
| POST | `/v1/applications` | Create | Owner/Admin/assigned Operator |
| GET | `/v1/applications/:id` | Detail | `can_access_customer` |
| PATCH | `/v1/applications/:id/values` | Update values | Owner/Admin/assigned Operator; requires `If-Match` |
| GET | `/v1/applications/:id/annotations` | List review notes | Owner/Admin/assigned staff; customer denied |
| POST | `/v1/applications/:id/annotations` | Add review note | Assigned Reviewer or Owner/Admin |
| POST | `/v1/applications/:id/ai/extract` | Enqueue extraction | Owner/Admin/assigned Operator; `ai_extraction` consent |
| POST | `/v1/applications/:id/ai/map` | Enqueue mapping | Owner/Admin/assigned Operator; `ai_form_filling` consent |
| GET | `/v1/applications/:id/ai-runs` | Run status/metadata | Owner/Admin/assigned staff |
| POST | `/v1/applications/:id/submit-for-review` | Start internal review | Owner/Admin/assigned Operator |
| POST | `/v1/applications/:id/review/request-changes` | Return | Assigned Reviewer |
| POST | `/v1/applications/:id/review/approve` | Internal approval | Assigned Reviewer; not preparer |
| POST | `/v1/applications/:id/snapshots` | Create snapshot (internal server operation, not a public client endpoint) | Server-only; binds tenant/customer/application/integration/payload hash |
| POST | `/v1/applications/:id/approval-requests` | Request customer or internal approval | Owner/Admin/assigned Operator; must include snapshot_id and integration_id; single-use, expiring |
| POST | `/v1/applications/:id/submit` | Enqueue submission | Owner/Admin/assigned Operator; all gates |
| POST | `/v1/applications/:id/cancel` | Cancel job | Owner/Admin/assigned Operator |

### 6.8 Integrations and audit

| Method | Path | Purpose | Authorization |
|---|---|---|---|
| GET | `/v1/integrations` | List approved integrations | Member |
| GET | `/v1/organizations/:id/integrations` | Tenant enablement | Member |
| POST | `/v1/organizations/:id/integrations/:integrationId/enable` | Enable | Owner/Admin |
| POST | `/v1/organizations/:id/integrations/:integrationId/disable` | Disable/kill switch | Owner/Admin |
| GET | `/v1/audit-events` | Query audit | Owner/Admin; scoped views otherwise |
| GET | `/v1/export/customers/:id` | Export customer data | Owner/Admin; customer own via portal |

## 7. Customer portal endpoints

| Method | Path | Purpose | Authorization |
|---|---|---|---|
| GET | `/portal/v1/me` | Customer identity + customer summary | Customer |
| GET | `/portal/v1/customer` | Own customer record | Customer |
| PATCH | `/portal/v1/customer` | Update allowed self-service fields | Customer; field allowlist |
| GET | `/portal/v1/documents` | Own documents | Customer |
| POST | `/portal/v1/documents/upload-request` | Upload own document | Customer |
| POST | `/portal/v1/documents/:id/versions/:versionId/download-url` | Download own | Customer |
| GET | `/portal/v1/consent-policies` | Policies | Customer |
| GET | `/portal/v1/service-agreement` | Own agreement status/version | Customer |
| POST | `/portal/v1/service-agreement` | Accept current agreement | Customer |
| GET | `/portal/v1/consents` | Own consent history | Customer |
| POST | `/portal/v1/consents` | Grant purpose consent | Customer |
| POST | `/portal/v1/consents/:id/revoke` | Revoke | Customer |
| GET | `/portal/v1/applications` | Own applications | Customer |
| GET | `/portal/v1/applications/:id` | Own detail | Customer |
| POST | `/portal/v1/approvals/:requestId/approve` | Approve exact snapshot | Customer; valid token/consent |
| POST | `/portal/v1/approvals/:requestId/decline` | Decline | Customer |

Customer responses must not include internal notes, staff identities beyond a display name where needed, AI raw output, job internals, or other customers.

## 8. Internal worker endpoints

| Method | Path | Purpose | Authorization |
|---|---|---|---|
| POST | `/internal/v1/jobs/:id/start` | Claim/validate job | Job token |
| POST | `/internal/v1/jobs/:id/heartbeat` | Lease renewal | Job token |
| POST | `/internal/v1/jobs/:id/complete` | Result/receipt | Job token |
| POST | `/internal/v1/jobs/:id/fail` | Failure | Job token |
| POST | `/internal/v1/jobs/:id/cancel-ack` | Cancellation | Job token |

Job token binds job, tenant, customer, application, snapshot, snapshot hash, approval request IDs, integration, and expiry. Worker cannot call staff/customer endpoints.

**Shared job-token contract v1:** `iss=formpilot-api`, `aud=formpilot-worker`, `sub=job_id`, `jti`, `token_version=1`, `tenant_id`, `customer_id`, `application_id`, `snapshot_id`, `snapshot_hash`, `integration_id`, `approval_request_ids`, `approval_ids`, `job_type`, `scope`, `kid`, short `exp`. API signs asymmetrically; worker verifies JWKS/`kid`, issuer, audience, expiry, and claims. Unknown `kid`, wrong audience/issuer, expired token, or claim mismatch fails closed. `jti` is replay-tracked. Worker does not implement RBAC or issue tokens; DB authorization transaction remains authoritative. If the contract is not approved/frozen, Gate 3 requires Gate 2 first.

**Status note (2026-12-13):** v1 remains the historical approved contract (U-34 / A-24). The v2 revision (`token_version=2`, `authorization_version`, `instance_id`, paired `approvals`, authenticated-context boundary) is approved as **U-35 / A-25**. The local Gate 3 worker implements v2 and rejects v1 tokens. Production job execution remains disabled pending a real authenticated API adapter and durable providers.

### Queue producer contract (Gate 4 Task 15)

U-03C / A-26 approves the queue producer/consumer contract and foundation only. No production queue backend is selected, and no API route is wired.

The API producer surface is:

```ts
createJobEnqueuer(producer).enqueueJob({
  jobType,
  tenantId,
  payloadRef,
  idempotencyKey,
});
```

Validation:

- `jobType` must be one of `ai_extract`, `ai_map`, or `submit`.
- `tenantId` and `payloadRef` must be UUIDs; `payloadRef` is an opaque reference, not raw customer data.
- `idempotencyKey` must be a bounded opaque token.
- Unknown fields are rejected, including raw customer PII fields.

Idempotency:

- Keys are scoped by tenant.
- Same tenant + key + same logical request returns the existing job.
- Same tenant + key + different `jobType` or `payloadRef` is rejected as `idempotency_conflict`.
- Different tenants do not collide.
- The test-only in-memory adapter serializes concurrent submissions in one process and is non-durable; no cross-process or restart guarantee is claimed.

The production queue backend and durable storage remain deferred. The queue foundation does not log payloads or raw customer data.

## 9. Authorization matrix summary

| Resource | Owner | Admin | Operator | Reviewer | Customer |
|---|---|---|---|---|---|
| Organization settings | RW | RW | — | — | — |
| Staff/members | RW | RW (not Owner) | — | — | — |
| Customers | RW | RW | RW assigned | R assigned | R own |
| Documents | RW | RW | RW assigned | R assigned | RW own |
| Consent | R | R | R assigned | R assigned | RW own |
| Service agreement | R | R | R assigned | R assigned | RW own |
| Forms | RW | RW | R | R | — |
| Applications | RW | RW | RW assigned | R + approve assigned | R own |
| Submission | RW | RW | RW assigned | — | — |
| Audit | R all | R all | R own | R assigned | R own consent/approval |

## 10. Idempotency and concurrency

- `POST /applications/:id/submit` requires `Idempotency-Key`.
- Reusing a key returns the original result, not a new job.
- `PATCH values` requires `If-Match` with an application version/ETag.
- Snapshot creation and approval are transactional.
- Stale snapshot/approval returns `409 stale_snapshot`; changed integration returns `409 stale_integration`.
- Approval requests are single-use; reusing a consumed request returns `409 conflict`.

## 11. Open items

- Whether the API is REST-only or includes webhooks (none in MVP).
- Session transport (cookie vs bearer) and CSRF strategy.
- Exact rate limits/quotas.
- Export formats (U-10).
- Notification endpoints (U-13).
- API versioning/deprecation policy.

## 12. No implementation claim

No route, controller, middleware, schema, or OpenAPI file exists. This is a contract outline only.
