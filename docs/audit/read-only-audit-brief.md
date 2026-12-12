# Read-only Repository Audit Brief

## Objective
Determine what is actually present before implementation. Separate observed facts, assumptions, and recommendations.

## Audit steps
1. Record default branch and commit SHA.
2. Inventory tracked files, source code, manifests, lockfiles, migrations, tests, CI, deployment config, and docs.
3. Confirm actual framework, language, backend, database, and scripts from repository files.
4. Inspect auth, authorization, tenant scoping, secrets, consent, document access, AI boundaries, automation side effects, and test coverage where code exists.
5. Compare observed state against README, architecture, security baseline, database notes, and roadmap.
6. Do not modify files, install dependencies, run migrations, access cloud resources, or use credentials.

## Report format
- Executive summary and repository snapshot.
- File inventory and confirmed stack.
- Implemented / partial / missing requirements.
- Findings with severity, impact, evidence paths and line numbers.
- Security/privacy risks.
- Tests available vs. tests actually run.
- Conflicts and unresolved product questions.
- Prioritized implementation plan and dependencies.

## Stop condition
Stop after the report and wait for explicit human approval before implementation.
