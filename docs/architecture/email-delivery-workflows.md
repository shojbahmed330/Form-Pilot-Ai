# Email + SMS delivery workflows, invites and OTP (Owner Decision #6)

**Status:** Full provider-neutral email/SMS delivery layer, outbox/audit, one-time approval codes (OTP) and customer access invitations implemented. Migrations: `20261215570000_email_delivery_and_manual_tokens.sql` and `20261215730000_email_sms_otp_delivery.sql` (hosted status noted below). Live delivery stays disabled by default until provider credentials and a verified sender domain are configured; manual invitation-token fallback remains available only when live email is unavailable. No secrets, raw OTP codes or raw recipient phone numbers are stored or logged.

## Backend modules

- `apps/api/src/notifications/email-transport.ts` - Resend-compatible HTTP transport with HTTPS/localhost validation, timeout, retryable/safe error codes; sends both plain-text and optional branded `html` (validated, max 100 KB); disabled by default.
- `apps/api/src/notifications/email-templates.ts` - branded, mobile-safe HTML email templates (inline CSS + table layout, all dynamic values HTML-escaped, purpose-specific accent colors/badges): `email_verification` (registration, teal), `staff_invitation` (violet, role card + CTA), `customer_invitation` (blue, business/inviter card + CTA), `password_reset` (amber, security notice + CTA), `security_alert` (red, event/severity card), `consent_update` (emerald, consent details), `application_status` (blue, status pill + summary + portal CTA), `business_notification` (navy notice), `approval_otp` (indigo, large one-time code box + expiry), `connect_otp` (dark cyan, business/duration card + large connection code box). Plain-text body remains as fallback.
- `apps/api/src/notifications/email-workflows.ts` — `EmailWorkflowService`: purposes `staff_invitation`, `customer_invitation`, `email_verification`, `password_reset`, `security_alert`, `consent_update`, `application_status`, `business_notification`, `approval_otp`, `connect_otp`. Live delivery requires `EMAIL_ENABLED=true` + `EMAIL_DOMAIN_VERIFIED=true` + configured Resend transport. Writes `email_delivery_outbox` + `email_delivery_events` with recipient email hash/domain only (never raw email/body/token). Action-link workflows in non-live mode issue single-use 32-byte base64url tokens stored as SHA-256 hashes in `manual_action_tokens` (900s default TTL, max uses 1, atomic consume/revoke).
- `apps/api/src/notifications/sms-transport.ts` — `SmsTransport` supporting:
  - `SMS_PROVIDER=smsbangladesh` — SMS Bangladesh A2P gateway (`POST https://panel.smsbangladesh.com/api`, form-urlencoded `user`, `password`, optional `from`, `to` in `8801XXXXXXXXX` format without `+`, `text`; config `SMS_BANGLADESH_USER`, `SMS_BANGLADESH_PASSWORD`, optional `SMS_FROM` — when omitted the `from` field is not sent so the default/non-masking route is used; optional `SMS_BASE_URL`; 2xx success payloads parsed for `status`/`status_code`/`error` failures; optional `message_id`/`msgid`/`id` captured).
  - `SMS_PROVIDER=twilio` (Basic auth, form-encoded Twilio Messages API) or `SMS_PROVIDER=http` (generic gateway: POST JSON `{to, from, text}` with Bearer `SMS_API_KEY`), HTTPS/localhost validation, timeout, retryable error codes. `normalizePhoneNumber` accepts E.164 plus Bangladesh local mobile formats (`01XXXXXXXXX` / `8801XXXXXXXXX`) and outputs E.164. `maskPhoneNumber` masks destinations for UI/audit.
- `apps/api/src/notifications/sms-workflows.ts` — `SmsWorkflowService`: purposes `approval_otp`, `security_alert`, `consent_update`, `application_status`, `business_notification`; writes `sms_delivery_outbox` (`recipient_phone_hash` + `recipient_last4` only) + `sms_delivery_events`; retries retryable transport errors up to 3 attempts.
- `apps/api/src/notifications/otp-service.ts` — `ApplicationApprovalOtpService`: 6-digit codes generated with `crypto.randomInt`, hashed with HMAC-SHA256 (secret `OTP_HASH_SECRET`, fallback to `SUPABASE_SERVICE_ROLE_KEY`), stored only as `code_hash` in `otp_challenges`; 10-minute default TTL (300–1800s), 5 default max attempts (3–10), 45-second resend cooldown + hourly cap enforced in SQL. Only Owner/Admin/Operator (operator must be assigned to the customer) can request or verify; codes are delivered to the customer's login email via Resend email and/or profile mobile via SMS. API never returns or logs the code. Verification atomically consumes the challenge and records a `customer_otp` approval bound to the latest immutable snapshot + audit event.

