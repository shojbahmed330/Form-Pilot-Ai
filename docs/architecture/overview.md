# FormPilot AI — Architecture Overview

## Status
Planning specification with partial local implementation. It is not proof of production functionality. See `product-scope-correction.md` and the README for the current verified state.

## Intended product
An AI-assisted B2B2C agency and customer application-processing platform. It organizes reusable customer profiles and documents, extracts and maps data to the **existing fields of allowlisted third-party websites**, supports staff review, obtains exact customer approval, and submits through controlled browser automation.

It is not an AI form builder and does not create target forms or form-template experiences.

## Intended components
1. React + Vite + TypeScript web client.
2. Supabase Cloud for Auth, PostgreSQL, and Storage, after schema and security review.
3. Trusted TypeScript server API for privileged operations; no service-role key in browser code.
4. Provider-neutral AI adapter for extraction, field mapping, and drafting. Model output is untrusted and schema-validated.
5. Isolated worker for document processing and permitted browser submission to existing external websites.
6. Audit and observability for authorization decisions, consent, job state, and failures, while minimizing sensitive logs.

## Core workflow
Authenticate → select authorized workspace → provide purpose-specific consent → select profile/documents → AI extracts and maps values to an existing external site's fields → staff validate and review → customer approves the exact snapshot → permitted browser automation submits to the allowlisted site → record receipt and outcome.

No external form submission without explicit human approval of the exact submission.

## Trust boundaries
Browser/client to trusted API; API to Supabase; application to AI provider; worker to external websites; and one tenant/user to another. Each boundary needs authentication, authorization, validation, and data minimization.

## Non-functional requirements
Tenant isolation, least privilege, revocable consent, document version integrity, idempotent jobs, bounded retries/timeouts, cancellation, auditability, and accessible responsive UI.

## Open decisions
Workspace/tenant model; role matrix; supported sites and form types; consent and retention semantics; document lifecycle; worker queue/runtime; AI providers and data retention; billing/quotas; and applicable compliance obligations.
