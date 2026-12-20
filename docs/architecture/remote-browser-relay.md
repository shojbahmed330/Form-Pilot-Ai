# Assisted kiosk + self-hosted browser relay (Owner Decision #5)

**Status:** Implemented locally/self-hosted modules with tests; migration `20261215580000_browser_relay_sessions.sql` is **not hosted-approved**. Existing assisted kiosk handoff remains intact; remote relay uses Playwright CDP Screencast + WSS for local/staging and is container/Azure-ready.

## Data model and authorization

- `public.browser_relay_sessions`: bound to a human handoff, tenant, customer, automation job, mode (`assisted_kiosk|remote_handoff`), worker ID, status (`pending|active|terminated|expired|revoked`), expires_at with DB checks `expires_at > created_at` and `expires_at <= created_at + interval '15 minutes'`. Service-role RPCs: `browser_relay_session_create` (validates active handoff, terminates replaced sessions), `browser_relay_session_revoke`, `browser_relay_session_expire_due`.
- `public.browser_relay_tickets`: hash-only (`SHA-256`) single-use tickets bound to a `customer_auth_user_id`; RPC `browser_relay_session_issue_ticket` verifies the auth user is linked to the session customer (`customer_auth_identities`) and the handoff is still active; TTL 30–300 seconds and capped at session expiry. `browser_relay_ticket_verify` atomically consumes the ticket, validates active session/handoff and expiry, marks session active and writes audit events.
- Trigger `human_handoff_revoke_relay_sessions_trigger` revokes pending/active relay sessions immediately when the handoff becomes `completed`, `cancelled`, or `expired`. All session/ticket tables and RPCs are inaccessible to `authenticated`/`anon`.
- Audit events recorded in `organization_audit_events`: `relay.session_created`, `relay.ticket_issued`, `relay.session_connected`, `relay.session_revoked` (metadata contains IDs/status only; no ticket or screen content).

## Customer/API flow

- Customer calls `POST /v1/handoffs/:handoffId/relay-ticket` with an authenticated customer session (`apps/api/src/handoffs/relay-service.ts`, `relay-routes.ts`). The service requires the handoff to belong to that customer and be active, finds the active relay session, issues a 43-char base64url ticket (only SHA-256 stored) and returns `{handoffId, sessionId, ticket, wsUrl, expiresAt, sessionExpiresAt, mode}`. Ticket is never placed in a URL/query string.
- Worker control endpoints (`/internal/v1/workers/relay/*`, worker-token guarded; session creation also requires a submit job token and checks job/customer/tenant match): create session, verify ticket, revoke session, expire due sessions, session status polling.

## Relay gateway and Playwright source (worker)

- `apps/worker/src/browser/relay-gateway.ts`: self-hosted HTTP/WebSocket server (`/v1/relay/:sessionId`). Client must authenticate with `{type:"auth", sessionId, ticket}` as the **first message** within 5 seconds. One active viewer per session; ticket verification is delegated to the trusted API; sessions auto-expire at `expiresAt` (≤15 min hard cap), poll API session status for handoff termination, close sockets and call API revoke on expiry/termination/gateway shutdown.
- `apps/worker/src/browser/relay-protocol.ts`: strict client message allowlist: `input.mouseMove`, `input.mouseClick` (left only), `input.key` (named navigation/editing keys or single alphanumeric/space), `input.text` (printable ≤200 chars). Raw CDP, eval, navigation, clipboard/paste/copy/cut, file upload/download/drag-drop, recording, screenshots, devtools and unknown commands are rejected (`forbidden_command` closes the connection immediately).
- `apps/worker/src/browser/playwright-relay-source.ts`: private CDP session used only for `Page.enable`, `Page.startScreencast` (JPEG, quality 60, max 1280×800) and `Page.screencastFrameAck`/`Page.stopScreencast`; frames are forwarded in memory only (no recording/disk writes). Inputs translate to Playwright `page.mouse`/`page.keyboard` APIs. `filechooser` selection is cleared and downloads are cancelled. Browser context already disables downloads, blocks service workers and enforces egress allowlists/redirect validation.
- Browser worker integration (`apps/worker/src/browser/main.ts`): if `BROWSER_RELAY_LISTEN_HOST` + `BROWSER_RELAY_LISTEN_PORT` and worker API mediation are configured, the gateway starts and attaches the Playwright page screencast source when a handoff is created (`submission-worker.ts#relayPort`, `job-loop.ts` passes the active job token). If relay config/attach fails, assisted kiosk remains available; no CAPTCHA/OTP/payment/identity bypass is introduced.

## Portal client/UI

- `apps/web/src/portal/handoff-api.ts#requestRelayTicket` calls the API with the customer Supabase access token (HTTPS enforced except localhost).
- `apps/web/src/portal/relay-client.ts` validates `wss://` (localhost `ws://` allowed), sends ticket only in first auth message, parses only JPEG frames/status messages, sends only allowlisted input, maps canvas coordinates to viewport, disables automatic reconnect; close codes 4401/4403/4409 => forbidden, 4408 => expired.
- `apps/web/src/portal/components/RelayViewer.tsx` is rendered on active `HandoffPage` sessions; live canvas interaction only. Paste/drop/drag/context-menu are blocked; copy/recording/clipboard/file transfer are not implemented. It displays a live-only/no-recording/15-minute notice.

## Tests and remaining actions

- `supabase/tests/browser_relay_sessions.sql` (TTL cap, linked-customer ticket authorization, single-use verification, revocation, handoff-completion trigger).
- `apps/api/src/handoffs/relay-service.test.ts` (service + customer/internal routes).
- `apps/worker/src/browser/relay-protocol.test.ts`, `relay-gateway.test.ts`, `playwright-relay-source.test.ts` (auth, frame forwarding, input allowlist, forbidden command close, expiry/revocation, CDP method allowlist, file/download blocking).
- `apps/web/src/portal/relay-client.test.ts`, `handoff-api.test.ts`.
- Remaining owner/deployment actions: hosted migration apply, TLS/WSS reverse proxy/ingress and `wss://` certificate for staging/Azure, and real-site legal/ToS approval before any external-site handoff; remote relay is not ready for arbitrary public internet exposure without those.
