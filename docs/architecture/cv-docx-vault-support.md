# CV & Word (.docx) Vault Support

**Status:** Implemented and applied to hosted `rpxyaemdmcxwszulzhuw` on 2026-12-28 (`20261215670000_document_cv_docx_support.sql`).

## What changed

- New vault category **`cv`** ("CV / Résumé") for customer uploads, document requests and integration document requirements.
- Microsoft Word **`.docx`** support (`application/vnd.openxmlformats-officedocument.wordprocessingml.document`) in addition to PDF/JPEG/PNG:
  - Vault upload UI (`/portal/documents`, document-request upload) shows **CV / Résumé** first in the category list and accepts `.docx`; client resolves the MIME type from the file extension when the browser leaves `File.type` empty.
  - API upload (`POST /v1/documents/upload`) accepts `.docx` up to 50 MB. It verifies the payload is a real Office Open XML archive containing a bounded `word/document.xml` part (arbitrary ZIP files are rejected), uploads to quarantine, and registers via the existing service RPC. Legacy binary `.doc` (`application/msword`) remains unsupported; save as `.docx` or PDF.
  - DB constraints/buckets/functions allow `cv` + `.docx`. `document_scan_claim_job` gives clean objects a `.docx` path.
  - AI worker (`ai_extract`) reads `.docx` from the clean vault and extracts text (paragraphs/tabs/line breaks/XML entities) from `word/document.xml` only — no macros, no HTML, no external fetch. It sends that text to the existing ZDR OpenRouter mapping step under the customer's `ai_extraction` / `ai_form_filling` consents; no vision OCR is needed for text `.docx`.
  - Staff/worker document download checks accept `.docx` so a CV can also be uploaded by the browser worker for forms that declare a file field.
  - Discovery agent now suggests a document requirement with category `cv` when page text mentions CV/résumé/curriculum vitae.
- Shared helper `packages/shared/src/office.ts` (`isDocxDocument`, `extractDocxText`, `WORD_DOCX_MIME`) using `fflate`; unit tests cover extraction and rejection of arbitrary ZIPs.
- **CV as a source for missing profile fields:** gap analysis treats a clean, active, unexpired, reusable vault document in category `cv` as a fallback for missing field requirements: such field gaps are recorded as `needs_review` with reason `available_from_cv` (not customer-requestable), so the job proceeds to AI filling. `aiFill.prepare` always includes clean `cv` vault document versions in the AI extraction inputs even when the integration spec has no document requirement. The AI extracts name/email/phone (etc.) from the CV text into `application_fields` (`source = ai`); the normal customer/operator approval gate still applies. If the CV lacks a required value, AI mapping returns `needsInput` and the job pauses for clarification rather than inventing it.

## API / UI flow for CVs

1. Customer opens `/portal/documents` → **Upload a document** → category **CV / Résumé** → selects `.pdf` or `.docx` (also JPEG/PNG).
2. API stores the file in quarantine; Vault worker (ClamAV) promotes it to the clean vault.
3. When an application's requirement set includes a `cv` document requirement, the AI worker receives only that clean document version, extracts its text, and maps fields into the application snapshot.
4. Generic field-only forms (for example the HTTPBin trial) also include the clean `cv` vault document as an AI source for missing field requirements, so email/mobile/name can come from the CV text; values already saved in the portal profile are sent too, and AI mapping chooses the best supporting source. The CV is not added to the browser submission bundle unless a document requirement/file field exists.

## Migration `20261215670000_document_cv_docx_support.sql`

- Updates category/mime check constraints on `customer_documents`, `customer_document_versions`, `requirement_items`, `document_request_items`.
- Updates storage bucket `allowed_mime_types` for `customer-document-quarantine` and `customer-document-vault`.
- Replaces `customer_register_document_version`, `staff_register_document_version` and `document_scan_claim_job` with `cv` + `.docx` support (50 MB for PDF/Word, 30 MB for images).

## Verification

- Local disposable PostgreSQL 17: all 64 migrations applied cleanly; new rollback suite `supabase/tests/document_cv_docx.sql` passes (CV `.docx` via `service_customer_register_document_version`, scan job enqueued, `.doc`/unknown category rejected). Existing document vault/upload/scan/requirements SQL suites also pass (remaining local failures are Supabase-stub differences in unrelated approval/RLS tests).
- Shared tests 118/118; API tests 287/287; worker tests 408 passed / 7 skipped (includes new `.docx` extraction + CV classification tests); targeted portal tests 37/37.
- Hosted dry-run + approved apply: `supabase db push --linked --yes` applied `20261215670000`; migration list shows remote = local through `20261215670000`; both storage buckets report the `.docx` MIME type (50 MB limit).

