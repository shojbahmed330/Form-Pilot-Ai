# UI Implementation Tracker

**Status:** Living tracker after Task 20; AI Application Autopilot architecture added 2026-12-15 (A-28, implementation not built).
**Date:** 2026-12-15
**Baseline:** `e6f1289` + Task 20 (`716aece`) + Task 19 A5 continuation (`695fbe2`, docs `434c194`/`e9e1079`).

Status: **Done** (real data/action, tested), **Partial** (real data but incomplete actions), **Blocked** (backend/schema missing), **Planned**.

## Customer Portal

| Screen | Route | Status | Evidence/notes |
|---|---|---|---|
| Registration | `/portal/register` | Done | Supabase sign-up + confirmation |
| Login | `/portal/login` | Done | Session, safe returnTo |
| Forgot/reset password | `/portal/forgot-password`, `/reset-password` | Done | Recovery flow |
| Overview | `/portal` | Partial | Live document count; applications/activity summaries remain sample-labeled while dedicated pages are real |
| Profile | `/portal/profile` | Partial | Real load/save versioned fields; avatar/verification absent |
| Documents | `/portal/documents` | Partial | Real metadata read only; no vault/upload/status |
| Account settings | `/portal/settings` | Done | Real email/password update when Supabase configured; deletion API explicitly not connected |
| Access & consent | `/portal/access` | Partial | Real `shop_access_grants` read + customer revoke RPC/UI; migration hosted-applied and RLS tested |
| Support | `/portal/support` | Done | Honest support guidance; no fake ticket backend |
| Applications | `/portal/applications` | Partial | Real list + status history UI; migration hosted-applied and RLS tested |
| Application details/tracking | `/portal/applications` (inline) | Partial | Status history inline; no separate detail route or approval actions |
| Customer approval | `/portal/applications` | Done | Customer Approve/Request changes RPC/UI bound to latest immutable `application_snapshots` row; hosted-applied, local RLS tested |
| Notifications | `/portal/notifications` | Done | Real `customer_notifications` table/RLS + trigger from staff/system status changes + read RPCs; page + header bell link; hosted-applied, local RLS tested |
| Activity history | `/portal/activity` | Done | Real `customer_activity` view/UI (status history, grants, profile versions); hosted-applied, local RLS tested |
| Account deletion request | `/portal/settings` | Partial | Confirm → `customer_request_account_deletion()` RPC/UI; migration local-tested, hosted pending; immediate block + 7-day max shown |
| Avatar upload | — | Blocked | API helper exists; no UI/policy approval |

## Staff / Platform

| Workspace | Status | Blocker |
|---|---|---|
| Owner dashboard | Done | Overview/staff/customers/settings; member role/remove, invitation create/revoke/accept, assignment add/remove, org settings, security & retention settings (invitation enforcement), immutable audit trail (hosted-applied; local RLS tested) |
| Admin dashboard | Partial | Same read/write basics with Owner-only restrictions enforced by RPC; audit/security/retention settings and audit list available to Owner/Admin |
| Operator workspace | Done | Application create/submit, field add/delete, derived task queue with missing-information/changes/rejected-field/submit tasks (hosted-applied; local RLS tested) |
| Reviewer workspace | Done | Review queue + internal approve/change-request, field verify/reject, internal review history UI (hosted-applied; local RLS tested) |
| Platform Admin | Not required | Not approved for MVP; separate product decision required |

## Next implementation units

1. Owner decisions OD-01…OD-08 for the approved AI Application Autopilot architecture (`docs/architecture/ai-application-autopilot.md`) — auto-submit authority, site discovery/execution policy, credential/session handling, CAPTCHA/OTP/payment/identity handoff UX, QR token policy, AI provider U-02, ToS/evidence retention, high-risk approval.
2. Document Vault upload/validation/ClamAV/version persistence and customer QR document-request flow (`docs/architecture/document-requirements-and-qr-upload.md`).
3. Site integration registry, AI requirements/gap engine, provider-neutral AI extraction/mapping, isolated browser worker, human handoff and submission evidence (`docs/architecture/site-automation-and-human-handoff.md`).
4. Hosted SQL RLS rollback tests for the 10 newly applied migrations (local 16/16 pass; hosted read-only schema check passed, new tables 0 rows).
5. Configure `.env.local` publishable key (never secret keys in `VITE_*`) and verify live browser Supabase auth when owner rotation is complete.
6. Update Overview sample-labeled application/activity summaries to use the now-real pages/APIs if desired.
