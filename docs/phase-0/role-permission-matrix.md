# FormPilot AI — Role and Permission Matrix

**Status:** Proposed; product scope corrected 2026-12-14
**Version:** 1.2
**Last updated:** 2026-12-14
**Related:** `rls-policy-matrix.md`, `human-approval-workflow.md`, `product-scope-correction.md`
**Implementation state:** Not implemented. Form-template authoring is not a product permission; external application preparation is.

---

## 1. Principals

| Principal | Type | Scope |
|---|---|---|
| **Owner** | Staff | Entire organization (tenant) |
| **Admin** | Staff | Entire organization, except Owner-only actions |
| **Operator** | Staff | Assigned customers only |
| **Reviewer** | Staff | Assigned customers only |
| **Customer** | Portal | Own customer record only |
| **Worker** | System | One job, one tenant, one application |
| **System** | Service | Explicit, audited operations |

Customer is **not** an organization member role. Customer permissions are a separate authorization branch.

## 2. Role definitions

| Role | Responsibility | Explicit limits |
|---|---|---|
| **Owner** | Owns the business, billing, ownership transfer, organization deletion, final configuration | Cannot grant customer consent or customer approval; cannot bypass internal review |
| **Admin** | Manages staff, customers, settings, integrations, operations | Cannot remove/demote Owner; cannot delete organization; cannot grant customer consent/approval; cannot record internal approval (MVP uses one role per membership) |
| **Operator** | Creates/edits customers, documents, applications; runs AI; prepares submissions | Assigned customers only; cannot record internal approval; cannot approve as customer; cannot submit without both approvals |
| **Reviewer** | Verifies values and records internal approval; annotates/returns for changes | Assigned customers only; cannot silently edit values; cannot submit; cannot approve as customer |
| **Customer** | Grants/revokes consent, accepts service agreement, reviews and approves exact snapshot, accesses own data | Own record only; no staff access; cannot edit application values |

**MVP role model:** one role per organization membership. A person needing both Operator and Reviewer duties requires two memberships or an explicit role-model change (not approved). `[Proposed]`

## 3. Permission matrix

Legend: **✓** allowed; **A** assigned customers only; **O** own record only; **—** denied; **N/A** not a staff action.

| Capability | Owner | Admin | Operator | Reviewer | Customer |
|---|---|---|---|---|---|
| View organization dashboard | ✓ | ✓ | ✓ | ✓ | — |
| Edit organization settings | ✓ | ✓ | — | — | — |
| Manage billing | ✓ | — | — | — | — |
| Transfer ownership | ✓ | — | — | — | — |
| Delete organization | ✓ | — | — | — | — |
| Manage integrations/allowlist | ✓ | ✓ | — | — | — |
| Emergency kill switch | ✓ | ✓ | — | — | — |
| Invite staff | ✓ | ✓ | — | — | — |
| Remove staff | ✓ | ✓ (not Owner) | — | — | — |
| Assign staff roles | ✓ | ✓ (Operator/Reviewer only) | — | — | — |
| Create customer | ✓ | ✓ | ✓ | — | — |
| View all customers | ✓ | ✓ | — | — | — |
| View assigned customers | ✓ | ✓ | A | A | — |
| View own customer record | — | — | — | — | O |
| View service agreement status | ✓ | ✓ | A | A | O |
| Record service agreement acceptance (assisted) | ✓ | ✓ | A | — | — |
| Accept service agreement | — | — | — | — | O |
| Edit customer profile | ✓ | ✓ | A | — | O (limited via RPC) |
| Delete customer (request/soft) | ✓ | ✓ | — | — | Request only |
| Assign Operator/Reviewer | ✓ | ✓ | — | — | — |
| Upload document | ✓ | ✓ | A | — | O |
| View/download document | ✓ | ✓ | A | A | O |
| Delete document/version (soft delete via Owner/Admin RPC) | ✓ | ✓ | — | — | O (request/soft) |
| Manage retention/legal hold | ✓ | ✓ | — | — | — |
| Create external application | ✓ | ✓ | A | - | - |
| Edit application values | ✓ | ✓ | A | — | — |
| Run AI extraction | ✓ | ✓ | A | — | — |
| Run AI form mapping | ✓ | ✓ | A | — | — |
| View application | ✓ | ✓ | A | A | O |
| Annotate/request changes | ✓ | ✓ | — | A | — |
| Record internal review | — | — | — | A | — |
| Record internal approval | — | — | — | A | — |
| Grant consent | — | — | — | — | ✓ only |
| Revoke consent | — | — | — | — | ✓ only |
| Approve final snapshot | — | — | — | — | ✓ only |
| Trigger external submission | ✓ | ✓ | A | — | — |
| Cancel AI/submission job | ✓ | ✓ | A | — | Request |
| View audit log (tenant-wide) | ✓ | ✓ | — | — | — |
| View own actions | ✓ | ✓ | ✓ | ✓ | — |
| View assigned application history | — | — | A | A | — |
| View own consent/approval history | — | — | — | — | O |
| Export customer data | ✓ | ✓ | — | — | O |
| View internal notes | ✓ | ✓ | A | A | — |

