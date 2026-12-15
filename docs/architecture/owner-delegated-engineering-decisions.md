# Owner-Delegated Engineering Decisions (2026-12-15)

**Status:** Senior-engineer recommendations recorded as engineering defaults under owner sleep-mode delegation. These are **not** legal approvals, external-site ToS approvals, provider contracts, or production security sign-offs. Steps requiring legal/provider/hosted action remain explicitly blocked/open.

**Scope:** Resolves implementation defaults for OD-01…OD-08 so safe local engineering can proceed step-by-step; any legal/ToS/provider/credential change still needs the owner/legal before production.

| ID | Engineering default | Safety boundary / remaining owner action |
|---|---|---|
| OD-01 Auto-submit authority | Implement policy engine supporting full autopilot only after active customer standing authorization; **default live-external policy remains approval-gated to exact snapshot** (customer approval; assigned reviewer for high-risk) until owner/legal approves unattended live submission. Internal/local mock sites may use full autopilot in tests. | Cannot weaken consent/withdrawal; no automatic submission without configured authorization/approval gate; owner must approve production full-autopilot policy. |
| OD-02 Site discovery/execution | AI discovery produces `draft` Integration Specs and RequirementSets; live execution requires ToS/risk status approved and tenant enablement. Start with allowlisted/approved integrations; broad discovery is allowed for research but never auto-enables live submission. | Per-site ToS/legal review remains owner/legal action. |
| OD-03 Credential/session handling | Default: official API/OAuth/SSO when available; otherwise assisted kiosk/session handoff; no external-site password storage by default. Encrypted credential vault (KMS/envelope) requires separate owner/security approval and threat model. | Do not store/log passwords or OTPs; no production credential handling until security approval. |
| OD-04 CAPTCHA/OTP/MFA/payment/identity handoff | Never bypass. Pause job at `awaiting_human_handoff`; default handoff window 15 minutes (configurable), bounded retries; human completes in isolated browser/secure handoff UI; OTP/password never stored/logged. | Payment/identity policies remain owner/legal. |
| OD-05 QR document-request token | Short-lived opaque token, max TTL 900 seconds (shared contract `QR_UPLOAD_MAX_TTL_SECONDS`), stored as hash, bound to customer/document_request, authentication/step-up required, single consumption to open authenticated upload flow; QR contains no PII/storage path; rate-limited; audited. | Notification provider/channel and quota legal decisions remain open. |
| OD-06 AI provider/extraction | Provider-neutral adapter; default no external provider enabled until owner supplies legal/provider configuration; deterministic local/mock adapter for tests. Separate consents for extraction/mapping/submission; no raw PII retention in logs/audit; schema validation + prompt-injection defense mandatory. | U-02 provider/model/region/retention/DPA requires owner/legal. |
| OD-07 Site ToS/evidence retention | No live site submission without approved ToS/risk status. Evidence default: redacted/hash-only metadata, configurable retention (default proposed 180 days), access-controlled; no raw secrets/OTP. | Final retention period (U-23) and legal sufficiency require legal review. |
| OD-08 High-risk sites | Government/visa/financial/identity/high-impact sites require approval-gated exact snapshot + assigned reviewer; no fully unattended submission until owner/legal explicitly approves. | Product/legal risk acceptance remains owner decision. |

## Implementation rule

- Build local-safe foundations (schema, RLS, stored procedures, mocks, tests, UI states) now.
- Do not perform hosted/production Supabase changes, external-site submission, credential rotation, real AI-provider calls, or CAPTCHA/OTP/payment/identity actions without explicit owner/legal/security action.
- Update `MASTER_ROADMAP.md` and `answer.md` with verified evidence per step; mark partial/blocked honestly.
