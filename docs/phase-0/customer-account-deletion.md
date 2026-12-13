# Customer Account Deletion Lifecycle

**Status:** Local implementation verified against a disposable local Supabase stack. Hosted Supabase, managed backup deletion, and production deployment are **not verified**. Supabase managed backup deletion is **not guaranteed**.

**Date:** 2026-12-13

**Scope:** Permanent customer identity, shop authorization, profile, document-index, Auth, Storage, cache, and restore paths.

**Related:** `customer-identity-profile-schema.md`, `phase-2-implementation-plan.md`, `rls-policy-matrix.md`, `database-erd.md`, `supabase-setup-notes.md`

---

## 1. Product rules implemented

- A deletion request is idempotent per permanent customer.
- All shop access is revoked immediately, before destructive steps.
- Customer profile, document index, and identity rows are deleted in one database transaction.
- Storage objects are deleted through the Storage API, not by writing to `storage.objects`.
- Auth deletion uses the privileged server-side admin API.
- A worker executes durable, retryable, idempotent steps with leases.
- Partial failure never marks deletion complete.
- A seven-calendar-day deadline is stored and enforced; breaches are recorded and alerted.
- Completion writes a minimal tombstone containing a keyed customer hash, not the raw ID or profile data.
- An external deletion ledger re-blocks and purges a customer after a database restore.
- Per-customer key destruction is implemented locally as a cryptographic-erasure primitive.
- Managed backup deletion is reported honestly as provider-controlled and not guaranteed.

## 2. State machine

```text
requested
  -> access_revoked
  -> processing
  -> storage_cleanup_pending
  -> database_cleanup_pending
  -> backup_expiration_pending   (only when wait/attention is required)
  -> verification_pending
  -> completed

failed             -> processing (manual or automatic retry)
requires_attention -> processing (manual recovery)
```

Terminal states: `completed`, `failed`.

Worker step order:

1. `access_revocation`
2. `auth_deletion`
3. `storage_cleanup`
4. `database_cleanup`
5. `backup_expiration`
6. `verification`

Completed steps are skipped after a worker restart. A request in `requires_attention` is not claimed automatically.

## 3. Database schema

Local migration: `supabase/migrations/20261213130000_customer_deletion_lifecycle.sql`.

| Table | Purpose |
|---|---|
| `customer_document_objects` | Minimal bucket/path index for Storage deletion. No document content. |
| `customer_auth_identities` | Deletion-only mapping from a permanent customer to Supabase Auth user IDs. No credentials. |
| `customer_deletion_requests` | Durable request, state, seven-day deadline, verification/backup status. |
| `customer_deletion_jobs` | One job per request, attempt count, lease, next attempt. |
| `customer_deletion_steps` | Per-step status and error code. |
| `customer_deletion_storage_targets` | Per-object deletion work item and retry state. |
| `customer_deletion_tombstones` | Keyed-hash completion record. No raw Customer ID. |
| `customer_deletion_audit` | Append-only event codes and keyed hash. No customer PII. |

Key constraints:

- Deadline must be greater than `requested_at` and at most `requested_at + 7 days`.
- One active request per `customer_id` via a partial unique index.
- One job per request.
- Storage paths reject `..` traversal segments.
- Tombstone hash must be 64 lowercase hex characters.
- Finalization refuses to run unless the request is `verification_pending` with `verification_status=verified`.
- Finalization refuses to run while any storage target remains `pending` or `failed`.
- Finalization refuses to run while the identity, profile, grants, links, or document index still exist.

Finalization clears `customer_deletion_requests.customer_id`, removes job/step/target rows, writes the tombstone, and appends an audit row. The external ledger remains the durable recovery record.

### Trusted RPCs

Service-role only:

