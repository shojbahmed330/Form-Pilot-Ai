# Backup Architecture and Seven-Day Deletion Assessment

**Status:** Assessment complete; current managed-backup architecture does **not** guarantee physical deletion within seven days.

**Date:** 2026-12-13

**Decision status:** Recommendation only. No external infrastructure, paid service, or hosted backup configuration was created.

---

## 1. Current verified facts

From the current Supabase backup documentation and local configuration inspection:

- Pro projects can access 7 days of daily backups.
- Team projects can access 14 days; Enterprise up to 30 days.
- PITR is an add-on with 7-, 14-, or 28-day recovery retention. Enabling PITR replaces daily backups.
- Database backups do not include Storage objects. The database stores Storage metadata, not the object bytes.
- Restoring an older database backup does not restore Storage objects deleted after that backup.
- Supabase does not document per-customer selective deletion from managed database backups.
- Project deletion removes associated data and backups, but that deletes the entire project, not one customer.

Observed limitation: a managed backup taken shortly before a deletion request may retain the customer's database rows until the provider's retention window expires. The application cannot selectively remove one customer from that backup.

## 2. Requirement

The product requirement is deletion of customer profile, documents, application personal data, and associated personal information within a maximum of seven calendar days, including restoration paths.

This assessment does not weaken that requirement.

## 3. Options

### Option 1 — Customer-level encryption with externally controlled keys

**Shape:** Each customer has an independent data encryption key (DEK) in a KMS/HSM or independently controlled key store outside the database and backup system. Profile values and document bytes are encrypted before persistence. Deletion destroys the customer DEK.

**Strengths:**

- Strong protection against restored plaintext rows.
- Key destruction is fast, auditable, and independent of backup retention.
- Works with existing managed backups and Storage copies.
- Supports key rotation and per-customer isolation.

**Limits:**

- Cryptographic erasure is **not physical deletion**. Ciphertext remains in backups until the provider expires it.
- Recovery requires the key; losing the external key store loses recoverability.
- Key rotation and multi-region key availability need design.
- Existing plaintext columns and Storage bytes require a controlled migration.
- Authorization must be enforced before decryption, not only at key retrieval.

**Verdict:** Best defense-in-depth, but insufficient alone if the requirement is literal physical removal from backups.

### Option 2 — Independently controlled backup system

**Shape:** Replace or supplement managed backups with an independently controlled backup pipeline that supports per-customer deletion. Examples: per-customer logical exports encrypted with per-customer keys, object-storage lifecycle rules, and a tested restore process. The backup system must cover both PostgreSQL rows and Storage object bytes.

**Strengths:**

- Can provide verifiable per-customer physical deletion, subject to the storage provider's own guarantees.
- Retention and lifecycle are controlled by the project.
- Restore testing can be reproduced without the managed backup provider.
- Can combine with Option 1 for defense-in-depth.

**Limits:**

- Highest operational complexity: backup jobs, encryption, key custody, restore drills, deletion propagation, and audit.
- Cost for independent storage and compute.
- Must prove that every copy, replica, and snapshot is covered.
- Cannot be implemented as a local-only change or without approved infrastructure.

**Verdict:** The safest feasible route to literal seven-day physical deletion, but it requires an approved infrastructure project.

### Option 3 — Provider with verified per-customer deletion

**Shape:** Use a database/backup provider that contractually and technically supports deleting one customer's data from retained backups within seven days.

**Strengths:**

- Lowest application complexity if the capability is real.
- Provider handles retention mechanics.

**Limits:**

- Must be verified in writing and by test; marketing language is not evidence.
- Must cover both database rows and object bytes.
- Must provide deletion evidence and restore behavior.
- Current Supabase managed backups do not document this capability.

**Verdict:** Viable only after explicit provider evidence. Do not assume it.

## 4. Comparison

| Criterion | Option 1: per-customer encryption | Option 2: independent backups | Option 3: verified provider |
|---|---|---|---|
| Security | Strong at rest; ciphertext remains | Strong if encrypted and access-controlled | Depends on provider |
| Literal physical deletion | No | Yes, if fully implemented and verified | Yes, only if contractually verified |
| Compliance evidence | Key-destruction evidence | Deletion job + storage lifecycle evidence | Provider attestation + test |
| Complexity | Medium-high | High | Low-medium |
| Cost | KMS/HSM + migration | Backup storage/compute/ops | Provider premium |
| Recovery | Key availability is critical | Project-controlled restore drills | Provider-controlled |
| Verifiability | High for key destruction; low for physical bytes | High if instrumented | Contract-dependent |
| Fits current architecture | Yes, with schema/storage migration | No, requires new infrastructure | Unknown |

## 5. Recommendation

1. **Do not claim seven-day physical deletion compliance with the current managed backups.**
2. Treat **Option 2 (independently controlled backups with per-customer deletion)** as the primary path to literal physical deletion compliance.
3. Use **Option 1 (per-customer encryption with externally controlled keys)** as defense-in-depth and as the restore-protection layer for any residual backup copies.
4. Consider **Option 3** only after written provider evidence and a reproducible deletion test.
5. Keep the external deletion ledger and startup replay; they prevent a restored database from reactivating a deleted customer while the backup architecture is unresolved.
6. Do not perform a bulk plaintext-to-ciphertext migration until the key-management service, rotation, recovery, and authorization design are approved.

## 6. Required follow-up work

- Approve the backup architecture and retention target.
- Select a KMS/HSM and define key custody, rotation, and disaster recovery.
- Define a per-customer backup deletion job and evidence format.
- Add restore drills covering database, Storage, keys, and deletion replay.
- Decide whether the product requirement permits cryptographic erasure; if not, implement Option 2 or verified Option 3.
- Record the final decision in the unresolved-decisions register.

## 7. Current compliance status

```text
SEVEN_DAY_PHYSICAL_DELETION_GUARANTEE = NOT_GUARANTEED
```

Local live-data deletion, Auth deletion, Storage deletion, and restore blocking are tested. Managed backup deletion remains provider-controlled and unverified.
