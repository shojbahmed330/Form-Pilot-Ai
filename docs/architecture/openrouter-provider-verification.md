# OpenRouter Provider, Privacy and Compliance Verification

**Last verified:** 2026-12-20 (live official-source + API verification; see `openrouter-policy-evidence-2026-12-20.json`).
**Status:** Engineering verification completed; **real customer-document processing is not yet operational** because specific account/dashboard and contractual controls are not satisfied (listed in Section 9). No real customer or family document was sent during this verification; no raw prompt/completion/API key is stored in this report. This report is engineering/security evidence, not legal advice.

**Required request configuration (unchanged and enforced in API + worker code):**
`provider: { zdr: true, data_collection: "deny" }` — optionally narrowed with owner-reviewed `provider.only` via `AI_PROVIDER_ALLOWED_PROVIDERS`.

---

## 1. Official sources verified (accessed 2026-12-20)

- Terms of Service (last updated 2026-08-31): https://openrouter.ai/terms
- Privacy Policy (last updated 2026-12-02): https://openrouter.ai/privacy
- Data Processing Agreement (last updated 2026-12-02, **effective 2027-01-10**): https://openrouter.ai/data-processing-agreement
- ZDR guide: https://openrouter.ai/docs/guides/features/zdr
- Data Collection guide: https://openrouter.ai/docs/guides/privacy/data-collection
- Provider Logging guide: https://openrouter.ai/docs/guides/privacy/provider-logging
- Input & Output Logging guide: https://openrouter.ai/docs/guides/features/input-output-logging
- Provider routing (`provider.zdr`, `data_collection`, `only`, `order`, fallbacks): https://openrouter.ai/docs/guides/routing/provider-selection
- Guardrails / workspace default guardrail API: https://openrouter.ai/docs/guides/features/guardrails and https://openrouter.ai/docs/api/api-reference/guardrails/create-a-guardrail
- Management API keys / restricted routes: https://openrouter.ai/docs/guides/overview/auth/management-api-keys
- In-Region Routing (Business/Enterprise): https://openrouter.ai/docs/guides/features/in-region-routing
- Router metadata: https://openrouter.ai/docs/guides/routing/routers/router-metadata
- Trust Center (SOC 2 Type 2; DPA/subprocessor document links): https://trust.openrouter.ai/
- Live public API checks:
  - Models: `GET https://openrouter.ai/api/v1/models`
  - Model endpoints: `GET https://openrouter.ai/api/v1/models/deepseek/deepseek-v4.1-flash-1214/endpoints`
  - ZDR endpoint registry: `GET https://openrouter.ai/api/v1/endpoints/zdr`
  - Providers registry (HQ/datacenters/terms/privacy): `GET https://openrouter.ai/api/v1/providers`
  - Key/account policy: `GET https://openrouter.ai/api/v1/key` (server-side key only; output sanitized)

Local verification command added: `pnpm verify:openrouter-policy` (`apps/api/src/ai/openrouter-policy-verify.ts`) — prints a sanitized evidence report and exits non-zero while blockers remain. Evidence output: `docs/architecture/openrouter-policy-evidence-2026-12-20.json`.

## 2. Model capability, endpoint routing and live ZDR status

Verified live on 2026-12-20:

- Configured model `deepseek/deepseek-v4.1-flash-1214` exists (canonical slug `deepseek/deepseek-v4.1-flash-20261214`) and reports modality `text+image->text` with input modalities `text` and `image` — suitable for model-based OCR/vision extraction with no local OCR engine.
- Model endpoint registry returned **62 endpoints**:
  - **55 strict ZDR endpoints** cross-matched to `/api/v1/endpoints/zdr` with `safety_retention: false`;
  - **0 Safety Retention endpoints** for this model at verification time;
  - **7 non-ZDR endpoints**: Alibaba, Chutes, DeepSeek (first-party), Hyperbolic, SiliconFlow, StepFun, StreamLake.