- `customer_deletion_revoke_access`
- `customer_deletion_storage_buckets`
- `customer_deletion_storage_targets`
- `customer_deletion_purge`
- `customer_deletion_verify`
- `customer_deletion_create_request`
- `customer_deletion_claim_job`
- `customer_deletion_renew_lease`
- `customer_deletion_release_job`
- `customer_deletion_set_step`
- `customer_deletion_upsert_storage_targets`
- `customer_deletion_mark_storage_target`
- `customer_deletion_mark_deadline_breached`
- `customer_deletion_finalize`
- `customer_deletion_reinstall_block`

`public.customer_deletion_is_pending(uuid)` is executable by `authenticated` so RLS can check it. It returns only a boolean.

### RLS

Migration: `supabase/migrations/20261213130100_customer_deletion_rls.sql`.

Every authenticated select policy on customer identity, shop links, grants, profile versions, and profile fields now also requires:

```sql
not public.customer_deletion_is_pending(<customer_id>)
```

Deletion tables have no authenticated policies. They are service-role/trusted-worker only. No authenticated insert/update/delete policy is created.

## 4. Worker behavior

Implementation: `apps/worker/src/deletion/`.

- Dedicated entrypoint: `apps/worker/src/deletion/main.ts`, run with `pnpm start:worker:deletion`.
- `createDeletionRuntime` starts health, runs the restore gate, and only then starts the deletion loop.
- `SupabaseDeletionStore` persists requests/jobs/steps/targets/audit/tombstones through PostgREST and the trusted RPCs.
- `claimNextJob` leases one job. A second worker cannot lease the same job.
- Before each step the lease is renewed. A lost lease aborts the run.
- Failed steps record an error code and schedule exponential backoff.
- Backoff is capped; after `max_attempts` the request moves to `requires_attention` and raises a critical alert.
- A file, Auth, or Storage partial failure never advances to `completed`.
- Verification re-reads residual database counts, Auth absence, and Storage object absence.
- Completion writes the tombstone and marks the external ledger purged.
- The dedicated runtime keeps `/ready` at 503 while restore replay is blocked and retries the gate at a bounded interval.
- Graceful shutdown stops the gate retry timer, monitor timer, deletion loop, and health server.
- `SupabaseDeletionStore.updateRequest` validates state transitions before writing.
- A post-finalize duplicate audit failure is best-effort and cannot make an already-finalized deletion look failed or trigger destructive retries.

Default policy in tests: base delay 1s, max 8s, 3 attempts, 60s lease. Production values must be approved. Required deployment variables are validated by `apps/worker/src/config/deletion-env.ts`; missing or invalid values exit without printing secrets.

## 5. Storage cleanup

Implementation: `apps/worker/src/deletion/supabase-storage.ts`.

- List: `POST /storage/v1/object/list/{bucket}` with prefix, limit, offset.
- Delete: `DELETE /storage/v1/object/{bucket}` with at most 1000 paths.
- Existence: `HEAD /storage/v1/object/{bucket}/{path}`.
- Virtual folders are recursed with a depth limit.
- Pagination follows the returned cursor until exhausted.
- Object paths outside the customer prefix are rejected.
- A maximum of 50,000 objects per run is enforced; larger sets fail closed.
- Already-missing objects are treated as `absent` (idempotent).
- Successful deletes are verified with `exists`; a still-present object is a failure.
- Partial batches retain only failed/pending targets for retry.
- Bucket versioning is checked. If versioning is `ENABLED`, `SUSPENDED`, or unknown, the backup step refuses to claim completion because a plain delete can leave noncurrent versions or delete markers.

Supabase documentation states that deleting through SQL does not remove the underlying object. This implementation only uses the Storage API.

## 6. Auth and session revocation

Implementation: `apps/worker/src/deletion/supabase-auth.ts`.

- `DELETE /auth/v1/admin/users/{id}` deletes the Auth user and invalidates its sessions and refresh tokens.
- The permanent Customer ID is not assumed to equal a Supabase Auth user ID. The worker reads `customer_auth_identities` and deletes every mapped Auth user, falling back to the Customer ID only when no mapping exists.
- `404` is treated as already absent (idempotent).
- The service-role key is sent only in `apikey` and `Authorization` headers, never in a URL or client bundle.
- Immediate pre-deletion blocking is enforced by revoked grants, the app access block, and the RLS pending check.
- Supabase's documented admin sign-out operation requires a user JWT, so this implementation does not pretend to revoke sessions by user ID before deletion. User deletion is the supported durable revocation path.

