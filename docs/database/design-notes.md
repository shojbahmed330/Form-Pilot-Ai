# Database Design Notes

## Status
Design notes only. No SQL migration is supplied or validated by this document.

## Intended platform
Supabase PostgreSQL and Auth, with Storage for documents. RLS is mandatory for client-accessible data; Storage policies must be reviewed separately.

## Data domains to design
Workspaces/memberships; user profiles; forms/templates/field definitions; application/submission records; consent and policy versions; document metadata and immutable versions; automation jobs/attempts/state transitions; and audit/security events.

## Migration rules
- Ordered, immutable migrations; corrections go into new migrations.
- Separate PostgreSQL enum/type changes into a preceding migration when transaction semantics require it.
- Document prerequisites and rollback limitations.
- Test on disposable PostgreSQL/Supabase before any hosted development or production target.
- Use synthetic fixtures only.
- Never apply draft migrations to production.

## RLS/function rules
- Explicit policies for each operation and role.
- Never trust client-supplied tenant/user IDs without deriving and checking identity server-side.
- SECURITY DEFINER functions require a safe search_path, restricted EXECUTE grants, and explicit caller authorization.
- Missing JWT claims must fail closed.
- Storage policies must scope bucket, object path, tenant/user, and operation.

## Runtime validation
Apply migrations to a clean disposable database; test upgrade paths; run pgTAP; exercise RLS using separate authenticated users; test Storage operations; and test consent revocation, concurrency, and idempotency. Record actual command output.