- Request-level `provider.zdr: true` excludes non-ZDR endpoints (including first-party DeepSeek) and fails closed if no eligible endpoint remains. `provider.data_collection: "deny"` restricts to providers that do not collect/store training data.
- **Critical ZDR nuance verified from official docs:** request-level `zdr: true` only routes to ZDR endpoints **plus Safety Retention endpoints if account/guardrail settings allow them**. Self-serve accounts default to **Allow Safety Retention**; only account/guardrail **ZDR only** excludes Safety Retention endpoints. Current model has 0 Safety Retention endpoints, but future provider additions could become eligible unless account/workspace ZDR-only is enabled. This requires account/guardrail configuration (Section 7).
- **ZDR registry meaning:** OpenRouter's DPA §2(d)(ii) explicitly states that ZDR-only routing relies on Model Providers' published/represented "no retention and no training" policy and **is not a guarantee of model provider compliance**. The ZDR list is dynamic and must be re-verified before activation and periodically.
- **Optional provider allowlist implemented:** `AI_PROVIDER_ALLOWED_PROVIDERS` (comma-separated provider slugs) adds `provider.only` to requests in both API (`openrouter-provider.ts`) and worker (`openrouter-vision.ts`), while retaining mandatory `{ zdr: true, data_collection: "deny" }`. `pnpm verify:openrouter-policy` checks configured allowlist providers each have a strict-ZDR endpoint for the model.

## 3. DPA availability and status

- **Available:** OpenRouter publishes a Data Processing Agreement at `/data-processing-agreement`; Terms §10.2 incorporates the DPA by reference for organizations/commercial, for-profit use.
- **Version/effective date:** Last updated 2026-12-02; **effective 2027-01-10** (published version updates automatically; continued use after effective date constitutes acceptance; material adverse updates require ≥30 days email notice). Owner/legal should record which version applies at deployment.
- **Roles:** OpenRouter acts as Processor (or sub-processor where Customer is a processor for its end customers) for API Payloads; OpenRouter is an independent Controller for Transaction Data (account/billing/usage metadata). API Payloads include prompts, inputs, outputs, messages, files, attachments, embeddings and content; Transaction Data excludes API payload content.
- **AI Model Providers:** An AI Model Provider is a Subprocessor when engaged by OpenRouter/selected through the Service (Customer selection/authorization is documented instruction and specific subprocessor authorization). OpenRouter's liability for AI Model Provider processing is substantially limited where the provider is not a Subprocessor or where processing results from Customer routing/account configuration. DPA §5(b) general subprocessor list references Trust Center; AI Model Provider locations reference `openrouter.ai/providers`.
- **Transfer mechanisms:** EEA SCC Module 2 (Controller→Processor) / Module 3 (Processor→Processor), UK Addendum, Swiss modifications; governing law Ireland/Dublin courts for SCCs; DPA liability subject to Terms limitation; annual audit right; government-access request notification commitments; security incident notification without undue delay; SOC 2 Type 2 listed on Trust Center.
- **Joint controller / end customers:** Requires Customer to have written agreements/authorizations with Customer Controllers and pass notices; Customer is sole point of contact.
- **Account-type gap:** `/api/v1/key` shows `organization_id` absent (`organizationPresent=false`), `workspace_id` present, `is_management_key=false`. DPA scope says it covers the **OpenRouter organization account** identified when executing/accepting the DPA and all workspaces in that organization. The current personal/individual key's organization DPA coverage is therefore not confirmed; create/use an organization account and explicitly accept/record the DPA (or obtain written confirmation/Enterprise agreement) before real customer documents.

## 4. Sensitive Data and Prohibited Data (critical compliance finding)

The DPA defines **Sensitive Data** to include passport numbers, driver's license numbers, tax IDs, financial/health/biometric data and similar identifiers; **Prohibited Data** includes genetic data and **biometric data used to identify a natural person**, PHI without BAA, full payment card data, passwords/security codes.