## 6a. Signed URL and document access authorization

Implementation: `apps/api/src/documents/access.ts`.

- Centralized pre-signing authorization checks customer ownership, tenant context, shop grant (`documents.read`), document status, deletion-pending state, and completed-deletion state.
- Staff access requires an active grant matching customer/tenant/shop/purpose.
- Service-role or non-customer/staff principals are rejected.
- Signed URL lifetime is bounded to 30–3600 seconds.
- URL issuance failures return a generic dependency error without exposing paths or issuer details.
- The HTTP route and real Storage signer are not wired because the document API/vault persistence is not implemented yet. Tests cover the authorization service with a fake issuer.

## 7. Backup retention and restore protection

### Verified Supabase facts

From the current Supabase backup documentation (checked 2026-12-13):

- Pro projects can access 7 days of daily backups.
- Team projects can access 14 days; Enterprise up to 30 days.
- PITR is an add-on with 7-, 14-, or 28-day recovery retention and replaces daily backups when enabled.
- Database backups do not include Storage objects. Restoring an old database backup does not restore Storage objects deleted after that backup.
- Per-customer selective deletion from managed database backups is not documented.

### Result

- With a 7-day daily backup or 7-day PITR window, physical expiry could fall within seven days, but it is **provider-controlled and not independently verifiable** by this application. The implementation records `provider_expiry_unverified`.
- With 14- or 28-day retention, the seven-day physical deletion requirement is **not guaranteed**. The worker moves the request to `requires_attention` and raises a critical alert.
- Enabling Storage object versioning without a version-purge path also prevents a guarantee.
- The implementation does not weaken or redefine the seven-day product rule.

### Restore protection

Implementation: `apps/worker/src/deletion/restore-protection.ts` and `ledger.ts`.

- A JSONL deletion ledger is stored outside the database being restored.
- It records the permanent customer ID, request ID, request time, and deadline.
- Before application traffic or workers start after a restore, `replayDeletionLedger` runs.
- Replay reinstalls the pending deletion block, revokes shop access, purges database rows, deletes a restored Auth user, and verifies residual data.
- If any step fails, the block remains and a critical `restore.deletion_replay_failed` alert is raised. Access is never re-enabled.
- A restore-time guard treats any external ledger entry as blocked.
- The local test simulates a snapshot restore and verifies the customer cannot become active again.

### Cryptographic erasure

Implementation: `apps/worker/src/deletion/crypto-erasure.ts`.

- A per-customer AES-256-GCM key is generated in a key ring outside the database.
- Ciphertext is bound to the customer ID with additional authenticated data.
- Key destruction makes retained ciphertext unreadable.
- This is **cryptographic erasure, not physical erasure**. The ciphertext may remain in backups; the implementation never claims otherwise.
- The primitive is tested locally but is not yet wired into existing plaintext profile/document columns or Storage object bytes. Production integration requires an approved key-management service and schema changes.

## 8. Cache and derived-data cleanup

Implemented:

- An injected cache purge port runs during access revocation. The local test adapter removes customer-specific cache keys.

Inventoried but not implemented because the location does not exist yet:

- Search indexes.
- AI processing artifacts.
- Generated documents.
- Export files.
- Webhook payloads.
- Application snapshots.
- Logs containing personal data.

These must be added when those features are built. No empty implementation is claimed.

## 9. Verification

The worker verifies:

- Customer identity is absent.
- Profile versions and fields are absent.
- Shop links and grants are absent.
- Document-index rows are absent.
- Every tracked Storage object is absent or inaccessible.
- Auth user is absent.
- The external ledger is marked purged.
- The customer remains blocked in the app access block.

Any failure produces `requires_attention` and never `completed`.