## SQL tables/RPCs

- `20261215570000`: `email_delivery_outbox`, `email_delivery_events`, `manual_action_tokens`; service-role RPCs `manual_action_token_register/consume/revoke`.
- `20261215730000`:
  - Adds `approval_otp` to email outbox purposes.
  - Adds `sms_delivery_outbox`, `sms_delivery_events` (RLS locked; service_role only).
  - Adds `otp_challenges` (RLS locked; no browser privileges; service_role select only) with `code_hash` check, attempts bound, expiry/verified shape, FKs to application/customer/snapshot.
  - Alters `application_customer_approvals`: allows `approval_method='customer_otp'` + `otp_challenge_id` linkage/shape check.
  - Service-role RPCs: `application_approval_otp_register`, `application_approval_otp_record_delivery`, `application_approval_otp_cancel`, `application_approval_otp_verify` (expected verify failures return `{ok:false,error}` after persisting attempts/lock/expiry/cancel, so state changes commit), `service_customer_invitation_recipient` (validates active Owner/Admin actor + linked active customer with profile.read grant; returns safe recipient/org/inviter names).
  - Browser roles (`anon`, `authenticated`) have no access to these tables/RPCs.

## API routes

- Existing `apps/api/src/notifications/email-routes.ts`:
  - `GET /v1/notifications/email/status` — safe provider/domain/live flags.
  - `POST /v1/auth/register` — Supabase admin signup link + verification email via Resend; deletes unconfirmed auth user if delivery fails; never returns link/token.
  - `POST /v1/auth/password-reset` — rate-limited, generic response; recovery link sent only by email.
  - `POST /v1/staff/invitations/email` — Owner/Admin only; validates pending invitation token hash server-side; sends invitation link (`/portal/accept-invite?token=...`); returns `manualDelivery` only when live email is unavailable.
  - `POST /v1/staff/invitations/inspect` (public, token-bearing) — validates pending/expired token and returns minimal invitation info (`email`, `role`, `organizationName`, `expiresAt`).
  - `POST /v1/staff/invitations/accept` (public, token-bearing) — for a **new email with no account**: validates token, creates the staff auth user (`email_confirm=true`, `app_metadata.role` = invited role, `account_type=staff`), signs in as that user server-side, calls `staff_accept_invitation` with the user token, records membership, and returns safe org/role/member info. Existing accounts get a conflict guiding them to sign in; failed acceptance deletes the newly created auth user best-effort. New page: `apps/web/src/portal/pages/AcceptInvitePage.tsx` at `/portal/accept-invite?token=...` (full name + password → create account & join → sign in at `/portal/login?returnTo=/app`).
  - `POST /v1/customers/invitations/email` — Owner/Admin only; verifies linked active customer with active `profile.read` grant, generates a Supabase magic link server-side (`/portal/access`) and emails it via `customer_invitation` template; never returns the link/token; audits `customer.invitation_emailed` (delivery id only). Fails closed when email delivery is disabled.
- New `apps/api/src/notifications/otp-routes.ts` (registered when `otpService` is available):
  - `GET /v1/notifications/otp/status` — `{otpAvailable, emailDeliveryEnabled, smsDeliveryEnabled}`.
  - `POST /v1/applications/:applicationId/customer-approval-otp` — body `{channel?: "any"|"email"|"sms"}`; returns `{challengeId, expiresAt, expiresInSeconds, resendAfterSeconds, channels:[{channel, maskedDestination, sent}]}`; never code.
  - `POST /v1/applications/:applicationId/customer-approval-otp/verify` — body `{challengeId, code}`; returns approval id/status/snapshot/method.

## Web wiring

