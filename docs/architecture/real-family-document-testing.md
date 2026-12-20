# Controlled real family-document testing (Owner Decision #4)

**Status:** Gate implementation + documentation complete; no real family document or real provider call was made by automated tests. Production customer activation remains separate and blocked.

## Approved scope

The owner approved using **actual family documents** only in controlled local/staging development/testing for:
upload, private storage/quarantine, malware scan, OCR/extraction, document classification, mapping, and form-filling validation.

Required conditions (all enforced by existing controls + gate):
- explicit consent from each family member whose document/data is processed; customer portal `document_storage`, `ai_extraction`, and `ai_form_filling` consents must be active for the tenant/customer (consent revocation blocks both API upload and AI worker checkpoints);
- API-mediated upload with MIME/magic-byte/size validation → private quarantine → isolated ClamAV fail-closed scan → clean promotion only after clean result; SHA-256/immutable version/audit/retention/deletion rules unchanged; no public URLs;
- AI provider uses OpenRouter with ZDR-only routing and data-collection denied (`provider: { zdr: true, data_collection: "deny" }`) on every API and worker request; no prompt/completion logging, no product-improvement use; credentials server-side only;
- provider/endpoint privacy policy must be checked before real document calls (ZDR availability/providers/models and dashboard logging-off flags); do not assume endpoints share privacy protections;
- CAPTCHA/OTP/payment/identity/rate-limit/access controls are never bypassed; no automatic external form submission without exact human review/approval;
- documents and tokens are never printed, committed, or written to logs/audit; only local/staging approved storage is used.

## Gate

`apps/api/src/ai/real-family-document-gate.ts` provides `evaluateFamilyDocumentTestReadiness`, `assertFamilyDocumentTestAllowed`, and `parseControlledFamilyDocumentTestEnv`. It fails closed unless all are true:
- `DEPLOY_ENV`/`NODE_ENV` is not production (production always lists `family_document_testing_not_allowed_in_production`);
- `FAMILY_DOC_TEST_ENABLED=true` (owner approval flag);
- `FAMILY_DOC_TEST_CONSENT_CONFIRMED=true` (family consents confirmed in DB);
- `AI_PROVIDER_ENABLED=true`, `AI_PROVIDER_MODEL` set, `AI_PROVIDER_API_KEY`/`OPENROUTER_API_KEY` set, valid HTTPS OpenRouter base URL;
- `AI_PROVIDER_ZDR_VERIFIED=true` (provider/endpoint ZDR policy verified);
- `DOCUMENT_STORAGE_PROVIDER_LOCAL_QUARANTINE_CONFIRMED=true` (private quarantine/storage selected).

The returned scope is always `family_dev_test_only`; `FAMILY_DOC_TEST_MAX_DOCUMENTS` optionally bounds batch size 1–10 (default 5). Tests: `apps/api/src/ai/real-family-document-gate.test.ts`.

## Local procedure

1. Confirm family-member consents and set the gate flags locally (never commit `.env.local`/secrets); keep `DEPLOY_ENV=development`.
2. Run local Supabase migration stack (including the new local-only migrations) and start API, vault scanner worker (`pnpm dev:worker:ai`/vault runtime), AI worker and maintenance worker with worker API mediation configured.
3. Upload synthetic/real family documents via the customer portal (API-mediated upload) and verify scan status transitions pending → clean before processing.
4. Trigger a verification/application job; the AI worker performs OCR/classification/mapping with consent rechecks and audit. Inspect only non-sensitive job/audit state; do not log/export document content.
5. Delete/revoke test data through existing deletion/consent flows when finished and confirm retention/deletion evidence.

## Remaining owner actions

- Owner/legal must complete OpenRouter dashboard ZDR/logging-off verification and any DPA/cross-border/subprocessor review before real provider calls or any production customer activation.
- Hosted apply of local migrations (`20261215520000`–`20261215580000`) and production deployment/provider credentials require separate explicit approval; Azure Free plan constraints still apply.