- **Passport/ID numbers and personal data in documents are Sensitive Data.** DPA §2(f) allows Sensitive Data in API Payloads **only if for each applicable request**:
  1. ZDR-only routing is enabled;
  2. Customer has not opted into prompt/chat logging;
  3. **Temporary Output Storage is disabled**;
  4. no web search feature, plugin, or tool is enabled;
  5. Customer has provided all notices, obtained all consents and established all legal bases required under Data Protection Laws, including cross-border transfer to selected AI Model Providers.
- **Biometric face images are a potential Prohibited Data issue.** ID cards/passports commonly include a face photograph; if transmitted as document images, that could be considered biometric data used to identify a natural person, which DPA §2(f) prohibits submitting. Our model vision pipeline currently sends full document/page images. **Exact issue:** standard DPA does not grant a blanket right to submit facial/biometric images. **Compliant alternatives:** (a) locally crop/redact the face-photo region before rasterizing/sending, and record the redaction control; (b) restrict real-document OCR to text-layer PDFs or documents without facial images until control is implemented; (c) obtain a written Enterprise/contractual exception or use a provider/architecture approved for biometric data. Do not submit real ID images until this control is implemented/approved. `OPENROUTER_BIOMETRIC_DATA_CONTROL=true` attestation and family-doc gate block this by default.
- **Our code:** No web search/plugins/tools are enabled in API/worker provider requests; prompts contain only target field schema and document content; raw provider responses are not logged/stored in audit (hash/metadata only); consent policies include external-AI/cross-border notice. Dashboard TTS/logging settings remain owner-controlled.

## 5. Prompt logging, request/response retention and data sharing

Verified from current docs and DPA:

- **Default:** OpenRouter does not store prompts/responses unless Customer opts into **Private Input & Output Logging** (Observability settings, off by default, stored in isolated US GCS for minimum 3 months unless deletion requested) or **OpenRouter Use of Inputs/Outputs** (Privacy settings, 1% discount, off by default, may use content to improve product). Our code never opts in; current `/api/v1/key` report shows `paid_model_training_disabled=true`.
- **ZDR:** no routine storage of prompts/responses after processing, with exceptions: CSAM screening (effective 2026-10-27 screens all inference including ZDR; flagged content may be retained for human review/reporting/legal preservation), legal/malicious-use exceptions, optional **Temporary Output Storage** up to 48 hours (must be disabled for Sensitive Data; configurable in account/API; not verified from key endpoint), implicit in-memory provider caching allowed by OpenRouter, and web-search/plugin/tool content excluded from ZDR (not used by us).
- **Transaction metadata:** timestamps, IP, model/provider selected, token counts, latency, usage retained as Controller Transaction Data for reporting/ranking; our audit records store our own hashes/IDs/provider/model/token/latency/consent.
- **Anonymous input categorization:** OpenRouter samples a small number of prompts for rankings/categorization; if not opted into input/output use, stored anonymously/unlinked and performed by a zero-data-retention model. This sampling is not suppressible via a request parameter.
- **Evidence logging control:** Dashboard access requires sign-in (browser currently unauthenticated), and current key is not a management key (`GET /api/v1/guardrails`, `/workspaces`, `/organization` return 401). Therefore Input & Output Logging off and Temporary Output Storage disabled are **not independently verified**; owner must confirm via dashboard and attest env flags.

## 6. Underlying model provider data handling and `data_collection: "deny"`

