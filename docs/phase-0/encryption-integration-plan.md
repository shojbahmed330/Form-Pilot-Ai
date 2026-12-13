# Customer Data Encryption Integration Audit and Plan

**Status:** Encryption primitive implemented and unit-tested. Encryption integration into database columns and Storage bytes is **not implemented**.

**Date:** 2026-12-13

**Related:** `customer-account-deletion.md`, `customer-identity-profile-schema.md`, `backup-deletion-architecture.md`

---

## 1. Current data inventory

| Data location | Current form | Sensitivity | Covered by deletion worker | Encrypted today |
|---|---|---|---|---|
| `customer_identities` | Random UUID + status/timestamps | Pseudonymous identifier | Deleted | No |
| `shop_customer_links` | Tenant/shop/customer IDs, local number | Pseudonymous + possible business identifier | Deleted | No |
| `shop_access_grants` | IDs, purposes, status/timestamps | Authorization metadata | Deleted | No |
| `customer_profile_versions` | Customer ID, version, status, change reason | Pseudonymous metadata | Deleted | No |
| `customer_profile_fields.field_value` | Plain text profile values | High | Deleted | No |
| `customer_document_objects` | Bucket + opaque object path | Path metadata | Deleted | No |
| Storage object bytes | Original document bytes | High | Deleted through Storage API | No |
| Auth email/password hash | Supabase Auth managed | High | Auth user deleted | Provider-managed |
| Application caches | Injected cache port; no production cache exists | Unknown | Purged if configured | No |
| Backups | Managed provider copies | High | Not selectively deletable | Provider-managed |
| Deletion tombstone/audit | Keyed hash + event codes | Low/pseudonymous | Retained minimally | No (not needed) |

## 2. Encryption primitive already implemented

`apps/worker/src/deletion/crypto-erasure.ts` implements:

- AES-256-GCM authenticated encryption.
- A separate key per customer.
- Random 96-bit IV per encryption.
- Customer ID bound as additional authenticated data.
- Key destruction that makes retained ciphertext unreadable.
- Tests for round-trip, tampering/cross-customer failure, and key destruction.

This is a primitive, not an integrated data-protection system.

## 3. Required integration design

### 3.1 Key management

- Use a KMS/HSM or an independently controlled key service.
- Store wrapped per-customer DEKs outside the database and outside the backup being restored.
- Bind key IDs and encryption versions to ciphertext metadata.
- Define rotation: new DEK versions, re-encryption schedule, old-key retirement.
- Define recovery: break-glass access, multi-region availability, and audit.
- Destroy the customer DEK during deletion and record key-destruction evidence.

### 3.2 Profile fields

Proposed future shape:

```text
customer_profile_fields
  field_value_ciphertext bytea
  encryption_key_id text
  encryption_version integer
  field_value_hash bytea        -- optional lookup/integrity aid
```

- Encrypt before insert at the trusted API/service layer.
- Bind customer ID, field name, and profile version as AAD.
- Never decrypt for list views unless the caller is authorized.
- Keep the existing plaintext column during a controlled transition, then remove it after verification.

### 3.3 Storage documents

- Encrypt object bytes client-side before upload, or use a storage provider with customer-scoped keys.
- Store only opaque paths and encryption metadata.
- Bind customer ID and document version as AAD.
- Signed-URL issuance must authorize and then decrypt/stream through a trusted service; never expose a URL to plaintext without deletion and grant checks.
- Define how range requests, previews, malware scanning, and generated derivatives handle ciphertext.

### 3.4 Derived data and caches

- Encrypt or avoid caching profile values and document bytes.
- Purge customer cache keys on deletion.
- Ensure search indexes, AI artifacts, exports, and webhook payloads are covered when those features are built.

### 3.5 Backups

- Database backups must contain ciphertext, not plaintext.
- Storage backups must contain ciphertext if object-level encryption is used.
- External keys must not be included in database or Storage backups.
- Key destruction is cryptographic erasure, not physical deletion; see `backup-deletion-architecture.md`.

## 4. Migration sequence

1. Approve key-management service and custody model.
2. Add ciphertext/key-version columns without removing plaintext.
3. Dual-write ciphertext for new and updated records.
4. Backfill in bounded, resumable batches with audit and rollback.
5. Verify decryptability and authorization for every path.
6. Switch reads to ciphertext.
7. Remove plaintext columns only after backup/restore validation.
8. Repeat for Storage object bytes with a separate, tested pipeline.

No bulk migration was performed.

## 5. Authorization requirements

- Decryption requires an authenticated principal and an explicit authorization decision.
- Customer ownership, tenant/shop isolation, deletion-pending state, revoked grants, and document status must be checked before decryption or signed-URL issuance.
- Service-role routes must be isolated from customer routes and must not log plaintext, keys, URLs, or storage paths.
- A Customer ID alone never authorizes decryption.

## 6. Test requirements

- Authenticated encryption round-trip.
- Tampered ciphertext and wrong AAD rejection.
- Cross-customer key isolation.
- Key rotation and old-version decrypt.
- Key destruction and ciphertext unreadability.
- Authorization denial before decryption.
- Deletion-pending denial.
- Backup restore with keys unavailable.
- Migration resume/idempotency.
- Log redaction.

## 7. Current status

```text
ENCRYPTION_PRIMITIVE = IMPLEMENTED / TESTED
ENCRYPTION_INTEGRATION = NOT_IMPLEMENTED
ENCRYPTION_LOCAL_INTEGRATION_TEST = NOT_RUN
PRODUCTION_ENCRYPTION = NOT_VERIFIED
```

Do not claim production encryption is complete.
