# Product Scope Correction — External Application Processing

**Date:** 2026-12-14

**Status:** Corrective product definition. Supersedes conflicting “form builder” language in earlier Phase 0 documents.

---

## 1. What FormPilot AI is

FormPilot AI is an **AI-assisted B2B2C agency and customer application-processing platform**.

Agencies use it to prepare and submit customer applications to **existing third-party websites**. The platform does not create the target forms, form templates, or form-builder experiences.

The product value is:

- one permanent customer identity and reusable profile across authorized agencies;
- a supporting customer Document Vault for reusable documents;
- AI extraction and field mapping from customer-provided documents;
- staff review and correction;
- exact customer approval of the submission snapshot;
- controlled browser automation against allowlisted external websites;
- audit evidence and submission outcomes.

## 2. Correct workflow

1. An agency registers and creates its workspace.
2. The agency manages multiple customers.
3. Each customer has a permanent global Customer ID.
4. Customer information can be reused across authorized agencies.
5. Staff prepare an application for an existing external website.
6. AI extracts information from customer-provided documents and maps it to the external site's existing fields.
7. AI preserves source references and confidence; it never invents missing personal data.
8. Staff review the prepared application.
9. The customer approves the exact application data snapshot.
10. Controlled browser automation submits the approved snapshot to the external website.
11. Submission results and evidence are recorded for audit.

## 3. Module roles

| Module | Role | Status |
|---|---|---|
| Agency workspace and staff roles | Tenant boundary, assignments, review, submission control | Designed; organization/staff persistence not implemented |
| Permanent Customer ID | Global identity independent of any agency | Contracts and local schema implemented/tested |
| Customer Master Profile | Versioned reusable customer information | Contracts and local schema implemented/tested; portal WIP |
| Customer Document Vault | Supporting reusable document storage; not the primary product | Contracts implemented; persistence/upload/scanner not implemented |
| AI extraction and mapping | Read source documents and map values to existing external fields; source/confidence required | Designed; provider and runtime not implemented |
| Human review | Staff verify sources, values, and missing information | Designed; workflow not implemented |
| Customer approval | Approve the exact immutable snapshot | Designed; approval persistence not implemented |
| Browser automation | Submit approved applications to allowlisted external websites | Designed; worker runtime/browser automation not implemented |
| Audit and evidence | Record consent, approvals, submissions, and outcomes | Designed; audit persistence not implemented |
| Customer deletion lifecycle | Revoke access, purge data, restore protection | Implemented and locally tested; managed-backup physical deletion not guaranteed |

## 4. Explicit non-goals

- An AI form builder or drag-and-drop form designer.
- A public form-link builder or form-template marketplace.
- Replacing third-party application websites.
- Unbounded open-web automation.
- Bypassing CAPTCHA, OTP, payment, identity verification, or site access controls.
- Treating AI output as truth without source, confidence, and human review.
- Treating a Customer ID as authorization.
- Treating the Document Vault as the main product.

## 5. Documentation corrections

The following documents are corrected or clarified by this record:

- `product-requirements.md` — external application processing replaces custom form-builder requirements.
- `mvp-scope.md` — Module A is external application processing, not a custom form builder.
- `human-approval-workflow.md` — approval targets an external application snapshot; no custom-form submission path.
- `role-permission-matrix.md` — form-template authoring rows removed; application preparation/review/submission rows remain.
- `database-data-dictionary.md` and `database-erd.md` — application snapshots target an external integration; no custom-form submission path.
- `phase-0-summary.md` and `phase-0-technical-audit.md` — custom-form references corrected.
- `README.md` — current implementation and product scope aligned with this record.
- `document-lifecycle.md` — Document Vault described as a supporting capability.

Historical execution reports in `answer.md` remain point-in-time records and are not rewritten.

## 6. Implementation status vocabulary

- **Implemented and verified:** code/schema exists and was executed locally with evidence.
- **Partially implemented:** some code/schema exists, but the end-to-end feature is incomplete.
- **Designed but not implemented:** specification exists; no working implementation.
- **Not implemented:** no code or schema.
- **Blocked / awaiting external verification:** depends on credentials, provider behavior, legal decisions, or infrastructure that is not available.

No local synthetic test is presented as production verification.
