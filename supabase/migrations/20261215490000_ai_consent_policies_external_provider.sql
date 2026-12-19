-- Step 7 follow-up: versioned customer consent notices that explicitly disclose
-- external AI processing (OpenRouter model `deepseek/deepseek-v4.1-flash-1214`),
-- cross-border transfer, data minimization, no-training controls, revocation,
-- and human-approval / no-bypass rules for external submission.
--
-- These are engineering-drafted notice texts pending owner/legal review. They
-- are immutable once inserted; material changes require a new version.

insert into public.consent_policies (
  purpose,
  version,
  locale,
  title,
  text_md,
  text_hash,
  effective_from
)
select
  v.purpose,
  v.version,
  v.locale,
  v.title,
  v.text_md,
  encode(sha256(convert_to(v.text_md, 'UTF8')), 'hex'),
  v.effective_from
from (
  values
    (
      'ai_extraction',
      '2026-12-20-external-ai-v1',
      'en',
      'Consent to AI document extraction (external AI provider)',
      $notice$# AI document extraction consent

I authorize this business to use an external AI service to read and extract information from documents I upload for this application.

## What is sent and why
- Only the documents needed for the requested application, their page images or embedded PDF text, and the list of target fields are sent.
- The AI extracts facts (for example name, date of birth, document number, address) with confidence and source references for staff/customer review.
- Scanned documents and images are read by the AI model; no local OCR engine is used.

## Who processes it and where
- Requests are sent through OpenRouter, Inc. (United States) to a zero-data-retention-eligible model provider serving model `deepseek/deepseek-v4.1-flash-1214`.
- OpenRouter and the model provider may process data in the United States and other countries, which may involve cross-border transfer of personal data.
- OpenRouter's current terms, privacy policy, and data processing agreement apply to its processing.

## Retention, training, and safeguards
- Requests are routed with zero-data-retention and data-collection-deny controls. Provider logging/retention and training controls must remain disabled.
- OpenRouter may keep request metadata (such as token counts and latency). Content flagged as potential child sexual abuse material or required for legal/abuse-preservation may be retained as required by law.
- Extracted values are treated as unverified AI output until reviewed, and raw AI output is not stored in audit logs.
- I can revoke this consent at any time in the customer portal. Revocation stops future AI processing for this purpose but does not undo processing already completed.
- This consent does not authorize external form submission or bypassing CAPTCHA, OTP, payment, identity, or access controls.$notice$,
      timestamptz '2026-12-19 00:00:00+00'
    ),
    (
      'ai_form_filling',
      '2026-12-20-external-ai-v1',
      'en',
      'Consent to AI form filling and mapping (external AI provider)',
      $notice$# AI form filling and mapping consent

I authorize this business to use an external AI service to map my profile and document information to application fields.

## What is sent and why
- Only the profile values, extracted document facts, target field definitions, and references needed to map the requested application are sent.
- The AI proposes field mappings; application values are validated and marked as unverified AI output until reviewed.
- Requests are sent through OpenRouter, Inc. (United States) to a zero-data-retention-eligible model provider serving model `deepseek/deepseek-v4.1-flash-1214`.

## Cross-border transfer and safeguards
- OpenRouter and the model provider may process data in the United States and other countries, which may involve cross-border transfer of personal data.
- Requests are routed with zero-data-retention and data-collection-deny controls. Provider logging/retention and training controls must remain disabled.
- OpenRouter may keep request metadata and may retain content flagged for abuse prevention or legal preservation as required by law.
- Raw AI output is not stored in audit logs; audit records contain provider, model, purpose, policy version, consent reference, and hashes.
- I can revoke this consent at any time in the customer portal. Revocation stops future AI mapping/filling but does not undo completed processing.
- This consent does not authorize external submission or bypassing CAPTCHA, OTP, payment, identity, or access controls.$notice$,
      timestamptz '2026-12-19 00:00:00+00'
    ),
    (
      'external_submission',
      '2026-12-20-external-submission-v1',
      'en',
      'Authorization for assisted external application submission',
      $notice$# External submission authorization

I authorize this business to prepare and, where policy allows, submit this application to the selected external website on my behalf.

## How submission works
- External submission requires an approved site integration, an exact approved application snapshot, and this active authorization.
- By default, a human must approve the exact snapshot before submission. High-risk sites always require explicit approval.
- A browser worker fills the approved application values and uploads only the authorized clean-scanned documents to the approved site.

## Safety limits
- CAPTCHA, OTP/MFA, payment, identity verification, login, account creation, and site terms acceptance are never bypassed. The job pauses and hands those steps to a human.
- The system does not store passwords, OTPs, or browser session secrets.
- Evidence records contain receipt references and hashes (for example screenshot/page/receipt hashes), not raw screenshots or credentials, and are retained for up to 180 days unless legal hold applies.
- I can revoke this authorization at any time in the customer portal. Revocation stops future submission; a submission already sent to the external site cannot be recalled.$notice$,
      timestamptz '2026-12-19 00:00:00+00'
    ),
    (
      'document_storage',
      '2026-12-20-document-storage-v1',
      'en',
      'Authorization to store and process application documents',
      $notice$# Document storage authorization

I authorize this business to store, validate, malware-scan, and retrieve the documents I upload for application preparation.

## How documents are handled
- Uploaded files are held in quarantine, malware-scanned, and only clean versions are made available for application processing.
- Documents are owned by my customer vault and can be reused only for purposes I authorize.
- I can revoke this authorization and request deletion in the customer portal, subject to legal retention obligations.
- This authorization is separate from AI extraction consent and external submission authorization.$notice$,
      timestamptz '2026-12-19 00:00:00+00'
    )
) as v(purpose, version, locale, title, text_md, effective_from)
on conflict (purpose, version, locale) do nothing;