- Selected model is open-weight DeepSeek V4.1 Flash (`deepseek-ai/DeepSeek-V4.1-Flash-1214`); first-party DeepSeek endpoint is **not ZDR** and is excluded by `zdr: true`.
- The 55 strict-ZDR endpoints are operated by **36 third-party providers** (live providers registry): Anyscale, BaseTen, Cloudflare, Cohere, CoreWeave, Crusoe, DeepInfra, DekaLLM, DigitalOcean, Doubleword, Featherless, Fireworks, Inceptron, Inferact vLLM, InferenceNet, Inworld, Ionstream, Makora, Modal, ModelRun, Morph, Parasail, Pareto Inference, Particle AI, Pearl Research, Perplexity, PrimaLabs, PrimeIntellect, Reka, Relace, River, Sail Research, Tenstorrent, Together, Venice, Wafer. Headquarters/datacenters include US, EU, UK, Canada, Israel, India, Japan, Australia, Thailand, Singapore, South Korea and others (exact list per provider is in the evidence JSON).
- `data_collection: "deny"` documentation: `allow` permits providers that store non-transiently and may train; `deny` uses only providers that do not collect user data. OpenRouter also documents provider-level logging policies and `Unknown` provisional states treated conservatively for ZDR. This setting does **not** replace ZDR-only account/guardrail setting, dashboard logging/TTS controls, or per-provider terms review.
- **Residual risk:** ZDR list reflects provider representations, not verified behavior; DPA explicitly limits OpenRouter liability for model provider processing; provider terms/privacy policies vary. **Recommendation:** approve a small provider allowlist via `AI_PROVIDER_ALLOWED_PROVIDERS` after reviewing those providers' terms/DPA/locations, and/or use OpenRouter Enterprise with contractual commitments/in-region routing. Current default (no allowlist) can route to any of the 55 strict-ZDR endpoints.

## 7. Dashboard/account settings — actual evidence and required actions

Observed from `GET /api/v1/key` on 2026-12-20 (sanitized):
`is_management_key=false`, `is_free_tier=false`, `allowed_data_regions=["global"]`, `organization_id` absent, `workspace_id` present, `data_policy={ zdr_required: {anthropic:false,openai:false,google:false,xai:false,other:false}, paid_model_training_disabled:true, free_model_training_disabled:false }`.

**Blockers currently reported by `pnpm verify:openrouter-policy`:**
- `account_zdr_only_enforced_for_other_models` — enable **ZDR only** for All other models (and other groups as applicable) in OpenRouter Settings → Privacy or via a workspace default guardrail (`enforce_zdr_other=true`, `allow_safety_retention_other=false`, `allow_safety_retention_google=false`).
- `free_model_training_disabled` — disable free-model training in Privacy settings.
- `organization_account_dpa_confirmed` — create/use an organization account, confirm DPA coverage/effective version 2027-01-10; `organization_id` absent currently.
- `temporary_output_storage_disabled` — disable Temporary Output Storage (dashboard/account setting) and attest `OPENROUTER_TEMPORARY_OUTPUT_STORAGE_DISABLED=true`.
- `input_output_logging_disabled` — confirm Private Input & Output Logging is off / key excluded in Observability and attest `OPENROUTER_INPUT_OUTPUT_LOGGING_DISABLED=true`.
- `sensitive_data_legal_basis_confirmed` — notices/consents/legal basis for Sensitive Data/cross-border; attest `OPENROUTER_SENSITIVE_DATA_CONSENT_LEGAL_OK=true`.
- `biometric_prohibited_data_controlled` — implement/approve face-photo redaction or restrict to non-biometric documents; attest `OPENROUTER_BIOMETRIC_DATA_CONTROL=true`.
- `zdr_provider_policies_reviewed` — document review of allowed ZDR providers (and set `AI_PROVIDER_ALLOWED_PROVIDERS` if pinning); attest `OPENROUTER_ZDR_PROVIDER_POLICIES_REVIEWED=true`.

Dashboard evidence cannot be captured programmatically with a non-management key; owner should capture screenshot/hash of OpenRouter Privacy and Observability settings, or create a read/write management key (not the inference key) so the workspace default guardrail can be configured/verified via Management API. Guardrails alone do not replace account-level temporary output storage/logging settings unless documented; do not send customer docs until all checks pass.

## 8. International data transfers and cross-border processing (Bangladesh platform)

