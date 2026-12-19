# OpenRouter Provider Verification (External AI Processing)

**Status:** Engineering verification completed 2026-12-20. **Not legal advice and not a production activation approval.** Production customer-document processing remains gated on the unresolved owner/legal items in Section 6.

**Trigger:** Owner authorized model-based OCR/extraction via OpenRouter model `deepseek/deepseek-v4.1-flash-1214` on 2026-12-20, subject to nine conditions (no local OCR, provider terms/DPA/retention verification, no training unless permitted and disclosed, cross-border AI consent notice, data minimization, no secret/content logging, per-run provider/model/purpose/consent/policy audit, separate legal/provider/customer approvals).

**Verified sources (public pages accessed 2026-12-20):**

- OpenRouter Terms of Service: https://openrouter.ai/terms
- OpenRouter Privacy Policy (last updated 2026-12-02): https://openrouter.ai/privacy
- OpenRouter Data Processing Agreement (PDF, published/updated 2026-12-02): https://openrouter.ai/data-processing-agreement (also linked in Terms §10.2)
- OpenRouter Data Collection guide: https://openrouter.ai/docs/guides/privacy/data-collection
- OpenRouter Provider Logging guide: https://openrouter.ai/docs/guides/privacy/provider-logging
- OpenRouter Zero Data Retention guide: https://openrouter.ai/docs/guides/features/zdr
- OpenRouter provider routing / data policy filtering: https://openrouter.ai/docs/guides/routing/provider-selection
- OpenRouter model endpoints API: https://openrouter.ai/api/v1/models/deepseek/deepseek-v4.1-flash-1214/endpoints
- OpenRouter ZDR endpoint registry API: https://openrouter.ai/api/v1/endpoints/zdr
- DeepSeek Open Platform Terms of Service (effective 2026-04-29): https://cdn.deepseek.com/policies/en-US/deepseek-open-platform-terms-of-service.html
- DeepSeek Privacy Policy (last updated 2026-02-10): https://cdn.deepseek.com/policies/en-US/deepseek-privacy-policy.html

## 1. Model capability and endpoint routing

- Requested model `deepseek/deepseek-v4.1-flash-1214` reports architecture modality `text+image->text` with input modalities `text` and `image`, so it can be used for model-based OCR/vision extraction of scanned PDF pages and JPEG/PNG documents without local OCR.
- The public model endpoint response listed **62 endpoints**. Cross-checking against the public ZDR registry showed **55 endpoints designated ZDR** and **7 not ZDR**, including the first-party **DeepSeek (`deepseek`) endpoint, which is not ZDR**.
- OpenRouter provider routing supports per-request `provider.zdr: true` and `provider.data_collection: "deny"` (`https://openrouter.ai/docs/guides/routing/provider-selection`). Requests with no matching compliant endpoint fail rather than silently falling back.
- **Implemented control:** `apps/api/src/ai/openrouter-provider.ts` now sends `provider: { zdr: true, data_collection: "deny" }` on every completion request. Non-ZDR endpoints (including DeepSeek direct) are excluded.
- **Important caveat:** this excludes non-ZDR endpoints at request time, but it does **not** verify the owner's OpenRouter dashboard privacy settings. The owner should also set the account to **ZDR only** (excluding Safety Retention endpoints if required) and keep private prompt/completion logging and the optional input/output-use opt-in **off**.

## 2. OpenRouter terms, privacy, and DPA findings

- OpenRouter's Terms incorporate the DPA by reference for organizations/commercial use (Terms §10.2). The DPA describes OpenRouter as processor/sub-processor, includes SCCs/UK Addendum transfer mechanisms, and commits to Zero Data Retention for API payloads unless the customer opts into prompt/chat logging, subject to legal/malicious-use exceptions and optional Temporary Output Storage.
- OpenRouter's DPA §2(d)(ii) states that ZDR-only routing relies on the AI model provider's published/represented "no retention and no training" policy and **is not a guarantee of model provider compliance**.
- OpenRouter Privacy Policy states image/audio/video inputs are transmitted to the model provider and not persisted beyond routing time except for abuse/security/billing/legal needs.
- OpenRouter Data Collection documentation states:
  - Prompts/responses are not stored by OpenRouter by default unless opted into Private Input & Output Logging or product-improvement use (1% discount opt-in), or flagged as potential CSAM (which is screened in flight for all traffic, including ZDR, and may be retained for review/reporting/legal preservation).
  - Request metadata (timestamps, model, token counts, latency) is retained for reporting.
  - Anonymous input categorization may sample prompts; OpenRouter states categorization is anonymous/unlinked and performed with a zero-data-retention policy.
- OpenRouter Provider Logging documentation classifies endpoints as ZDR, Safety Retention (may retain for abuse prevention, no training), or Retention and Training. ZDR endpoints do not routinely store prompts/responses.

## 3. Model/underlying provider policy findings

- DeepSeek's own Open Platform Terms (effective 2026-04-29) are silent on whether API inputs/outputs are retained or used for training. They require developers to obtain end-user consent/notice and assume controller obligations, place liability on the developer, and are governed by PRC law. DeepSeek's Privacy Policy states personal data may be processed/stored in the People's Republic of China and describes broad service-improvement/training purposes.
- Because the first-party DeepSeek endpoint is **not ZDR**, the implemented `zdr: true` + `data_collection: "deny"` routing must exclude it. However, the ZDR-eligible endpoints for this model are operated by third-party inference providers (for example Together, Fireworks, Cloudflare, DeepInfra, DigitalOcean, BaseTen, Inception/Inceptron, etc., subject to the live ZDR registry) whose own subprocessor terms and locations must be reviewed.
- **Residual risk:** OpenRouter's ZDR list is based on provider representations and can change. Re-verify the endpoint/ZDR list before enabling production traffic and periodically afterward. If the configured model loses all ZDR endpoints, requests fail closed.

