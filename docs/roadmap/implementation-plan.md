# Provisional Implementation Roadmap

Reorder only after the read-only audit and human approval.

0. **Read-only audit:** inventory repository, inspect code/config/tests, compare against requirements, report evidence and risks. No edits.
1. **Product/security decisions:** confirm workflows, tenancy, role matrix, consent lifecycle, document retention, and human approval boundaries.
2. **Database foundation:** schema, migrations, RLS, Storage policies, pgTAP; validate on disposable PostgreSQL.
3. **Application foundation:** React/Vite/TypeScript quality tooling, authentication, sessions, role-aware navigation.
4. **Core workflows:** workspace, customer identity/profile, consent, supporting document vault, external-site application preparation and review.
5. **AI services:** provider adapter, structured extraction/mapping, schema validation, human review, privacy/cost controls.
6. **Automation:** isolated worker, queue/state machine, scoped browser contexts, allowlisted external-site submission, safe retries, cancellation, human approval before submission.
7. **Quality/operations:** unit/integration/RLS/Storage/E2E tests, security review, monitoring, backups, retention, incident procedures.
8. **Release:** resolve blockers, verify secrets/access/recovery, stage deployment, obtain explicit production approval.

A specification or generated test file is not proof of implementation or a test passing.