- `AuthProvider` probes `/v1/notifications/email/status`; uses backend registration/password-reset only when live email delivery is enabled, otherwise keeps Supabase Auth flows.
- `StaffApp`:
  - Staff invitations: after `POST /v1/staff/invitations/email`, if `status=sent`, shows “Invitation created and emailed …” and hides the raw token; manual token/text fallback shown only when delivery is unavailable or fails.
  - Linked customers: Owner/Admin sees **Email access invite** per linked customer with email (`POST /v1/customers/invitations/email`).
  - Applications `awaiting_customer_approval`: Owner/Admin/Operator can choose **Code delivery** (Auto/Email/SMS), **Send approval code**, enter the customer's 6-digit code, and **Verify code & record approval**; assisted operator-attested approval remains available as fallback.
- `apps/web/src/staff/api.ts` wraps these API calls with session bearer token and safe error mapping.

## Chat-style operator workspace (Phase 1)

- `apps/api/src/chat/chat-service.ts` + `chat-routes.ts` (`POST /v1/staff/chat/message`): plain-language `connect customer <email|phone>` → `staff_chat_find_customer` lookup → `connect_otp` via Resend (email) or SMS Bangladesh (phone; SMS preferred for phone queries) → 6-digit OTP verification (`chat_connect_challenge_verify`, HMAC-only hash, cooldown/lockout/expiry) → link/grant via `staff_link_customer_by_email` and active 30-minute `operator_customer_sessions` row. With an active session, `apply at <link>` (bare domain like `www.ru.ac.bd/mp/application` or full `https://...`, role/program optional) builds a valid autopilot instruction (default program "Online Application", deadline now+14 days or `by YYYY-MM-DD`) and creates+advances the autopilot job in one chat step; it never auto-submits. Platform Super Admin can approve any site directly from chat (`site approve <url>` or natural language like "Please approve this site for apply www.ru.ac.bd") — HTTPS is checked and the entry plus bare/`www.` hostnames are created/approved automatically, covering all paths.
- Chat commands: `help`, `status` (latest job; when `awaiting_documents` issues a 30-minute upload token and returns a QR/link card), `invite <email> as owner|admin|operator|reviewer` (Owner/Admin; sends Resend email when live or returns accept link), `create shop <name>` (Owner/Admin).
- Web `apps/web/src/staff/StaffChatPanel.tsx` at `/app/chat` (**Chat** nav for owner/admin/operator): ChatGPT-style bubbles/avatars/typing indicator, OTP prompt, connected customer/session timer card, job card with status + missing-document QR/link card + manual Advance job / Approve & Submit actions (no auto-submit). `/app` opens Chat by default; old pages live under collapsed **More tools**. The standalone Autopilot console and Website Registry pages were removed; their old URLs now open Chat, and site approval is chat-only.
- Migration `20261215750000_chat_operator_sessions.sql` adds the chat tables/RPCs, `connect_otp` outbox purposes and `staff_chat_find_customer`; all browser roles are denied direct table access.
- Tests: `apps/api/src/chat/chat-service.test.ts` (connect email, SMS-by-phone, disabled fail-closed, apply job, expired session, route auth/no raw OTP), `apps/web/src/staff/StaffChatPanel.test.tsx`, `supabase/tests/chat_operator_sessions.sql`.

## Configuration

- Email: `EMAIL_PROVIDER=resend`, `EMAIL_ENABLED=true`, `EMAIL_DOMAIN_VERIFIED=true` (after domain SPF/DKIM/DMARC setup), `EMAIL_API_KEY`/`RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_BASE_URL`, `EMAIL_TIMEOUT_MS`, `EMAIL_MANUAL_TOKEN_TTL_SECONDS=900`.
- SMS: `SMS_PROVIDER=smsbangladesh|twilio|http`, `SMS_ENABLED=true`; `SMS_FROM` is optional for SMS Bangladesh (omit to send without `from`, using the default/non-masking route) and required for Twilio/HTTP. SMS Bangladesh uses `SMS_BANGLADESH_USER` + `SMS_BANGLADESH_PASSWORD` (optional `SMS_BASE_URL`, default `https://panel.smsbangladesh.com/api`); Twilio uses `SMS_ACCOUNT_SID` + `SMS_AUTH_TOKEN` (optional `SMS_BASE_URL`); HTTP gateway uses `SMS_API_URL` + `SMS_API_KEY`.
- OTP: `OTP_HASH_SECRET` (recommended 32+ chars; fallback service-role key), `OTP_TTL_SECONDS=600`, `OTP_MAX_ATTEMPTS=5`.
- Links: `APP_PUBLIC_URL` (HTTPS; localhost development allowed) required for email action/magic links and auth email routes; `VITE_API_BASE_URL` on web.
- Local `.env.local` has `APP_PUBLIC_URL=http://127.0.0.1:5173`; email/SMS providers remain unset until credentials are supplied by the owner. `.env.example` and `deploy/azure/api.env.example` document all variables.

