# Email delivery workflows (Owner Decision #6)

**Status:** Backend module/outbox/manual-token foundation implemented locally; migration `20261215570000_email_delivery_and_manual_tokens.sql` is **not hosted-approved**. Live provider delivery remains disabled by default and requires domain purchase + SPF/DKIM/DMARC verification; no sender domain is purchased or assumed (`formpilot.ai` is not assumed).

## Backend module

`apps/api/src/notifications/email-workflows.ts` builds on the existing Resend-compatible HTTP transport (`email-transport.ts`):

- **Purposes/templates:** `staff_invitation`, `customer_invitation`, `email_verification`, `password_reset`, `security_alert`, `consent_update`, `application_status`, `business_notification`. Templates are plain text; untrusted template variable values are validated (length/control chars) and links only allow HTTPS (localhost development exception).
- **Live delivery gate:** `EmailWorkflowService.liveDeliveryEnabled` is true only when `EMAIL_ENABLED=true` **and** `EMAIL_DOMAIN_VERIFIED=true` **and** a Resend transport is configured and enabled. With no transport or unverified domain, delivery records `manual_required` or `blocked_domain_unverified`; Resend is never called. Partial/unverified configuration fails closed.
- **Manual single-use expiring tokens:** action-link workflows (`staff_invitation`, `customer_invitation`, `email_verification`, `password_reset`) in non-live mode issue a 32-byte base64url token (43 chars), store only SHA-256 hash in `manual_action_tokens`, default 900s TTL (300–604800s allowed; DB enforces max 7 days), max uses 1. The token/link is returned only in the authenticated service result/UI payload for manual delivery; it is never logged, never stored in outbox/events/audit, and never written to URLs in server logs. Tokens support atomic single-use consumption (`manual_action_token_consume`), purpose binding, expiry, revocation (`manual_action_token_revoke`) and optional recipient email hash/org/creator binding.
- **Outbox and audit:** `email_delivery_outbox` stores purpose, template key, recipient email hash + domain, status (`queued|sent|failed|manual_required|blocked_domain_unverified|cancelled`), provider/message ID, attempt count and safe error code — never raw recipient email, raw token or body. `email_delivery_events` is an append-only per-delivery event log with safe metadata.
- **Retries/failures:** live sends retry retryable `EmailTransportError` failures up to 3 attempts with bounded exponential backoff; final failures record safe codes and status without exposing provider messages or credentials.

## SQL RPCs/tables

Migration `20261215570000_email_delivery_and_manual_tokens.sql` adds `email_delivery_outbox`, `email_delivery_events`, `manual_action_tokens` (RLS enabled; no authenticated/anon privileges; service_role only) and service-role RPCs `manual_action_token_register`, `manual_action_token_consume`, `manual_action_token_revoke`.

## Configuration

- Transport: `EMAIL_PROVIDER=resend` or `disabled`, `EMAIL_ENABLED=false` default, `EMAIL_API_KEY`/`RESEND_API_KEY`, `EMAIL_FROM` (configurable sender; domain must be purchased/verified before live use), `EMAIL_BASE_URL`, `EMAIL_TIMEOUT_MS`.
- Gate: `EMAIL_DOMAIN_VERIFIED=false` default; `EMAIL_MANUAL_TOKEN_TTL_SECONDS=900`; `APP_PUBLIC_URL` for action links.

## Tests

- `apps/api/src/notifications/email-workflows.test.ts` (manual token issue/consume/no raw storage, domain-unverified block, Resend retry/success/failure audit, config validation).
- `supabase/tests/manual_action_tokens.sql` (RLS/privilege checks, hash/expiry/use limits, single-use, purpose mismatch, expiry, revoke, outbox no-raw-column assertion).

## Remaining wiring/owner actions

- Existing Supabase-invitation/auth UI flows still need to call `EmailWorkflowService` (or a thin staff API route) when the owner approves delivery wiring; until a sender domain is purchased and SPF/DKIM/DMARC verified and `EMAIL_DOMAIN_VERIFIED=true` is set, only manual token fallback is available. No email was sent in tests (fake transport only).
- Hosted migration apply of `20261215570000` requires separate exact approval.
