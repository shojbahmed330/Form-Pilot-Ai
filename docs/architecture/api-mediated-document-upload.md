# API-mediated portal document upload (Owner Decision #7)

**Status:** Implemented locally; new migration `20261215540000_api_document_upload_service.sql` is **not hosted-approved**. Portal document upload no longer writes directly to Supabase Storage.

## Flow

1. Browser (`apps/web/src/portal/api.ts#uploadVaultDocument`) validates type/size, obtains the Supabase customer session, and `POST`s raw bytes to `POST {VITE_API_BASE_URL}/v1/documents/upload` with headers `Authorization`, `Content-Type` (PDF/JPEG/PNG), `x-document-category`, `x-document-scope`, `x-document-reusable`, optional `x-document-id`/`x-application-id`.
2. API route (`apps/api/src/app.ts`) parses only `application/pdf`, `image/jpeg`, `image/png` bodies with a 50 MiB body limit and delegates to `DocumentUploadService` (`apps/api/src/documents/upload-service.ts`).
3. Service enforcement:
   - authenticated active customer principal only; staff rejected;
   - category/scope/reusable validation; temporary documents cannot be reusable;
   - PDF max 50 MB, images max 30 MB; declared MIME must match detected magic bytes;
   - customer not deleted and no pending deletion;
   - active `document_storage` consent checked via `consent_check` for the application tenant or any active customer `document_storage` consent; fresh customers without a shop/application context grant this consent against the platform personal-vault organization (`20261215590000_personal_vault_document_storage_consent.sql`, `customer_vault_organization_id()`) — the vault organization permits only `document_storage`, never AI/submission purposes;
   - SHA-256 computed server-side; quarantine path generated as `{customerId}/{uuid}.{ext}`.
4. Storage provider abstraction (`apps/api/src/documents/storage-runtime.ts`) selects `DOCUMENT_STORAGE_PROVIDER=supabase` (local default) or `azure` private Azure Blob containers. Uploads write only to private quarantine bucket/container `customer-document-quarantine`.
5. Trusted service-role RPC `service_customer_register_document_version` re-verifies customer auth identity mapping, active customer status/deletion, and `document_storage` consent, then invokes `customer_register_document_version` to create immutable version metadata (version number, SHA-256, MIME, size, quarantine path, uploader auth ID) and return `scan_status: 'pending'`. On registration failure the API removes the quarantined object and maps errors safely.
6. Inserting the pending version triggers `document_scan_jobs` enqueue. The isolated vault worker (`apps/worker/src/vault/`) downloads, runs ClamAV fail-closed, promotes only clean objects to the clean vault (`customer-document-clean` / Azure clean container) and marks metadata clean; suspicious/malicious/error remain blocked.
7. Clean objects are referenced by signed read URLs issued through the same storage abstraction (`StorageSignedUrlIssuer`) and can be processed by the background AI worker. `customer_document_objects` continues to drive deletion and durable cleanup/outbox handling.

8. **Replacement before submission (Owner decision 2026-12-27):** `POST /v1/documents/upload` with `x-document-id` calls `service_customer_replace_document_version`; old versions and their storage objects are removed so only the final copy remains. Open document-request items referencing old versions are re-pointed to the new version and refreshed. After the application is submitted (`applications.status='submitted'` or a submitted attempt), replacement is rejected with conflict (`document_locked_after_submission`). The portal Documents page exposes a “Replace file” action per active document.

## Tests

- `apps/api/src/documents/upload-service.test.ts` (route + validation/consent/cleanup/storage failure/replacement cases).
- `apps/web/src/portal/vault-api.test.ts` (API-mediated client, no Storage call).
- `supabase/tests/api_document_upload_service.sql` (service RPC auth/consent/cross-customer checks).
- `supabase/tests/personal_vault_consent.sql` (personal-vault organization seed/RPC privilege, fresh customer grant without shop link, non-storage purpose denial, service registration, revocation).
- `supabase/tests/document_replace_before_submit.sql` (pre-submit replace deletes old clean object index/versions, re-points request item, queues new scan, and blocks after application submission).
- Background E2E `apps/worker/src/ai/pipeline-e2e.test.ts` exercises upload → quarantine → clean scan promotion → background AI.

## Remaining actions

- Apply `20261215540000` locally/hosted only after separate approval and set `VITE_API_BASE_URL` in deployed web environment.
- Azure Blob containers/buckets must be provisioned with private access before enabling `DOCUMENT_STORAGE_PROVIDER=azure`; no cloud resources were created.
