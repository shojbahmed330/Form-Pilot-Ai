# FormPilot AI

FormPilot AI is an AI-assisted form preparation platform. The initial product direction is to help users organize profile information and documents, map them to supported forms, review the result, and explicitly approve any final submission.

## Current status

This repository starts as a **starter scaffold**, not a production application. Authentication, database schema, storage, AI providers, browser automation, consent workflows, and submission orchestration are not implemented yet.

## Technology direction

- React + Vite + TypeScript
- Supabase Cloud for Auth, PostgreSQL, and Storage (to be integrated after design and security review)
- TypeScript server API for privileged operations
- Isolated workers for document processing and permitted browser workflows
- Provider-neutral AI adapter

## Local development

Requirements: Node.js LTS and npm.

```bash
npm install
cp .env.example .env.local
npm run dev
```

Do not put secrets in Vite client-side variables. Only variables prefixed with `VITE_` are exposed to browser code.

## Safety principles

- Never commit credentials, API keys, database passwords, private keys, or customer documents.
- Never bypass CAPTCHA, OTP, payment, identity verification, rate limits, or website access controls.
- Treat AI output and uploaded documents as untrusted input.
- Require scoped user consent and a final review/approval of the exact application data before any external submission.
- Keep privileged Supabase operations on a trusted server, never in the browser.

## Project status

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/SECURITY.md](docs/SECURITY.md). This scaffold has not yet been installed, built, or runtime-tested.
