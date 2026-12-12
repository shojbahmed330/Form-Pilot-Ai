# OpenCode Run Instructions — Read-only Audit

## Goal
Perform an independent read-only audit of the checked-out FormPilot AI repository. Validate or correct the findings in `docs/audit/initial-static-audit-report.md`.

## Required reading
Read `AGENTS.md`, `README.md`, and all relevant files under `docs/`, especially:
- `docs/audit/read-only-audit-brief.md`
- `docs/audit/initial-static-audit-report.md`
- `docs/architecture/overview.md`
- `docs/security/baseline.md`
- `docs/database/design-notes.md`
- `docs/roadmap/implementation-plan.md`
- `docs/decisions/open-questions.md`

## Strict read-only constraints
- Do not edit, create, delete, rename, or format files.
- Do not install dependencies or run package installation commands.
- Do not run migrations or SQL.
- Do not connect to Supabase, cloud services, external websites, or production systems.
- Do not access, request, print, or infer secrets.
- Do not run deployment or submission actions.
- Do not start implementation, even for apparently obvious missing files.

You may inspect tracked files, git status/log, package manifests, configuration, source, and tests using read-only commands. If a command could mutate state or access a network, do not run it.

## Audit tasks
1. Record branch, commit SHA, and working-tree status.
2. Inventory all tracked files.
3. Confirm framework, scripts, dependencies, and entry points.
4. Identify implemented, partial, and missing features.
5. Inspect authentication, authorization, tenant isolation, consent, documents, AI boundaries, automation, and secret handling wherever code exists.
6. Review docs for contradictions, missing prerequisites, and unresolved decisions.
7. Verify whether the initial static report is accurate. Mark each finding as confirmed, corrected, or not verifiable, with path and line evidence.
8. Assess whether a build/typecheck/test could be run without installing dependencies; if not, explain why and do not install anything.
9. Recommend a prioritized implementation sequence with dependencies and acceptance criteria.

## Required output
Return a Markdown report with:
- Repository snapshot
- Inventory
- Confirmed technology stack
- Implemented / partial / missing feature matrix
- Findings ranked Critical / High / Medium / Low / Info
- Evidence paths and line numbers
- Security and privacy review
- Tests available vs. tests actually executed
- Comparison against `initial-static-audit-report.md`
- Open product/architecture decisions
- Prioritized implementation plan
- Explicit list of actions not performed due to read-only constraints

## Stop condition
After producing the report in the chat, stop. Do not write the report into the repository and do not implement fixes. Wait for explicit human approval.
