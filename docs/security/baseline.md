# Security and Privacy Baseline

This is a design checklist, not a completed security audit.

- Deny by default and apply least privilege.
- Enforce authorization and tenant isolation in trusted server/database layers.
- Never expose Supabase service-role credentials or other secrets in browser code or VITE_ variables.
- Enable and test RLS on every client-accessible table.
- Treat missing identity/role/consent claims as denial, not permission.
- Make consent purpose-specific, versioned, timestamped, attributable, and revocable.
- Define revocation behavior for queued jobs and already-generated outputs.
- Store documents under scoped, non-guessable paths; validate type, size, and content.
- Prevent silent overwrite; use immutable/versioned objects and metadata.
- Authorize every upload, download, update, and delete independently.
- Validate AI output against strict schemas; defend against prompt injection in documents and webpages.
- Minimize data sent to AI providers and document provider retention/region.
- Isolate browser contexts per user/job; enforce allowlists, timeouts, rate limits, cancellation, and audit events.
- Never bypass CAPTCHA, OTP, payment, identity verification, or website restrictions.
- Require human review and approval before consequential external submission.

## Required tests
Anonymous denial; cross-user and cross-tenant isolation; role escalation rejection; missing/revoked consent denial; document overwrite/version integrity; unauthorized Storage access; QR token expiry/replay if QR flows are implemented; duplicate submission/idempotency; concurrent retries; and worker cancellation.

## Release gate
No production release until tests run in a disposable environment, high-severity findings are resolved, secrets handling is reviewed, and a human approves release. Clearly distinguish static review from runtime tests.