## 4. Corrections to v0.2

| Issue | v0.2 | Correction |
|---|---|---|
| Internal approval contradiction | Owner/Admin had “✓ C” for review/approval while approval was defined as Reviewer-only | Only an assigned Reviewer may record internal review/approval. Owner/Admin cannot approve by role. |
| Solo-operator exception | v0.2 proposed Owner/Admin self-review with a flag | Not approved. Default requires a distinct Reviewer. Solo-operator handling is U-16. |
| Customer profile edits | “O (limited)” implied direct row update | Customer edits go through a server RPC that permits only designated fields. |
| Reviewer edits | “annotate only” in one place, ambiguous elsewhere | Reviewer can annotate and request changes; cannot alter submitted values. Any edit by anyone creates a new value version and invalidates approvals. |
| Submission role | “Owner/Admin/Operator” plus Reviewer exclusion | Confirm Reviewer cannot submit; Owner/Admin/assigned Operator may submit only after both approvals. |
| Audit scope | Broad “own actions” | Operators see own actions; Reviewers see assigned application history; Customers see own consent/approval history. |
| Service agreement vs consent | Not distinguished in permissions | Service agreement acceptance is separate from consent; customer accepts, staff-assisted acceptance requires evidence; neither authorizes AI/submission. |

## 5. Separation of duties

1. **Preparer ≠ Reviewer** for external submission.
2. **Reviewer ≠ Customer**; internal review does not replace customer approval.
3. **Customer approval is mandatory** before submission.
4. **Submitter ≠ Reviewer**; submission is performed by Owner/Admin/assigned Operator.
5. **Owner/Admin cannot grant customer consent or approve as customer**.
6. **No single actor can both prepare and internally approve** an application submitted externally.
7. **Break-glass** is not part of MVP. Any emergency override requires a separate approved design and audit.

## 6. Assignment rules

- Owner/Admin can assign Operators and Reviewers to a customer.
- An Operator/Reviewer cannot access an unassigned customer, even within the same tenant.
- Assignment removal is immediate; in-flight jobs must revalidate.
- A Reviewer must be assigned before recording approval.
- The API returns 404 for unassigned resources to reduce enumeration.

## 7. Approval authority

| Approval | Actor | Constraints |
|---|---|---|
| Internal review | Assigned Reviewer | Not preparer; snapshot current; application in `awaiting_internal_review` |
| Customer approval | Customer portal user | Own customer; active `external_submission` consent; snapshot current; unexpired |
| Submission | Owner/Admin/assigned Operator | Both active approvals; snapshot hash matches; integration enabled; consent active; unexpired |

## 8. Solo-operator and small-business edge cases

The approved model requires internal review plus customer approval. A one-person agency may not have a second staff member.

**Status: Unresolved (U-16).** Options that require explicit approval:

- Invite a second staff member/contractor as Reviewer.
- Require customer-only approval and drop internal review (would weaken the approved rule; not recommended).
- Allow Owner self-review with a conspicuous `self_review` flag and audit (v0.2 proposal; not approved).
- Use a platform-provided reviewer service (new product scope; not approved).

Until resolved, the documented default is **distinct Reviewer required**. The Phase 1 foundation can proceed; this blocks Phase 9 acceptance, not repository scaffolding.

## 9. Edge cases

| Case | Rule |
|---|---|
| Last Owner | Cannot be removed/demoted |
| Admin removes Owner | Denied |
| Owner tries to approve as customer | Denied |
| Reviewer prepared the application | Cannot approve |
| Operator deletes document | Denied; request Owner/Admin |
| Customer edits passport number | Denied unless field is explicitly self-service |
| Removed staff session | Rejected on next request |
| Customer portal link forwarded | OTP/expiry/notification; flag |
| Reviewer edits value then approves | Edit invalidates review; must re-review a new snapshot |
| Customer revokes consent during review | Approval invalid; job blocked |

## 10. Enforcement mapping

| Permission area | API | RLS | Storage | Worker |
|---|---|---|---|---|
| Tenant scope | Required | Required | Path | Job token |
| Assignment scope | Required | Required | Path + policy | Job token |
| Internal approval | Required | Required | — | — |
| Customer consent/approval | Required | Required | — | Recheck |
| Submission | Required | — | — | Recheck |
| Audit | Required | Read policies | — | Emit |

## 11. Cross-check with RLS

Every row in §3 maps to a predicate in `rls-policy-matrix.md`. In particular:

- `can_access_customer` covers Owner/Admin, assigned staff, and customer own.
- `can_manage_customer` covers Owner/Admin and assigned Operator.
- `is_reviewer_for` excludes the preparer.
- Customer consent/approval inserts are customer-only.
- Audit read scope matches §3.

Any mismatch is a defect to resolve before Phase 2.