## Tests

- `apps/api/src/notifications/email-workflows.test.ts` - manual token issue/consume/no raw storage, domain-unverified block, Resend retry/success/failure audit, config validation, branded HTML passed to the transport for application update and approval OTP.
- `apps/api/src/notifications/email-templates.test.ts` - all 10 purposes render distinct branded HTML with purpose-specific badge/accent/CTA; HTML injection in names/org/subject/URLs is escaped; `connect_otp` and `approval_otp` are visually distinct.
- `apps/api/src/notifications/auth-email-workflows.test.ts` — registration/admin-link email, cleanup on failure, generic password reset, staff invitation manual fallback, customer magic-link invitation (owner/admin only, linked-customer check, live-disabled fail closed, no token leakage), route tests.
- `apps/api/src/notifications/sms-transport.test.ts` — Twilio/HTTP env config, phone normalization/masking, provider request shapes, retryable errors, SMS workflow outbox hash/last4-only storage, failed/disabled handling.
- `apps/api/src/notifications/otp-service.test.ts` — send via email, SMS fallback/explicit SMS, missing contact/disabled fail-closed, HMAC hash/no raw code leakage, verify success, cooldown/expired/locked/snapshot error mapping, route auth/body.
- `supabase/tests/email_sms_otp_delivery.sql` — privilege checks (anon/authenticated denied), register/cooldown/delivery metadata, wrong-code attempt persistence, verify creates `customer_otp` approval + status history + audit, replay rejected, lockout persisted, expiry persisted, snapshot-change cancel, validation, service-role invitation recipient helper (linked/unlinked/unknown/operator denied).
- `apps/web/src/staff/StaffApp.test.tsx` — invitation email hides token when sent, manual fallback retains token, linked-customer invite email button, OTP send/verify UI; `apps/web/src/auth/email-auth-api.test.ts` — live-status fallback/error mapping.
- `apps/api/src/auth/staff-invitation-onboarding.ts` + `.test.ts` — invite inspection, pending/expired/accepted checks, new-account creation, user-token `staff_accept_invitation` call, existing-account conflict, cleanup on failure, public routes.
- `apps/web/src/portal/pages/AcceptInvitePage.test.tsx` — inspection, new-account creation form, missing/invalid token, existing-account guidance, validation.
- Hosted smoke (2026-12-29): synthetic invitation → inspect → accept new account → login shows `app_metadata.role=reviewer` → `staff_list_my_workspaces` returns active workspace; replay returns 409; synthetic member/auth user/invitation cleaned up.

## Remaining owner/external actions for live delivery

- Provide a Resend API key + verified sender domain (SPF/DKIM/DMARC) and designated test recipient; set email env vars and `APP_PUBLIC_URL` in deployment secrets; send a real test to the designated recipient before general use.
- SMS Bangladesh is the configured target provider (`SMS_PROVIDER=smsbangladesh`); provide the owner's SMS Bangladesh panel username/password (via deployment secrets / `.env.local`, never commit). `SMS_FROM` (approved masking name) is optional — omit it to send through the default/non-masking route — then verify a real SMS OTP to a designated test mobile.
- Hosted migration status: `20261215570000` and `20261215730000_email_sms_otp_delivery.sql` are applied to hosted `rpxyaemdmcxwszulzhuw` (explicit owner approval); `supabase migration list` shows local/remote in sync and `db push` reports up to date. Email/SMS provider credentials and verified sender domain/SMS sender ID are still required before real messages can be sent; until then live delivery stays disabled and OTP send fails closed.