## 4. Engineering controls implemented for conditions 3, 5, 6, 7

- **Model-based OCR only:** Embedded PDF text layer is read with `pdfjs-dist`; scanned PDFs are rasterized and sent as page images to the multimodal model. JPEG/PNG documents are sent as images to the model. No local OCR engine is used.
- **Data minimization:** Only authorized clean-scanned documents for the job/customer are loaded. Prompts contain only the target field schema and document text/page images; raw provider responses are not logged or stored in audit rows. Audit rows store SHA-256 references/hashes, provider/model/prompt version, purpose, status, token/cost/latency, consent ID, and policy version via `ai_run_record`.
- **Consent & policy versioning:** `DocumentExtractionService` checks `consent_check` for `ai_extraction`/`ai_form_filling` before provider calls and records `consent_id`/`policy_version_id`. New versioned consent policies include an explicit external-AI/cross-border notice (see migration `20261215490000_ai_consent_policies_external_provider.sql`).
- **Secret handling:** Server-side `OPENROUTER_API_KEY` only; never logged/returned; status route exposes only provider/model/enabled/timeout/prompt version.
- **Output validation:** Provider JSON is schema-validated, untrusted-content-framed, confidence-filtered, and rejected if it references unauthorized document IDs.
- **No training:** Request-level ZDR + data-collection deny routing implemented; dashboard ZDR-only setting remains an owner action.
- **Customer notice/consent UI:** versioned policies in migration `20261215490000_ai_consent_policies_external_provider.sql`; customer portal Access page displays the full notice and allows grant/revoke via `customer_consent_grant`/`customer_consent_revoke`.

## 5. Verification performed

| Check | Evidence | Status |
|---|---|---|
| OpenRouter Terms/Privacy/DPA pages retrieved and reviewed | Sources listed above | Done (2026-12-20) |
| Provider logging/ZDR docs reviewed | Sources listed above | Done (2026-12-20) |
| Model modality/endpoints/ZDR cross-check | Public API: 62 endpoints, 55 ZDR, 1st-party DeepSeek non-ZDR | Done (2026-12-20) |
| Request-level ZDR + data_collection deny implemented | `openrouter-provider.ts`, tests | Done |
| Real OpenRouter smoke (synthetic text) | `pnpm smoke:openrouter` — ok, `deepseek/deepseek-v4.1-flash-1214`, 2500ms, 189 tokens | Passed 2026-12-20 (after ZDR/data_collection deny routing) |
| Real model OCR smoke (synthetic rendered document image) | `pnpm smoke:openrouter:vision` — `syntheticExtractionMatched: true`, 1548ms, 1103 tokens | Passed 2026-12-20 |
| Dashboard ZDR-only/prompt-logging-off setting | Owner OpenRouter workspace | **Owner action required** |
| DPA/legal review & cross-border assessment | Legal/owner | **Unresolved** |

## 6. Unresolved legal/contractual/security requirements before production activation

1. **Owner/legal acceptance of OpenRouter Terms + DPA and subprocessor framework.** The DPA is incorporated by reference; confirm contract entity, governing law, SCC/UK Addendum applicability, and whether enterprise/EU in-region routing or a signed DPA is needed.
2. **Underlying provider determination.** ZDR routing may select among third-party inference providers. Obtain/document the current ZDR-eligible subprocessor list and their data locations/retention/no-training commitments; decide whether to pin allowed providers in OpenRouter routing (e.g. explicit `only`/`order`) or restrict to providers with reviewed policies.
3. **Cross-border transfer & customer notice.** Finalize customer-facing privacy/consent notices naming external AI processing, provider/model, purposes, countries/regions, retention, and rights. Update DPIA/records of processing if required. Current notice text is a good-faith engineering draft, not legal sign-off.
4. **Dashboard controls.** Before production, set OpenRouter workspace privacy to ZDR only (or owner-approved equivalent), disable private input/output logging and product-improvement input use, confirm data policy filtering, and capture evidence/screenshot/hash of settings.
5. **Retention/legal preservation exception.** Confirm acceptance of CSAM/abuse/legal retention exceptions and Temporary Output Storage behavior, and reflect in privacy notice.
6. **Consent legal basis.** Legal review must confirm whether consent or another basis applies per jurisdiction; consent must remain purpose-specific and revocable.
7. **Production deployment/network controls.** Ensure API/worker egress, Key Vault secret injection, log redaction, and no document content in Application Insights/Container Apps logs.
8. **Re-verification cadence.** Re-check OpenRouter/provider policies and ZDR endpoint availability before launch and on a scheduled basis; break-glass disable `AI_PROVIDER_ENABLED` if policies change.

**Conclusion:** Engineering-side provider verification is complete enough to continue local synthetic testing and to prepare production activation. Production customer-document processing should remain disabled until the unresolved legal/contractual/dashboard items above are closed and the owner explicitly activates the affected workflow.
