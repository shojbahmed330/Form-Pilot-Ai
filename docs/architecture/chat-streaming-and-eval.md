# Chat streaming responses and AI intent benchmark

## True streaming response (SSE)

- Endpoint: `POST /v1/staff/chat/stream` (same JSON body/auth/context as `/v1/staff/chat/message`).
- Flow: the service executes/authorizes the action and persists the conversation first (so errors still return proper HTTP status codes and history is complete); then the route hijacks the response as `text/event-stream` and emits:
  - `event: start` — `{conversationId}`
  - `event: delta` — `{text}` chunks (18 chars, ~12ms apart) of the real assistant reply
  - `event: done` — the complete `ChatReply` JSON (cards: OTP/connected session/job/QR)
- Client: `apps/web/src/staff/chat-api.ts#sendStaffChatMessageStream` reads the stream via Fetch `ReadableStream`, appends deltas into an assistant message bubble with a blinking cursor, and replaces it with the final reply/cards on `done`. The non-stream `/v1/staff/chat/message` remains for fallback/tests.
- Notes: structured cards cannot stream before the action completes; streaming applies to the visible assistant text. Auth/CORS/rate limits/persistence are identical to the non-stream endpoint.
- Smoke: `C:\Users\rajsh\FormPilotLocal\smoke-chat-stream.mjs` (local) — HTTP 200, `text/event-stream`, 49 deltas, concatenated deltas exactly match final reply, conversation cleaned up.

## AI intent benchmark (OpenRouter)

- Shared prompt/parser: `apps/api/src/chat/chat-intent.ts` (`buildChatIntentPrompt`, `parseChatIntentOutput`) used by both production chat service and the benchmark (no prompt drift).
- Dataset: `apps/api/src/chat/eval/chat-intent-cases.json` — 30 cases covering English/Banglish/Bengali: settings, org rename/slug, security settings, shops, staff list/invite/role/remove, connect customer by email/phone, apply, status/advance/approve, site check/request/approve, disconnect/cancel OTP, unknown/ambiguous, and a follow-up using conversation history.
- Runner: `node scripts/eval-chat-intent.mjs --min-accuracy=0.8` or `pnpm eval:chat-intent` (builds API first). Loads `.env.local`, calls OpenRouter with the production intent prompt, checks intent + expected fields + clarification behavior for ambiguous cases, prints per-case results, writes a JSON report (`FORMPILOT_EVAL_REPORT` or `chat-intent-eval-report.json`), exits non-zero below threshold.
- Baseline result (2026-12-29, `deepseek/deepseek-v4.1-flash-1214`): **100% (30/30)** after prompt clarification rule, avg ~1.5s/case. Typical latency 0.8–2.3s.
- Recommendation: rerun `pnpm eval:chat-intent` after changing model/prompt/AI provider; keep dataset updated with real anonymized operator phrases (English/Banglish/Bengali) and prompt-injection/permission cases as the product grows.
