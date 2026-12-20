# Email delivery workflows (Owner Decision #6)

**Status:** Backend module/outbox/manual-token foundation implemented and wired into registration, password recovery, staff invitations and orchestrator notification emails locally; migration `20261215570000_email_delivery_and_manual_tokens.sql` is **not hosted-approved**. Live provider delivery remains disabled by default and requires an existing owner-approved domain/subdomain with SPF/DKIM/DMARC verification; no sender domain is purchased or assumed (`formpilot.ai` is not assumed). Live Resend domain/account inspection is pending owner-provided domain/API credentials or dashboard access and a designated test recipient; no live email has been sent yet.

## Backend module

`apps/api/src/notifications/email-workflows.ts` builds on the existing Resend-compatible HTTP transport (`email-transport.ts`):

- **Purposes/templates:** `staff_invitation`, `customer_invitation`, `email_verification`, `password_reset`, `security_alert`, `consent_update`, `application_status`, `business_notification`. Templates are plain text; untrusted template variable values are validated (length/control chars) and links only allow HTTPS (localhost development exception).
- **Live delivery gate:** `EmailWorkflowService.liveDeliveryEnabled` is true only when `EMAIL_ENABLED=true` **and** `EMAIL_DOMAIN_VERIFIED=true` **and** a Resend transport is configured and enabled. With no transport or unverified domain, delivery records `manual_required` or `blocked_domain_unverified`; Resend is never called. Partial/unverified configuration fails closed.
- **Manual single-use expiring tokens:** action-link workflows (`staff_invitation`, `customer_invitation`, `email_verification`, `password_reset`) in non-live mode issue a 32-byte base64url token (43 chars), store only SHA-256 hash in `manual_action_tokens`, default 900s TTL (300–604800s allowed; DB enforces max 7 days), max uses 1. The token/link is returned only in the authenticated service result/UI payload for manual delivery; it is never logged, never stored in outbox/events/audit, and never written to URLs in server logs. Tokens support atomic single-use consumption (`manual_action_token_consume`), purpose binding, expiry, revocation (`manual_action_token_revoke`) and optional recipient email hash/org/creator binding.
- **Outbox and audit:** `email_delivery_outbox` stores purpose, template key, recipient email hash + domain, status (`queued|sent|failed|manual_required|blocked_domain_unverified|cancelled`), provider/message ID, attempt count and safe error code — never raw recipient email, raw token or body. `email_delivery_events` is an append-only per-delivery event log with safe metadata.
- **Retries/failures:** live sends retry retryable `EmailTransportError` failures up to 3 attempts with bounded exponential backoff; final failures record safe codes and status without exposing provider messages or credentials.

## SQL RPCs/tables

Migration `20261215570000_email_delivery_and_manual_tokens.sql` adds `email_delivery_outbox`, `email_delivery_events`, `manual_action_tokens` (RLS enabled; no authenticated/anon privileges; service_role only) and service-role RPCs `manual_action_token_register`, `manual_action_token_consume`, `manual_action_token_revoke`.

## API and web wiring

- `apps/api/src/notifications/runtime.ts` loads `EmailWorkflowService`, requires `APP_PUBLIC_URL` when email delivery/provider config is present, and creates `AuthEmailWorkflowService` when Supabase service-role config is available (`server.ts` injects it into Fastify).
- Routes in `apps/api/src/notifications/email-routes.ts`:
  - `GET /v1/notifications/email/status` — safe delivery status (provider, domain-verified/live flags, from-domain only; no secrets).
  - `POST /v1/auth/register` — rate-limited, validates input, generates a Supabase signup link via `/auth/v1/admin/generate_link` (service-role server-side only), sends verification through `EmailWorkflowService`, deletes the unconfirmed auth user if delivery fails, and never returns the action link/token.
  - `POST /v1/auth/password-reset` — rate-limited and always returns a generic response to avoid account enumeration; recovery link is sent only by email.
  - `POST /v1/staff/invitations/email` — requires authenticated Owner/Admin, validates the pending invitation token hash server-side, and emails the invitation action link; returns `manualDelivery` only when live delivery is unavailable, for the authenticated staff member to copy/send securely.
- `apps/api/src/orchestrator/live-adapters.ts` sends best-effort email copies of orchestrator notifications via `transactional-email.ts` for customer and/or operator audiences; in-app/job/audit state remains authoritative.
- `apps/web/src/auth/email-auth-api.ts` probes `/v1/notifications/email/status`; `AuthProvider` uses backend registration/password-reset only when live delivery is confirmed enabled (`liveDeliveryEnabled === true`), otherwise keeps the existing Supabase Auth flow. `StaffApp` calls the invitation email route after creating an invitation, shows sent/manual/failure notices and always retains the one-time token for secure manual sharing.

## Configuration

- Transport: `EMAIL_PROVIDER=resend` or `disabled`, `EMAIL_ENABLED=false` default, `EMAIL_API_KEY`/`RESEND_API_KEY`, `EMAIL_FROM` (configurable sender; existing domain/subdomain must be verified before live use), `EMAIL_BASE_URL`, `EMAIL_TIMEOUT_MS`, `EMAIL_DOMAIN_VERIFIED=false` default.
- Gate: `EMAIL_MANUAL_TOKEN_TTL_SECONDS=900`; `APP_PUBLIC_URL` for action links (HTTPS except localhost development). Auth email registration/recovery also require server-side `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`; `POST /v1/auth/register` fails closed if live email delivery is disabled.

## Tests

- `apps/api/src/notifications/email-workflows.test.ts` (manual token issue/consume/no raw storage, domain-unverified block, Resend retry/success/failure audit, config validation).
- `apps/api/src/notifications/auth-email-workflows.test.ts` (registration/admin-link email, cleanup on failure, generic password reset, manual invitation fallback, route auth/status and no token leakage).
- `apps/web/src/auth/email-auth-api.test.ts`, `apps/web/src/staff/StaffApp.test.tsx` (live-status gating fallback, conflict/rate-limit mapping, invitation email/manual/failure UI).
- `supabase/tests/manual_action_tokens.sql` (RLS/privilege checks, hash/expiry/use limits, single-use, purpose mismatch, expiry, revoke, outbox no-raw-column assertion). No live email was sent in tests (fake transport only).

## Remaining owner/external actions for live Resend delivery

- Provide/preserve the existing domain and a secure server-side Resend API key (`.env.local` or hosting secret; never commit/print), plus a designated test recipient email.
- Inspect Resend account/domains; add a dedicated sending subdomain (`mail.<domain>` or `notify.<domain>` per owner preference), retrieve exact DNS records (SPF/return-path, DKIM, DMARC guidance), and give registrar instructions for DNS propagation.
- Verify the subdomain in Resend, then set `EMAIL_PROVIDER=resend`, `EMAIL_ENABLED=true`, `EMAIL_DOMAIN_VERIFIED=true`, `EMAIL_FROM`, `EMAIL_API_KEY`/`RESEND_API_KEY`, `APP_PUBLIC_URL` and `VITE_API_BASE_URL` as appropriate; test actual delivery to the designated recipient before general customer delivery.
- Hosted migration apply of `20261215570000` requires separate exact approval.