- OpenRouter, Inc. is US-based (New York); global API endpoint processes API payloads in US/OpenRouter infrastructure and routes to model providers in multiple countries (see provider datacenter/HQ list in evidence JSON). Account/operational records may be processed/stored outside regional boundaries.
- DPA provides EEA SCCs (Modules 2/3), UK Addendum and Swiss modifications; OpenRouter's Privacy Policy cites adequacy/SCCs for EEA/UK transfers. There is no Bangladesh/Asia in-region routing option; EU (`eu.openrouter.ai`) and US (`us.openrouter.ai`) in-region routing is available on **Business/Enterprise plans only** (not current plan).
- For a platform operated from Bangladesh serving global customers: complete a cross-border transfer assessment/DPIA, update customer privacy/consent notice to name OpenRouter, the model (`DeepSeek V4.1 Flash 1214`), provider categories/locations (US/global third-party inference providers), purposes, retention/ZDR and CSAM/legal exceptions, and rights; document Bangladesh legal basis/notice requirements and any customer-jurisdiction requirements (e.g., GDPR SCCs referenced in DPA). This is not legal advice; owner/legal sign-off is required. Current consent notice is an engineering draft and should be updated for the live provider list/settings.

## 9. Remaining requirements and compliant alternatives

| Requirement | Status | Exact issue / compliant alternative |
|---|---|---|
| Latest Terms/Privacy/DPA/ZDR/provider rules reviewed | **Completed** (2026-12-20 live; sources above) | DPA effective 2027-01-10; owner/legal should accept/record version. |
| Model supports multimodal OCR + strict ZDR endpoints exist | **Completed** (62 endpoints; 55 strict ZDR; 7 non-ZDR excluded; 0 Safety Retention today) | Re-verify live before launch and periodically; `pnpm verify:openrouter-policy`. |
| Request config `{ zdr: true, data_collection: "deny" }` enforced | **Completed** (API + worker + tests) | Does not alone guarantee strict Safety Retention exclusion/logging/TTS off. |
| Optional provider allowlist control | **Completed** (`AI_PROVIDER_ALLOWED_PROVIDERS` + verification check) | Owner must choose/review providers; default allows all current strict-ZDR providers. |
| Organization account + DPA coverage | **Waiting for owner action / external provider** | Current key has no organization_id; create/use organization account and confirm DPA acceptance (or Enterprise written agreement). |
| Account ZDR-only + training/logging/TTS settings | **Waiting for owner action** (dashboard sign-in/management key required) | Enable ZDR-only for All other models, disable paid/free training, Input & Output Logging, product-improvement use, Temporary Output Storage; capture evidence or use management key API. |
| Biometric/Prohibited Data control | **Requires owner/security decision + implementation** | Crop/redact face photo locally before vision requests or restrict to non-biometric docs; or obtain written OpenRouter Enterprise exception; do not send ID face images until resolved. |
| Sensitive Data legal basis/notices/cross-border | **Requires owner/legal approval** | DPA §2(f) conditions and updated customer notice/DPIA; consent/legal basis per jurisdiction; EEA/UK SCCs flow-down. |
| Underlying ZDR provider policies/locations | **Waiting for owner/legal review** | Review chosen providers' terms/DPA/locations; pin allowlist; consider Enterprise EU/US in-region routing if residency required. |
| Real family-document testing/production activation | **Blocked by gate flags/owner action** | `real-family-document-gate.ts` now also requires DPA, TTS, logging, Sensitive Data legal basis, biometric control and provider-review attestations; no real docs sent. |

**Conclusion:** Engineering/privacy verification is complete and evidence-backed; real OpenRouter customer-document processing is **not yet operational** because account-level organization/DPA, dashboard privacy controls, biometric control and owner/legal attestations are not satisfied. `pnpm verify:openrouter-policy` currently exits non-zero with the exact eight blockers above; once those are closed and attested, the same command becomes the pre-activation gate. No customer documents were transmitted.