## Related customer setup (hosted data, 2026-12-28)

- Linked existing customer `rajshahi.jibon@gmail.com` (`e8429e1e-1b2f-4ff3-b493-2de229be02fd`) to org FormPilot (`3852fa9d-ba6a-4a2c-b4ac-d1edc379fbe2`) via new shop **FormPilot Main Branch** (`122eed8a-4ced-4a85-a0f5-49f4999e2019`), active `shop_customer_links` (`FP-0001`) and active no-expiry `shop_access_grants` with `profile.read`, `profile.write`, `documents.read`, `documents.write`, `applications.manage`. Verified `automation_staff_can_manage_customer` returns `true` for the owner.
- HTTPBin integration revision **v3** (`1e109407-f8f9-45a6-b8b0-01f75c208002`, approved/enabled/gate allowed) now uses portal profile semantic keys `full_name` / `phone` / `email` mapped to `input[name="custname"]` / `input[name="custtel"]` / `input[name="custemail"]`. This makes gap analysis match the customer's saved portal profile fields while browser selectors stay unchanged.
- Consent honesty: no consent rows were inserted on the customer's behalf. After linking, the customer's `/portal/access` page shows the active shop grant and the AI/extraction/external-submission consent cards; the customer must click **Grant consent** themselves. Current org consents for this customer remain only the pre-existing personal-vault `document_storage` consent until then.

## Generic missing-document flow (any document type)

- **Any document category:** migration `20261215690000_custom_document_categories.sql` (applied to hosted `rpxyaemdmcxwszulzhuw` after explicit approval) replaces the fixed category allowlists with `^[a-z][a-z0-9_]{0,63}$` on `customer_documents`, `requirement_items` and `document_request_items`, and updates `customer_register_document_version` / `staff_register_document_version`. Built-in categories (`passport`, `id_card`, `proof_of_address`, `cv`, `other`) remain; custom keys such as `trade_license`, `tin_certificate`, `bank_statement` work through vault upload, gap analysis, document requests and integration specs (`document|trade_license|trade_license|Trade License`).
- Shared validation uses `isVaultDocumentCategory` / `requireVaultDocumentCategory` instead of a fixed enum; API upload accepts any valid category key; portal/request UI humanizes unknown keys (e.g. `trade_license` → "Trade License") and document-request API accepts arbitrary valid keys.
- Missing any required document in the vault → job `awaiting_documents` + `document_request` → `/app/autopilot` **Create upload link** issues the 30-minute unlimited token URL. The card now renders a scannable **SVG QR code** (`uqr` package, no external image service) next to the link; customer scans/opens the link, signs in to the portal, uploads the requested document (category and label come from the requirement), ClamAV scans/promotes, request becomes ready, and the job auto-resumes for AI extraction → approval → submit.
- The document request page accepts PDF/JPEG/PNG and Word `.docx` uploads when the requirement's `accepted_mime_types` allow them (the default requirement MIME list now includes `.docx`).

## Staff workspace: linked customers list

- Migration `20261215680000_staff_list_linked_customers.sql` (applied to hosted `rpxyaemdmcxwszulzhuw` after explicit approval) adds `public.staff_list_linked_customers()` (security definer, `stable`). It returns customers linked to the staff member's organization with an active unexpired grant containing `profile.read`, along with latest profile display name/email/phone fields, shop name/local number, link time, grant id and purposes. Owner/admin see all linked customers; operators see only customers assigned to them (`customer_assignments`); reviewers get `staff_role_not_permitted`; pending-deletion customers are excluded; other organizations' links/grants never appear.
- StaffApp `/app/customers` now shows a **Linked customers** card above Customer assignments with each customer's ID, profile name/email/phone, shop/local number, access purposes and a **Copy customer ID** button (clipboard API). `/app/autopilot`'s New autopilot job card also shows a **Choose a linked customer** dropdown that fills the Customer ID field.
- `loadStaffWorkspace` calls the RPC only for owner/admin/operator roles and maps the result into `workspace.customers`.
- Synthetic E2E/trial customer grants were retired (status `revoked`, links `closed`, no deletions) so the list shows only the genuine linked customer; synthetic evidence/audit rows remain.
- Verification: local disposable PostgreSQL applied 65/65 migrations and `supabase/tests/staff_list_linked_customers.sql` passed (owner, assigned/unassigned operator, reviewer denial, cross-org isolation); StaffApp tests 29/29; web typecheck/build pass; hosted RPC verified to return only `Shojib Ahmed` (`e8429e1e-1b2f-4ff3-b493-2de229be02fd`).
