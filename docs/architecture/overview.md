# FormPilot AI — Architecture Overview

## Status

Architecture target updated for the owner-approved **AI Application Autopilot** direction (2026-12-15). Existing repository implementation is partial foundation only; autopilot/orchestration/browser automation modules are not implemented yet. See [`ai-application-autopilot.md`](ai-application-autopilot.md) for the authoritative architecture.

## Intended product

FormPilot AI is an AI-powered B2B2C application-processing platform. An agency’s Operator gives a natural-language instruction (for example, “Apply for Karim to the CSE department at XYZ University”). The AI Autopilot discovers the target website and its requirements, compares them with the customer-owned profile/document vault, generates a secure QR/upload request for missing documents, uses AI extraction/mapping to fill every required field, applies the configured consent/authorization policy, and submits automatically through an isolated browser worker—recording receipts, evidence, and audit events.

It is not a form builder and does not create target forms.

## Core workflow

1. Operator sends instruction/message.
2. AI resolves customer, target institution/site, program/post, and plan.
3. AI discovers site/portal and extracts required fields, documents, formats, deadlines, and blockers.
4. Gap analyzer compares requirements with the customer vault/profile.
5. Missing items produce a secure QR/upload request; customer uploads; documents validate, scan, and enter the vault; job resumes.
6. AI extracts and maps vault data to the external form fields with provenance/confidence.
7. Immutable snapshot is generated; consent/authorization policy is verified; optional approval gate runs if configured.
8. Isolated browser worker fills/uploads/submits automatically to the approved integration.
9. Confirmation receipt, evidence, notification, and audit are recorded.

## Intended components

1. React + Vite + TypeScript Operator Console, Customer Portal, and Owner/Admin workspace.
2. Supabase Cloud for Auth, PostgreSQL/RLS, and private Storage.
3. Trusted TypeScript API for privileged operations; no service-role/secret key in browser code.
4. AI Orchestrator/workflow engine for durable jobs, stages, retries, QR document waits, and human handoffs.
5. AI site-discovery/requirements agent + versioned site integration registry.
6. Provider-neutral AI extraction/field-mapping adapter with schema validation and source/confidence.
7. Customer Document Vault with upload, validation, ClamAV scanning, immutable versions, and gap analysis.
8. Secure QR document-request/upload token service.
9. Isolated browser worker for form filling, uploads, submission, evidence, and kill switches.
10. Credential/session broker and human-handoff UI for login, account creation, CAPTCHA, OTP/MFA, payment, and identity checks.
11. Append-only audit, notification, evidence, and observability systems.

## Trust boundaries and safety constraints

Browser/client → trusted API → Supabase; API/orchestrator → AI provider; worker → approved external sites; tenant/customer boundaries. Every boundary requires authentication, authorization, schema validation, data minimization, and audit.

CAPTCHA/OTP/MFA/payment/identity/access-control bypass and bot-detection evasion are never permitted. Blockers pause the job for human handoff or manual-assisted fallback.

## Related documents

- [`ai-application-autopilot.md`](ai-application-autopilot.md)
- [`document-requirements-and-qr-upload.md`](document-requirements-and-qr-upload.md)
- [`site-automation-and-human-handoff.md`](site-automation-and-human-handoff.md)
- [`../phase-0/product-scope-correction.md`](../phase-0/product-scope-correction.md)
- [`../phase-0/browser-automation-policy.md`](../phase-0/browser-automation-policy.md)
- [`../phase-0/human-approval-workflow.md`](../phase-0/human-approval-workflow.md)
