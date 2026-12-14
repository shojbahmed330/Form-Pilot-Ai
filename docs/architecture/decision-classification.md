# Task 20 — Unresolved Decision Classification

**Status:** Classification and engineering routing only. Existing approvals are unchanged; no item is converted to Approved.
**Date:** 2026-12-15
**Source register:** [`../phase-0/unresolved-decisions.md`](../phase-0/unresolved-decisions.md)

## Classes

- **A** — required before current UI development
- **B** — required before backend integration
- **C** — required before Document Vault implementation
- **D** — required before AI/automation integration
- **E** — required before production launch
- **F** — future enhancement / deferred

No unresolved item currently blocks the existing Customer Portal foundation (settings/access/support); class A is intentionally empty. Honest disconnected/blocked UI states are used instead of inventing backend behavior.

## Unresolved U-items

| ID | Decision | Class | Disposition / engineering note |
|---|---|---|---|
| U-01 | External sites/form families | D | Product + legal decision before automation; no site work now |
| U-02 | AI provider/model/region/retention | D | Product/security/legal before any AI integration |
| U-03E | Production hosting provider | E | Infrastructure decision before launch |
| U-04 | Customer identity verification level | B/E | Verification method before badge/verification UI; current profile uses unverified |
| U-05 | Assisted consent evidence/witness | B | Required for shop-assisted onboarding/upload consent |
| U-06 | Guardian/minor consent | E | Legal policy; exclude minors until decided |
| U-08 | Controller/processor, DPA, jurisdictions | E/C | Legal basis/DPA before document storage production |
| U-09 | Billing in MVP | F | Deferred; no billing UI |
| U-10 | Export formats | F | Deferred; no export UI |
| U-11 | Reviewer edit vs annotate | B | Engineering baseline: annotate/request changes only |
| U-12 | Customer portability | E/F | Product/legal later |
| U-13 | Notification channels | B | Provider/config decision; no notifications backend now |
| U-14 | Localization/WCAG target | E | English/current responsive foundation now; formal audit before launch |
| U-15 | Pricing/unit economics | F | Business decision |
| U-16 | Solo-operator review | E | Default distinct Reviewer remains; affects final reviewer operations |
| U-17 | Approval expiry duration | E | Configure per approval workflow before launch |
| U-18 | Customer self-service profile fields | B | Current allowlisted fields continue; changes require backend review |
| U-19R | Remaining file limits | C | Engineering defaults recorded in final decision closure; configurable, not owner-approved quotas |
| U-20 | Staff MFA policy | B/E | Security policy before staff workspaces launch |
| U-21 | Audit retention/access | C/E | Append-only audit UI/backend later; retention legal review |
| U-22 | AI cost caps/quotas | D | Deferred with AI provider work |
| U-23 | Submission evidence retention | E | Legal/retention review before submission launch |
| U-24 | Organization deletion grace period | E | Required before production org deletion |
| U-25 | Data residency region | E | Legal/infrastructure before launch |
| U-27 | Email provider | B/E | Required before production transactional email |
| U-30 | High-risk site dual approval | E | Policy before high-risk site automation |
| U-31 | Consent validity periods | B/E | Grants UI displays existing expiry; policy needed for issuance/revocation |
| U-32 | Multiple Owners | E | Not blocking current single-owner model |
| U-33 | Service agreement/document-storage legal basis | E/C | Legal review before production vault/consent enforcement |

Approved items preserved (not reopened): A-27 global customer identity/owned vault, A-28/U-07 deletion, U-19 sizes, U-26 ClamAV, U-28 registration/upload, U-29 audit integrity.

## Proposed P-items

| ID | Proposal | Class | Disposition |
|---|---|---|---|
| P-01 | Remove personal workspace; one-person business is an org | F | No personal workspace built; retain org model |
| P-02 | Customer portal identity required for consent | B | Portal auth exists; backend enforcement later |
| P-03 | Customer is not an organization role | B | Matches current separate portal/staff boundary |
| P-04 | `tenant_id` canonical column | B | Existing schema naming retained; new staff schema later |
| P-05 | Approval binds snapshot/integration/expiry | B | Approval backend not built |
| P-06 | Assisted consent requires evidence+witness | B | Deferred with U-05 |
| P-07 | No external-site password storage in MVP | D/E | Matches policy; no credential UI |
| P-08 | Staff MFA | B/E | Deferred with U-20; no staff login UI yet |
| P-09 | AI runs asynchronously via worker | D | Deferred with AI phase |
| P-10 | Private buckets + short-lived signed URLs | C | Existing avatar bucket private; vault later |
| P-11 | Monorepo separate web/api/worker | F | Already implemented |
| P-12 | Provider-neutral AI adapter | D | Deferred with AI phase |
| P-13 | Only assigned Reviewer records internal approval | B | Matches role contract; UI/backend later |
| P-14 | Reviewer annotates/returns, does not edit values | B | Matches role contract; UI/backend later |
| P-18 | Customer profile updates via allowlisted RPC | B | Already implemented for current fields |
| P-19 | Service agreement recorded separately from consent | B | Deferred with legal basis |
| P-22 | pg-boss queue baseline | D/E | Queue backend selection deferred |

## Action rule

UI work proceeds where data/backend exists (profile, document metadata read, settings, access-grant read, support). Screens whose backend/schema is absent show explicit blocked/not-connected states; they are not reported as functional features. Staff dashboards require D-07 organization/member/assignment schema before real implementation.