## 10. Monitoring

- Overdue deletion: critical `deletion.deadline_breached`.
- Managed backup not guaranteed: critical `deletion.backup_deletion_not_guaranteed`.
- Provider expiry unverified: warning `deletion.backup_expiry_unverified`.
- Manual attention: critical `deletion.requires_attention`.
- Verification failure: critical `deletion.verification_failed`.
- Stalled job: warning `deletion.job_stalled`.
- Restore replay failure: critical `restore.deletion_replay_failed`.

Alerts are deduplicated per request and code within a monitor process.

## 11. Test coverage

Unit/integration-style tests with synthetic data and in-memory/HTTP-mock adapters:

- Deletion request and duplicate request idempotency.
- Immediate access revocation before destructive steps.
- Cross-customer/tenant API rejection.
- Storage deletion, nested folder cleanup, pagination, and partial retry.
- Worker restart recovery.
- Auth deletion failure and retry.
- Deadline breach detection.
- Backup retention and Storage versioning refusal.
- Concurrent lease exclusion.
- Residual-data verification failure.
- Restore replay and post-restore block.
- Cryptographic erasure behavior.
- Log redaction/no customer identifier leakage.

Real disposable local stack tests (2026-12-13):

- All seven migrations applied through the Supabase CLI, including the finalization guard.
- `customer_identity_profile_rls.sql` passed against PostgreSQL 17.12.
- `customer_deletion_lifecycle_rls.sql` passed against PostgreSQL 17.12.
- Real Storage create/upload/list/pagination/delete/missing-object checks passed.
- Real Auth user creation, sign-in, privileged deletion, and refresh-token rejection passed.
- Real trusted RPC revoke/purge/verify checks passed.
- Real PostgREST-backed `SupabaseDeletionStore` create/claim/renew/step/target/audit/finalize/reinstall checks passed.
- Full deletion lifecycle passed end-to-end: database rows, Storage object, mapped Auth user, tombstone, ledger purge, and pending=false.
- Dedicated deletion runtime started against local Supabase, passed restore replay, and returned `/ready` 200.
- Corrupted-ledger startup kept `/health` alive, `/ready` at 503, and `restore_blocked=true`.
- Restore replay integration purged a synthetic restored customer, reinstalled the block, and marked the ledger purged.
- Signed URL authorization tests passed with a fake issuer (ownership, tenant, grant, pending, deleted, inactive, TTL, and service-role rejection).
- AI and Browser worker health/readiness endpoints started successfully.

Not executed:

- Hosted Supabase or production Auth/Storage.
- Managed backup deletion or restore.
- Real queue delivery.
- Real Storage signed-URL issuer or HTTP document route.
- Deployment of the dedicated deletion runtime.

## 12. Known limitations and remaining blockers

- The dedicated deletion runtime is implemented and locally exercised but not deployed; queue wake-up integration is still deployment work.
- Signed-URL authorization is implemented as a service; the HTTP document route and real Storage signer are not wired because the document API/vault persistence is not implemented.
- Restore replay is wired into the deletion runtime startup gate, not into the API/web deployment startup gate.
- Encryption is not applied to existing plaintext columns or Storage bytes. See `encryption-integration-plan.md`.
- Supabase managed backups cannot be selectively deleted per customer. Seven-day physical deletion is **not guaranteed**. See `backup-deletion-architecture.md`.
- Team/Enterprise/PITR retention beyond seven days blocks a compliant completion and requires an approved architecture change: customer-level encryption with externally controlled keys, an independently controlled backup architecture, or a provider with per-customer deletion.
- Hosted Supabase and production credentials were not used.

## 13. Exact next task

Resolve the managed-backup architecture before claiming seven-day compliance: confirm the selected plan's retention, then choose customer-level encryption with externally controlled keys, an independently controlled backup system, or a provider with per-customer deletion. After that, wire the document signed-URL route, deploy the dedicated deletion runtime, and connect restore replay to the API/web startup gate.
