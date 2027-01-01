# QR Print Integration (External Service)

**Status:** Implemented and verified with automated acceptance tests against an in-memory QR Print + Supabase fake, plus a local-browser smoke of the `/app/qrprint` page. Hosted migration `20261215770000_qrprint_integration.sql` is **applied** to the hosted Supabase project `rpxyaemdmcxwszulzhuw` (explicit owner approval; remote migration list confirms it). **Live QR Print cloud connect/rotate is still pending the owner-supplied `QRPRINT_ADMIN_TOKEN`** — without it the connect button fails closed with a Bangla setup message.

## 1. Boundary (what FormPilot does and does not do)

- **QR Print stays a separate service** (customer-facing domain `https://print.livocal.tech`). FormPilot calls its API server-to-server only and never copies QR Print code or rebuilds its queue/operator panel.
- **Desktop operator panel stays in the QR Print desktop app:** print queue, printer control and AI-edit Approve/Reject live only there. FormPilot has no AI-edit trigger (`ai_edit` cannot be triggered through this API) and never rebuilds those controls.
- **FormPilot gets a management section only** at `/app/qrprint` (Owner/Admin, listed under **More tools → QR Print**): connect a shop, customer QR/link for the wall, today's summary, order list, price settings and one-time customer print links. UI copy is in Bangla and plain (no AI-assistant styling).

## 2. Code map

