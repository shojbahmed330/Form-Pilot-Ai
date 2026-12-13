# ADR-021 — Job-token contract v2

> File name retained from the proposal stage; this is now an approved ADR.

**Status:** **Approved (U-35 / A-25), 2026-12-13.**

**Related:** U-34 / A-24 (approved job-token contract v1), U-35 / A-25 (approved v2 revision), Gate 3 Worker Foundation.

## Context

U-34 approved job-token contract v1. Its submission claims used parallel arrays:

- `approval_request_ids`
- `approval_ids`
- `approval_roles`

The Gate 3 remediation found that parallel arrays cannot bind each approval ID to a specific request ID and role without ambiguity. A role swap can be mirrored between claims and context. The remediation also needs an explicit authorization version for revocation/supersession and an instance identity bound to the lease.

The current implementation uses this approved v2 schema locally. U-35 / A-25 records the human approval. Production job execution remains disabled.

## Decision

Adopt job-token contract v2 with:

- `token_version: 2`
- `iss = formpilot-api`
- `aud = formpilot-worker`
- EdDSA / Ed25519, `kid` via JWKS
- Existing job, tenant, customer, application, snapshot, integration, scope, pool, worker, lease, and attempt bindings
- New required `authorization_version` (positive integer)
- New required `instance_id` (worker instance)
- Replace parallel approval arrays with exactly two paired records:

```ts
{
  approvalId: string;
  approvalRequestId: string;
  role: "internal_review" | "customer";
}
```

- Canonical approval order: `internal_review`, then `customer`
- Distinct approval IDs and distinct approval request IDs
- Runtime-verifiable authenticated execution context from a private trust boundary; a plain object or type-level marker is not authentication
- V1 tokens are rejected by the v2 verifier; no ambiguous dual-version acceptance
- Timing: default 300 seconds, 30-second clock skew, maximum 900 seconds
- Revocation and replay providers remain required boundaries; durable production providers are deferred

## Difference from approved v1

| Area | v1 (U-34 approved) | v2 (U-35 / A-25 approved) |
|---|---|---|
| Contract version | `1` | `2` |
| Authorization version | Not present | Required `authorization_version` |
| Worker instance binding | Not present | Required `instance_id` |
| Approval representation | Parallel arrays | Paired `approvals` records |
| Role binding | Ambiguous across arrays | Bound to each approval/request record |
| Approval order | Not structurally paired | Canonical internal-review then customer |
| Authenticated context | Not defined as a runtime boundary | Boundary-issued opaque context required |
| V1 token acceptance | N/A | Rejected by v2 verifier |

## Why this is incompatible with v1

V2 requires claims that v1 tokens do not contain (`authorization_version`, `instance_id`, paired `approvals`). Removing the parallel arrays changes the claims needed to represent a submission token. Accepting both shapes under `token_version=1` would make the verifier ambiguous and would allow a role/request pairing ambiguity to persist.

The verifier therefore accepts only `token_version=2`. V1 tokens fail with `invalid_claims`.

## Migration and compatibility

- API issuance must move to v2 before any v2 worker execution is enabled.
- V1 and v2 tokens must not be accepted by one ambiguous verifier.
- Queue payloads must never contain signed tokens; issuance remains at claim time.
- A coordinated API/worker rollout is required because v1 tokens will be rejected.
- Existing tests and fixtures are updated to v2.
- Production job execution remains disabled until a real authenticated API adapter and durable replay/revocation providers are implemented and separately reviewed.

## Consequences

- The token contract changes incompatibly; v1 tokens are rejected.
- The API issuer, token fixtures, and workers must use v2.
- The Gate 3 worker remains mock-only and health-only in the entrypoints.
- A real authenticated API context adapter is still required before execution.

## Approval record

U-35 was explicitly approved by the project owner on 2026-12-13 and recorded as **A-25 / ADR-021**. The approved v2 contract is the only schema accepted by the current v2 verifier. V1 remains historical and is not interchangeable with v2.

## Approval requirement

This ADR is approved for the local Gate 3 mock-only foundation. Production job execution remains disabled until a real authenticated API adapter and durable replay/revocation providers are implemented and separately reviewed.
