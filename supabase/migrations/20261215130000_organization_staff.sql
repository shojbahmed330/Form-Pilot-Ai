-- Task 20: organization, shop, staff membership, assignment and invitation
-- foundation for D-07 staff authorization.
--
-- This migration is additive. Writes remain service-role/trusted-API only;
-- authenticated users receive select policies for their own organization.
-- shop_customer_links existing FK backfill is deferred until organization
-- data exists.

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) > 0),
  slug text,
  status text not null default 'active'
    check (status in ('active', 'suspended', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint organizations_slug_not_blank
    check (slug is null or length(btrim(slug)) > 0),
  constraint organizations_slug_key unique (slug)
);

comment on table public.organizations is
  'Tenant/organization root for staff workspaces. Created/updated by trusted API only.';

create table public.shops (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations (id) on delete cascade,
  name text not null check (length(btrim(name)) > 0),
  status text not null default 'active'
    check (status in ('active', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint shops_organization_id_id_key unique (organization_id, id)
);

comment on table public.shops is
  'Shop/branch within an organization. shop_customer_links.shop_id FK backfill is deferred.';

create index shops_organization_idx on public.shops (organization_id, status);

create table public.organization_members (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations (id) on delete cascade,
  auth_user_id uuid not null,
  display_name text,
  role text not null
    check (role in ('owner', 'admin', 'operator', 'reviewer')),
  status text not null default 'invited'
    check (status in ('invited', 'active', 'suspended', 'removed')),
  default_shop_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint organization_members_organization_id_id_key unique (organization_id, id),
  constraint organization_members_organization_auth_key
    unique (organization_id, auth_user_id),
  constraint organization_members_display_name_not_blank
    check (display_name is null or length(btrim(display_name)) > 0)
);

comment on table public.organization_members is
  'Staff membership mapped to an Auth subject. One active organization per auth user is enforced for MVP. Writes are trusted API only until D-07 endpoints exist.';

create unique index organization_members_one_active_org_idx
  on public.organization_members (auth_user_id)
  where status = 'active';
create index organization_members_org_status_idx
  on public.organization_members (organization_id, status);
create index organization_members_auth_user_idx
  on public.organization_members (auth_user_id);

create table public.customer_assignments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations (id) on delete cascade,
  customer_id uuid not null
    references public.customer_identities (id) on delete cascade,
  member_id uuid not null,
  assignment_role text not null
    check (assignment_role in ('operator', 'reviewer')),
  assigned_by_member_id uuid,
  created_at timestamptz not null default now(),
  constraint customer_assignments_member_fk
    foreign key (organization_id, member_id)
    references public.organization_members (organization_id, id)
    on delete cascade,
  constraint customer_assignments_unique
    unique (organization_id, customer_id, member_id, assignment_role)
);

comment on table public.customer_assignments is
  'Operator/Reviewer scope for one customer within an organization. Assignment is necessary but never sufficient for staff document access.';

create index customer_assignments_member_idx
  on public.customer_assignments (organization_id, member_id);
create index customer_assignments_customer_idx
  on public.customer_assignments (organization_id, customer_id);

create table public.organization_invitations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations (id) on delete cascade,
  email text not null check (position('@' in email) > 1),
  role text not null
    check (role in ('owner', 'admin', 'operator', 'reviewer')),
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'revoked', 'expired')),
  token_hash text not null check (length(btrim(token_hash)) > 0),
  invited_by_member_id uuid,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  constraint organization_invitations_token_hash_key unique (token_hash),
  constraint organization_invitations_expiry_after_create
    check (expires_at > created_at),
  constraint organization_invitations_accepted_after_create
    check (accepted_at is null or accepted_at >= created_at)
);

comment on table public.organization_invitations is
  'Staff invitation records. Only token hashes are stored; email delivery and acceptance API are not implemented yet.';

create index organization_invitations_org_status_idx
  on public.organization_invitations (organization_id, status, expires_at);

create trigger organizations_set_updated_at
before update on public.organizations
for each row execute function public.set_updated_at();

create trigger shops_set_updated_at
before update on public.shops
for each row execute function public.set_updated_at();

create trigger organization_members_set_updated_at
before update on public.organization_members
for each row execute function public.set_updated_at();

-- Staff identity helpers. They derive the organization from server-side
-- membership, never from a client-supplied organization ID.
create or replace function app.current_staff_member_id()
returns uuid
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select m.id
  from public.organization_members m
  join public.organizations o on o.id = m.organization_id
  where m.auth_user_id = nullif(app.claim_text('sub'), '')::uuid
    and m.status = 'active'
    and o.status = 'active'
  limit 1;
$$;

create or replace function app.current_staff_organization_id()
returns uuid
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select m.organization_id
  from public.organization_members m
  join public.organizations o on o.id = m.organization_id
  where m.auth_user_id = nullif(app.claim_text('sub'), '')::uuid
    and m.status = 'active'
    and o.status = 'active'
  limit 1;
$$;

create or replace function app.current_staff_role()
returns text
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select m.role
  from public.organization_members m
  join public.organizations o on o.id = m.organization_id
  where m.auth_user_id = nullif(app.claim_text('sub'), '')::uuid
    and m.status = 'active'
    and o.status = 'active'
  limit 1;
$$;

create or replace function app.is_current_org_member(p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select exists (
    select 1
    from public.organization_members m
    join public.organizations o on o.id = m.organization_id
    where m.auth_user_id = nullif(app.claim_text('sub'), '')::uuid
      and m.organization_id = p_organization_id
      and m.status = 'active'
      and o.status = 'active'
  );
$$;

revoke all on function app.current_staff_member_id() from public;
revoke all on function app.current_staff_organization_id() from public;
revoke all on function app.current_staff_role() from public;
revoke all on function app.is_current_org_member(uuid) from public;

alter table public.organizations enable row level security;
alter table public.shops enable row level security;
alter table public.organization_members enable row level security;
alter table public.customer_assignments enable row level security;
alter table public.organization_invitations enable row level security;

create policy organizations_member_select
on public.organizations
for select
to authenticated
using (app.is_current_org_member(id));

create policy shops_member_select
on public.shops
for select
to authenticated
using (app.is_current_org_member(organization_id));

create policy organization_members_member_select
on public.organization_members
for select
to authenticated
using (app.is_current_org_member(organization_id));

create policy customer_assignments_member_select
on public.customer_assignments
for select
to authenticated
using (
  app.is_current_org_member(organization_id)
  and (
    app.current_staff_role() in ('owner', 'admin')
    or member_id = app.current_staff_member_id()
  )
);

create policy organization_invitations_admin_select
on public.organization_invitations
for select
to authenticated
using (
  app.is_current_org_member(organization_id)
  and app.current_staff_role() in ('owner', 'admin')
);

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function app.current_staff_member_id() to authenticated;
    grant execute on function app.current_staff_organization_id() to authenticated;
    grant execute on function app.current_staff_role() to authenticated;
    grant execute on function app.is_current_org_member(uuid) to authenticated;
    grant select on public.organizations to authenticated;
    grant select on public.shops to authenticated;
    grant select on public.organization_members to authenticated;
    grant select on public.customer_assignments to authenticated;
    grant select on public.organization_invitations to authenticated;
  end if;

  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all privileges on public.organizations to service_role;
    grant all privileges on public.shops to service_role;
    grant all privileges on public.organization_members to service_role;
    grant all privileges on public.customer_assignments to service_role;
    grant all privileges on public.organization_invitations to service_role;
  end if;
end
$$;