| Layer | File | Notes |
|---|---|---|
| Typed QR Print API client | `apps/api/src/qrprint/client.ts` | `createShop`, `rotateApiKey`, `getShop`, `getSettings`, `updateSettings`, `listOrders`, `getSummary`, `createPrintLink`; 45s timeout (QR Print's free Render instance can need tens of seconds to wake from sleep); `X-Admin-Token` for admin calls; `Authorization: Bearer qrp_live_...` for shop calls; error messages never contain credentials or bodies. 502/503/504 and timeouts map to a Bangla "QR Print is waking up, retry in 30–60s" message. |
| Secret encryption | `apps/api/src/qrprint/crypto.ts` | AES-256-GCM (`v1:<iv>:<tag>:<ciphertext>`, base64url) for shop API keys and webhook secrets. Key material: `QRPRINT_STORAGE_KEY` or fallback `QRPRINT_ADMIN_TOKEN` (SHA-256 derived). |
| Webhook verification/parsing | `apps/api/src/qrprint/webhook.ts` | `sha256=<hex>` HMAC-SHA256 over the exact raw body using key `SHA256(webhook_secret)` (raw digest or lowercase hex; legacy raw-secret key also accepted for older QR Print builds), constant-time compare; validates event header/body, `shop_id`, `order` fields and status enum. |
| Service | `apps/api/src/qrprint/service.ts` | Role/ownership checks, overview aggregation with brief cache, connect/rotate/settings/print-link, webhook handler with `order_id` upsert, Bangla error mapping, local-ledger fallback. Every customer-facing URL (`customerUrl`, print link) is rebased onto `QRPRINT_PUBLIC_BASE_URL` (default `https://print.livocal.tech`); startup `migrateLegacyCustomerUrls()` auto-rewrites old saved `qrprint_shop_links.customer_url` rows (old `qr-print-cloud.onrender.com` host) in place, idempotently. |
| Routes | `apps/api/src/qrprint/routes.ts` | Staff endpoints + `POST /hooks/qrprint` (scoped raw buffer parser, 64KB body limit). Wired in `app.ts` and `server.ts` via `loadQrPrintService(process.env)`. |
| Database | `supabase/migrations/20261215770000_qrprint_integration.sql` | `qrprint_shop_links` (one per FormPilot shop, unique `qrprint_shop_id`, encrypted API key + webhook secret) and `qrprint_orders` (unique `order_id`, status check, indexes). RLS enabled; no `anon`/`authenticated` access; `service_role` only. |
| Web API client | `apps/web/src/staff/qrprint-api.ts` | Browser calls the FormPilot API with the staff Supabase access token; Bangla network/fallback errors. |
| Web UI | `apps/web/src/staff/QrPrintPanel.tsx` | Management section; wired into `StaffApp.tsx` at `/app/qrprint` for Owner/Admin only. |

### FormPilot API endpoints (staff auth, Owner/Admin only)

- `GET /v1/staff/qrprint/shops/:shopId/overview` → `{shop, connected, connection, summary, orders, ordersSource, settings, webhookConfigured, warnings}`. Summary/orders/settings are cached in memory for 15s/15s/30s per QR Print shop and invalidated on connect/rotate/settings/webhook. The response never includes API keys, webhook secrets or pairing tokens.
- `POST /v1/staff/qrprint/shops/:shopId/connect` body `{shopName?, replace?}` → creates the QR Print shop via admin API, stores the encrypted API key, registers `https://<api-origin>/hooks/qrprint` (when a webhook base URL is available) and stores the encrypted webhook secret. Returns `{shop, connection, pairingToken, warnings}` — **pairing token is returned once and never stored**.
- `POST /v1/staff/qrprint/shops/:shopId/rotate-key` → admin rotate; old key dies at QR Print; stores the new encrypted key. Never returns the key.
- `PUT /v1/staff/qrprint/shops/:shopId/settings` body `{pricesTaka: {"4","8","12","16","20","24"}, docBwPriceTaka, docColourPriceTaka, aiEditPriceTaka}` → validates positive numbers (≤100000, ≤2 decimals), allowed photo quantities only, no unknown keys; forwards to QR Print with `webhook_url`; persists returned `webhook_secret` once.
- `POST /v1/staff/qrprint/shops/:shopId/print-link` body `{ttlMinutes?}` (1..1440, default 30) → `{printUrl, expiresAt}`.
- `POST /hooks/qrprint` (no staff session) → `200 {ok:true}`; bad/missing signature `401`; unknown shop `404`; invalid payload/event `400`; idempotent by `order_id` (upsert).

Every staff endpoint first resolves the authenticated staff member, requires role `owner` or `admin`, and checks `shops.id = :shopId AND shops.organization_id = staff.tenantId` before any QR Print call.

## 3. Environment variables (server-only; never `VITE_*`)

| Variable | Required | Purpose |
|---|---|---|
| `QRPRINT_PUBLIC_BASE_URL` | Optional | **Central customer-facing link base** for QR codes, posters, customer pages and share/print links. Defaults to `https://print.livocal.tech`; HTTPS required (HTTP only for localhost tests), origin only (no path). Change this single variable to move domains later. |
| `QRPRINT_BASE_URL` | Optional | Server-to-server QR Print API base. Defaults to `https://print.livocal.tech`. HTTPS required (HTTP only for localhost tests). The old internal Render host `qr-print-cloud.onrender.com` may be set here only for API compatibility; it never affects customer-facing links. |
| `QRPRINT_ADMIN_TOKEN` | Yes for connect/rotate | Owner-supplied admin token (`X-Admin-Token`). Never hardcoded, never sent to the browser. If missing, connect/rotate return a Bangla 503 explaining `QRPRINT_ADMIN_TOKEN` is not configured. |
| `QRPRINT_STORAGE_KEY` | Optional | Stable key material (≥16 chars) for encrypting stored shop API keys/webhook secrets. Falls back to `QRPRINT_ADMIN_TOKEN`; setting a separate key keeps stored secrets readable if the admin token is rotated. |
| `QRPRINT_WEBHOOK_BASE_URL` | Recommended in hosted API | Public HTTPS origin of the FormPilot API (e.g. `https://api.formpilot.example`). The webhook URL becomes `<origin>/hooks/qrprint`. If unset, the API derives an HTTPS origin from `X-Forwarded-Host`/`X-Forwarded-Proto`/`Host` on connect and settings updates; local HTTP requests derive nothing and produce a Bangla warning. |

**Owner step (local):** add these lines to `C:\Users\rajsh\Form-Pilot-Ai\.env.local` yourself (do not paste the token in chat):

```dotenv
QRPRINT_PUBLIC_BASE_URL=https://print.livocal.tech
QRPRINT_BASE_URL=https://print.livocal.tech
QRPRINT_ADMIN_TOKEN=<paste owner admin token here>
# optional but recommended:
QRPRINT_STORAGE_KEY=<random 32+ character secret>
QRPRINT_WEBHOOK_BASE_URL=https://<public-api-origin>
```

**Existing saved shops:** on API startup, `qrprint_shop_links.customer_url` rows that still point to the old Render host are automatically rewritten to `QRPRINT_PUBLIC_BASE_URL` (for example `https://print.livocal.tech/s/shop-a4943803/`). No reconnect or manual edit is needed; the migration is idempotent and only logs counts, never URLs or secrets. If the internal QR Print API still requires the old Render host, set only `QRPRINT_BASE_URL` to that host; all customer QR/poster/share links still use `QRPRINT_PUBLIC_BASE_URL`.

Restart the API afterwards. For the hosted API, set the same variables in the API host's secret manager. Note the Vercel frontend cannot receive `/hooks/qrprint`; QR Print must call the public API host directly.

## 4. Webhook flow

1. QR Print posts JSON to `POST /hooks/qrprint` with `X-QRPrint-Event` and `X-QRPrint-Signature: sha256=<HMAC-SHA256(SHA256(webhook_secret), raw body)>` (key = SHA-256 digest of the webhook secret; the receiver also accepts the lowercase hex form of that key and the legacy raw-secret key).
2. The route parses the body as a raw buffer (encapsulated parser), the service validates the event header/body match, looks up the link by `shop_id`, decrypts the stored webhook secret, and verifies the signature in constant time.
3. The order is upserted into `qrprint_orders` on `order_id` (`resolution=merge-duplicates`), so retries (QR Print retries 3×) and later events for the same order update one row instead of duplicating. Status must be one of `pending|queued|printing|done|failed|cancelled`.
4. `200 {ok:true}` is returned right after the upsert.
5. When QR Print is unreachable or its summary/orders calls fail, the overview still returns connection info + local ledger orders from `qrprint_orders` with Bangla warnings.

## 5. Honest limits

- **QR Print persistence:** QR Print currently runs on Render free with an ephemeral disk; shops/keys/settings/ledger created through the API can be lost if that instance restarts/redeploys (only the main env-configured shop survives). That is why FormPilot keeps its own `qrprint_orders` ledger from webhooks. Use **"নতুন করে যুক্ত করুন"** (`replace: true`) if the QR Print shop disappears — it creates a new QR Print shop and pairing token while keeping local order history.
- **Rate limit:** QR Print allows 300 API calls / 10 min / IP. The overview cache (15s/15s/30s) and manual refresh keep call volume low; the UI does not auto-poll.
- **AI edit:** cannot be triggered through this API; approval stays in the QR Print desktop app.
- **No live cloud verification from this workspace:** automated acceptance checks run against an in-memory fake that implements the documented endpoints, one-time print links, webhook signing/retries and price changes. A live smoke test requires the owner's `QRPRINT_ADMIN_TOKEN`.

## 6. Acceptance checks (automated, `apps/api/src/qrprint/acceptance.test.ts`)

| Requirement | Result |
|---|---|
| Create a test shop from FormPilot API/UI; `customer_url` opens | Pass — connect returns shop + URL; fake customer page responds 200; UI test covers the connect flow and one-time pairing token. |
| Summary and orders load (empty is fine) | Pass — overview returns summary + live orders + settings; empty state covered. |
| Change a price in FormPilot; customer page shows the new price | Pass — PUT settings updates QR Print; customer page contains the new `12`-copy price. |
| One-time print link opens; second use fails | Pass — first GET 200, second GET 410. |
| Signed `print.done` webhook; duplicate delivery stores once; bad signature rejected | Pass — two identical signed deliveries → 1 row; bad/missing signature → 401; wrong event/malformed JSON → 400; unknown shop → 404; later event updates same row. |
| No API key/admin token in browser responses or page source | Pass — connect/overview/settings/rotate responses never contain the admin token, API key, webhook secret, or (after connect) pairing token; DB stores only `v1:` ciphertext; UI never receives secrets. |
| Customer QR/poster/share links use `https://print.livocal.tech` (old `qr-print-cloud.onrender.com` links rebased; saved old `customer_url` rows auto-migrated at API startup) | Pass — helper/acceptance tests cover default base, old-host rebasing (customer + print link), `QRPRINT_PUBLIC_BASE_URL` override, idempotent migration; live run screenshot QR decoded to `https://print.livocal.tech/s/shop-a4943803/` and the saved hosted row was rewritten in place. |
| Existing FormPilot tests/build still pass | See verification log in the commit/response. |

Run locally:

```powershell
pnpm --filter @formpilot/api exec vitest run src/qrprint
pnpm --filter @formpilot/web exec vitest run src/staff/QrPrintPanel.test.tsx
powershell -File C:\Users\rajsh\FormPilotLocal\test-pg-migrations.ps1 -Tests qrprint_integration.sql
```
