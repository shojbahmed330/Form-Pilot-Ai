-- Owner decisions 2026-12-27: submission evidence retention is 30 days
-- (hash/reference-only evidence). Immutable audit trail rows remain separate.
-- Also publishes an updated external-submission consent notice reflecting the
-- 30-day evidence retention; material notice changes require a new version.

alter table public.submission_attempts
  alter column evidence_retention_until set default (now() + interval '30 days');

comment on column public.submission_attempts.evidence_retention_until is
  'Retention deadline for hash/reference-only evidence; default 30 days per owner decision 2026-12-27.';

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
  'external_submission',
  '2026-12-27-external-submission-v2',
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
- Evidence records contain receipt references and hashes (for example screenshot/page/receipt hashes), not raw screenshots or credentials, and are retained for up to 30 days unless legal hold applies.
- I can revoke this authorization at any time in the customer portal. Revocation stops future submission; a submission already sent to the external site cannot be recalled.$notice$,
  encode(sha256(convert_to($notice$# External submission authorization

I authorize this business to prepare and, where policy allows, submit this application to the selected external website on my behalf.

## How submission works
- External submission requires an approved site integration, an exact approved application snapshot, and this active authorization.
- By default, a human must approve the exact snapshot before submission. High-risk sites always require explicit approval.
- A browser worker fills the approved application values and uploads only the authorized clean-scanned documents to the approved site.

## Safety limits
- CAPTCHA, OTP/MFA, payment, identity verification, login, account creation, and site terms acceptance are never bypassed. The job pauses and hands those steps to a human.
- The system does not store passwords, OTPs, or browser session secrets.
- Evidence records contain receipt references and hashes (for example screenshot/page/receipt hashes), not raw screenshots or credentials, and are retained for up to 30 days unless legal hold applies.
- I can revoke this authorization at any time in the customer portal. Revocation stops future submission; a submission already sent to the external site cannot be recalled.$notice$, 'UTF8')), 'hex'),
  timestamptz '2026-12-26 00:00:00+00'
on conflict (purpose, version, locale) do nothing;

update public.consent_policies
set retired_at = now()
where purpose = 'external_submission'
  and version = '2026-12-20-external-submission-v1'
  and locale = 'en'
  and retired_at is null;
