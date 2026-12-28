# Real Site Onboarding Review and Plan (Owner-Directed Targets)

**Date:** 2026-12-28
**Owner direction:** Review and prepare BDJobs, National University Bangladesh (all admission/apply flows), and Bangladesh E-Passport; education-board result/notice sites are not application targets.
**Performed as:** Platform Super Admin staff account (`shojibahmed330@gmail.com`) against hosted `rpxyaemdmcxwszulzhuw`.

## Outcome summary

| Target | Registry outcome | Automation status | Why |
|---|---|---|---|
| `bdjobs.com` (BDJobs) | entry `in_review`, `tos_status=prohibited`, `tos_url=https://bdjobs.com/robots.txt` | Not approved | `robots.txt` explicitly disallows all non-allowlisted agents (`User-agent: *` → `Disallow: /`; only named SEO bots allowed); applying also requires a logged-in account. |
| `nu.ac.bd` (National University Bangladesh) | entry created `in_review` (`9267c5a4-f80a-4802-bb44-a25471679320`), hostnames `nu.ac.bd`, `www.nu.ac.bd` `pending` | Not approved | `https://www.nu.ac.bd/admissions` redirects to `http://app1.nu.edu.bd/` (lands on `http://app11.nu.edu.bd/`). Admission portal is HTTP-only and HTTPS endpoints return an expired certificate (`CERT_HAS_EXPIRED`). Browser worker requires valid HTTPS; no explicit automation permission found. |
| `epassport.gov.bd` (Bangladesh E-Passport) | entry created `in_review` (`eefa8b76-ea91-49d5-941a-c814c1307177`), risk `high`, hostnames `epassport.gov.bd`, `www.epassport.gov.bd` `pending` | Not approved | Official Angular SPA exposes `terms-of-use` and `privacy-policy` routes; client bundle includes login with reCAPTCHA/verification code and ekPay payment integration. Requires applicant account, identity/biometric data, payment and appointment. No automation permission found. |

No entry or hostname was marked `approved`; no real integration spec was created or canaried because the default-deny prerequisites (ToS approval + valid HTTPS + permitted automation) are not met. Registry audit events recorded the Super Admin actor for the changes.

## Evidence captured

- BDJobs: `https://bdjobs.com/robots.txt` (200) — `User-agent: *` then `Disallow: /`; homepage `https://bdjobs.com/h/` (200).
- National University: `https://www.nu.ac.bd/admissions` (200, JS redirect to `http://app1.nu.edu.bd/`); `http://app1.nu.edu.bd/` → `http://app11.nu.edu.bd/` "Admission Home" (200 over HTTP); `https://app1.nu.edu.bd/` and `https://app11.nu.edu.bd/` fail with `CERT_HAS_EXPIRED`; official site `https://nu.ac.bd/` / `https://www.nu.ac.bd/` (200); privacy policy `https://www.nu.ac.bd/privacy-policy.php`.
- e-Passport: `https://www.epassport.gov.bd/` (200 SPA); main bundle scans show `terms-of-use`, `privacy-policy`, reCAPTCHA/verification code login and ekPay payment references; `terms-of-use` route URL: `https://www.epassport.gov.bd/terms-of-use`.

## Integration spec plan (when prerequisites are met)

### Common approval sequence

1. Obtain written automation/assisted-use permission (or official API/documentation) from the site authority; record `tos_url` + evidence and set `tos_status=approved` only with that evidence.
2. Re-verify every exact hostname over valid HTTPS; approve entry + hostnames via reasoned registry RPC/UI.
3. Business Owner approves the site for the FormPilot organization.
4. Build integration spec from an isolated read-only inspection:
   - `canonicalDomain` / exact hostnames, `canonicalUrl`, `urlPatterns`
   - `fieldMap` (externalKey, label, semanticKey, selector, inputType, required)
   - `requirementRefs` (fields + documents)
   - `authMethod` and declared `blockers` (login, OTP, CAPTCHA, payment, identity, terms)
   - `successSignal` (confirmation selector + receipt extraction)
   - `testTargetUrl` / canary check
5. Create draft revision via `site_integration_create_draft`, run canary, review/approve, enable tenant. Real submission remains behind customer consent, customer/operator approval gate and explicit Approve & Submit; CAPTCHA/OTP/payment/identity are human-handoff only.

### BDJobs (blocked)

- Need written permission/API agreement from BDJobs overriding robots/automation restrictions. Without it, no integration draft should be approved.
- If permitted later: authenticated job-application flow with customer login handoff; pre-fill fields from profile/vault; never store password/OTP; submit only after explicit approval.

### National University Bangladesh (blocked on HTTPS + permission)

- Admission portal `app1.nu.edu.bd` / `app11.nu.edu.bd` must be available over valid HTTPS; currently HTTP-only/expired TLS makes browser worker navigation fail closed by design.
- Expected application domain data: applicant name, father/mother name, DOB, gender, SSC/HSC roll/registration/board/year, quota, address/contact, photo/signature uploads, payment (bank/mobile) — to be confirmed from the live form after HTTPS/permission.
- Declared blockers: login/OTP, payment, identity/document verification, terms acceptance if present; human handoff for those steps.
- Hostnames to add later: exact admission hostname(s) only after HTTPS verification and registry approval.

### Bangladesh E-Passport (blocked; high risk)

- Requires official written permission/API; public web automation is not appropriate for a high-risk identity/payment portal.
- If official API/assisted mode is approved later: pre-fill only from verified profile/vault with explicit confirmation; human handles login, reCAPTCHA/OTP, ekPay payment, biometrics/appointment and final declaration; no automated final submission.
- Planned blockers: `login_required`, `captcha`, `otp_mfa`, `payment`, `identity_verification`, `terms_acceptance`.

## What remains with owner/site authorities

- Request written permission/API access from BDJobs and e-Passport; ask National University to provide HTTPS admission portal and written automation/assisted-use permission.
- After any permission/HTTPS fix, request owner confirmation to proceed with the registry approval + integration spec + canary sequence above.
- Until then these targets remain non-automatable; customers/operators can still use them manually outside FormPilot automation.
