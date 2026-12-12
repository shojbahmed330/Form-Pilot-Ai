# FormPilot AI

FormPilot AI is an AI-assisted form preparation platform. It is intended to help users organize profile information and documents, map them to supported forms, review the result, and explicitly approve any final external submission.

## Current status

This repository is a **starter scaffold plus planning documentation**, not a completed or production-ready application. Authentication, database schema, storage workflows, AI providers, browser automation, consent workflows, and submission orchestration must be verified against the actual source code. Do not assume they are implemented.

## Technology direction

- React + Vite + TypeScript
- Supabase Cloud for Auth, PostgreSQL, and Storage, subject to design and security validation
- Trusted TypeScript server API for privileged operations
- Isolated workers for document processing and permitted browser workflows
- Provider-neutral AI adapter

## Start here

- [Agent instructions](AGENTS.md)
- [Architecture overview](docs/architecture/overview.md)
- [Security baseline](docs/security/baseline.md)
- [Database design notes](docs/database/design-notes.md)
- [Read-only audit brief](docs/audit/read-only-audit-brief.md)
- [Implementation roadmap](docs/roadmap/implementation-plan.md)
- [Open decisions](docs/decisions/open-questions.md)

## Local development

Requirements: Node.js LTS and npm.

```bash
npm install
cp .env.example .env.local
npm run dev
```

Check the actual repository for an environment template before copying it. Never put secrets in Vite client-side variables; variables prefixed with `VITE_` are exposed to browser code.

## Safety principles

- Never commit credentials, API keys, database passwords, private keys, or customer documents.
- Never bypass CAPTCHA, OTP, payment, identity verification, rate limits, or website access controls.
- Treat AI output and uploaded documents as untrusted input.
- Require scoped user consent and final review/approval of the exact application data before any external submission.
- Keep privileged Supabase operations on a trusted server, never in the browser.
- Do not run migrations against hosted Supabase until they have passed disposable runtime validation and the exact target is approved.

## Validation status

The documentation in this repository is a planning baseline. It does not establish that the application builds, that migrations run, or that security tests pass. See the audit brief and roadmap for the next steps.
