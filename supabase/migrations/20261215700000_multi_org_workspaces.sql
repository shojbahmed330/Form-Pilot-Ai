-- Multi-organization staff workspaces.
--
-- One auth account may now belong to multiple organizations (shops/businesses)
-- as active staff. The staff member selects an active organization; all
-- existing staff_* RPCs and RLS helpers resolve the membership from that
-- active organization (falling back to the earliest active membership).
--
-- Adds:
--   - staff_active_organizations (per-auth-user active workspace selection)
--   - staff_list_my_workspaces()
--   - staff_set_active_organization(uuid)
--   - staff_create_shop(text)
--   - platform_create_organization_with_shop(name, slug, shop_name)
--   - multi-org-safe staff_accept_invitation(text)
--   - per-organization role check fixes for assignment/invitation RLS

drop index if exists public.organization_members_one_active_org_idx;

create table public.staff_active_organizations (
  auth_user_id uuid primary key,
  organization_id uuid not null
    references public.organizations (id) on delete cascade,
  updated_at timestamptz not null default now()
);

comment on table public.staff_active_organizations is
  'Per-auth-user selected active organization for multi-organization staff. Written only by staff_set_active_organization / platform creation RPCs.';

create trigger staff_active_organizations_set_updated_at
before update on public.staff_active_organizations
for each row execute function public.set_updated_at();

alter table public.staff_active_organizations enable row level security;
revoke all on table public.staff_active_organizations from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all privileges on table public.staff_active_organizations to service_role;
  end if;
end
$$;

-- Resolve the active membership: the selected organization when the user is
-- still an active member there, otherwise the earliest active membership.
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
  order by
    case
      when m.organization_id = (
        select s.organization_id
        from public.staff_active_organizations s
        where s.auth_user_id = m.auth_user_id
      ) then 0
      else 1
    end,
    m.created_at asc,
    m.id asc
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
  order by
    case
      when m.organization_id = (
        select s.organization_id
        from public.staff_active_organizations s
        where s.auth_user_id = m.auth_user_id
      ) then 0
      else 1
    end,
    m.created_at asc,
    m.id asc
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
  order by
    case
      when m.organization_id = (
        select s.organization_id
        from public.staff_active_organizations s
        where s.auth_user_id = m.auth_user_id
      ) then 0
      else 1
    end,
    m.created_at asc,
    m.id asc
  limit 1;
$$;

create or replace function app.staff_has_org_role(p_organization_id uuid, p_roles text[])
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select exists (
    select 1
    from public.organization_members m
    join public.organizations o on o.id = m.organization_id and o.status = 'active'
    where m.organization_id = p_organization_id
      and m.auth_user_id = nullif(app.claim_text('sub'), '')::uuid
      and m.status = 'active'
      and m.role = any(p_roles)
  );
$$;

revoke all on function app.staff_has_org_role(uuid, text[]) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function app.staff_has_org_role(uuid, text[]) to authenticated;
  end if;
end
$$;

-- Fix cross-organization RLS leaks: role checks must apply to the row's
-- organization, not whichever organization is currently selected.
drop policy if exists customer_assignments_member_select on public.customer_assignments;
create policy customer_assignments_member_select
on public.customer_assignments
for select
to authenticated
using (
  app.is_current_org_member(organization_id)
  and (
    app.staff_has_org_role(organization_id, array['owner', 'admin'])
    or member_id = app.current_staff_member_id()
  )
);

drop policy if exists organization_invitations_admin_select on public.organization_invitations;
create policy organization_invitations_admin_select
on public.organization_invitations
for select
to authenticated
using (
  app.is_current_org_member(organization_id)
  and app.staff_has_org_role(organization_id, array['owner', 'admin'])
);

create or replace function public.staff_list_my_workspaces()
returns table (
  member_id uuid,
  organization_id uuid,
  organization_name text,
  organization_slug text,
  role text,
  is_active boolean
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_sub uuid := nullif(app.claim_text('sub'), '')::uuid;
begin
  if v_sub is null then
    raise exception 'staff_auth_required';
  end if;

  return query
  with active_sel as (
    select s.organization_id as sel_org_id
    from public.staff_active_organizations s
    where s.auth_user_id = v_sub
  ),
  candidates as (
    select
      m.id as cand_member_id,
      m.organization_id as cand_org_id,
      o.name as cand_name,
      o.slug as cand_slug,
      m.role as cand_role,
      m.created_at as cand_created_at
    from public.organization_members m
    join public.organizations o on o.id = m.organization_id
    where m.auth_user_id = v_sub
      and m.status = 'active'
      and o.status = 'active'
  ),
  chosen as (
    select c.cand_member_id
    from candidates c
    order by
      case
        when c.cand_org_id = (select a.sel_org_id from active_sel a) then 0
        else 1
      end,
      c.cand_created_at asc,
      c.cand_member_id asc
    limit 1
  )
  select
    c.cand_member_id as member_id,
    c.cand_org_id as organization_id,
    c.cand_name as organization_name,
    c.cand_slug as organization_slug,
    c.cand_role as role,
    (c.cand_member_id = (select ch.cand_member_id from chosen ch)) as is_active
  from candidates c
  order by
    (c.cand_member_id = (select ch.cand_member_id from chosen ch)) desc,
    c.cand_name asc,
    c.cand_member_id asc;
end;
$$;

create or replace function public.staff_set_active_organization(p_organization_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_sub uuid := nullif(app.claim_text('sub'), '')::uuid;
  v_member record;
begin
  if v_sub is null then
    raise exception 'staff_auth_required';
  end if;

  if p_organization_id is null then
    raise exception 'organization_required';
  end if;

  select m.id, m.organization_id, m.role
  into v_member
  from public.organization_members m
  join public.organizations o on o.id = m.organization_id and o.status = 'active'
  where m.auth_user_id = v_sub
    and m.organization_id = p_organization_id
    and m.status = 'active';

  if v_member.id is null then
    raise exception 'workspace_not_member';
  end if;

  insert into public.staff_active_organizations (auth_user_id, organization_id, updated_at)
  values (v_sub, p_organization_id, now())
  on conflict (auth_user_id) do update
    set organization_id = excluded.organization_id,
        updated_at = now();

  return jsonb_build_object(
    'organization_id', v_member.organization_id,
    'member_id', v_member.id,
    'role', v_member.role
  );
end;
$$;

create or replace function public.staff_create_shop(p_name text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_org uuid := public.staff_assert_admin();
  v_member uuid := app.current_staff_member_id();
  v_name text := nullif(btrim(p_name), '');
  v_shop record;
begin
  if v_name is null or char_length(v_name) > 120 then
    raise exception 'shop_name_invalid';
  end if;

  insert into public.shops (organization_id, name, status)
  values (v_org, v_name, 'active')
  returning id, name, status into v_shop;

  insert into public.organization_audit_events (
    organization_id, actor_member_id, actor_type, action, target_type, target_id, metadata
  )
  values (
    v_org, v_member, 'staff', 'shop.created', 'shop', v_shop.id::text,
    jsonb_build_object('name', v_shop.name)
  );

  return jsonb_build_object(
    'shop_id', v_shop.id,
    'organization_id', v_org,
    'name', v_shop.name,
    'status', v_shop.status
  );
end;
$$;

create or replace function public.platform_create_organization_with_shop(
  p_name text,
  p_slug text,
  p_shop_name text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_sub uuid := nullif(app.claim_text('sub'), '')::uuid;
  v_name text := nullif(btrim(p_name), '');
  v_slug text := lower(nullif(btrim(p_slug), ''));
  v_shop_name text := nullif(btrim(p_shop_name), '');
  v_display_name text;
  v_org_id uuid;
  v_shop_id uuid;
  v_member_id uuid;
begin
  if not app.is_platform_super_admin() then
    raise exception 'platform_super_admin_required';
  end if;

  if v_sub is null then
    raise exception 'staff_auth_required';
  end if;

  if v_name is null or char_length(v_name) > 120 then
    raise exception 'organization_name_invalid';
  end if;

  if v_slug is null or v_slug !~ '^[a-z0-9][a-z0-9-]{1,62}$' then
    raise exception 'organization_slug_invalid';
  end if;

  if v_shop_name is null or char_length(v_shop_name) > 120 then
    raise exception 'shop_name_invalid';
  end if;

  if exists (select 1 from public.organizations where slug = v_slug) then
    raise exception 'organization_slug_taken';
  end if;

  select coalesce(
    (
      select nullif(btrim(m.display_name), '')
      from public.organization_members m
      where m.auth_user_id = v_sub
        and m.status = 'active'
      order by m.created_at asc, m.id asc
      limit 1
    ),
    (
      select nullif(btrim(a.display_name), '')
      from public.platform_super_admins a
      where a.auth_user_id = v_sub
        and a.status = 'active'
      limit 1
    ),
    'Owner'
  )
  into v_display_name;

  begin
    insert into public.organizations (name, slug, status)
    values (v_name, v_slug, 'active')
    returning id into v_org_id;
  exception
    when unique_violation then
      raise exception 'organization_slug_taken';
  end;

  insert into public.organization_settings (
    organization_id, invitations_enabled, invitation_max_expiry_days, audit_retention_days
  )
  values (v_org_id, true, 30, 365)
  on conflict (organization_id) do nothing;

  insert into public.shops (organization_id, name, status)
  values (v_org_id, v_shop_name, 'active')
  returning id into v_shop_id;

  insert into public.organization_members (
    organization_id, auth_user_id, display_name, role, status, default_shop_id
  )
  values (v_org_id, v_sub, v_display_name, 'owner', 'active', v_shop_id)
  returning id into v_member_id;

  insert into public.staff_active_organizations (auth_user_id, organization_id, updated_at)
  values (v_sub, v_org_id, now())
  on conflict (auth_user_id) do update
    set organization_id = excluded.organization_id,
        updated_at = now();

  insert into public.organization_audit_events (
    organization_id, actor_member_id, actor_type, action, target_type, target_id, metadata
  )
  values (
    v_org_id, v_member_id, 'staff', 'organization.created', 'organization', v_org_id::text,
    jsonb_build_object('slug', v_slug, 'shop_id', v_shop_id, 'shop_name', v_shop_name)
  );

  return jsonb_build_object(
    'organization_id', v_org_id,
    'shop_id', v_shop_id,
    'member_id', v_member_id,
    'name', v_name,
    'slug', v_slug,
    'shop_name', v_shop_name
  );
end;
$$;

create or replace function public.staff_accept_invitation(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_sub uuid := nullif(app.claim_text('sub'), '')::uuid;
  v_email text := lower(nullif(btrim(app.claim_text('email')), ''));
  v_inv record;
  v_member_id uuid;
begin
  if v_sub is null then
    raise exception 'staff_auth_required';
  end if;

  if v_email is null then
    raise exception 'invitation_email_claim_required';
  end if;

  select * into v_inv
  from public.organization_invitations
  where token_hash = encode(sha256(convert_to(btrim(p_token), 'UTF8')), 'hex')
    and status = 'pending'
  for update;

  if v_inv.id is null then
    raise exception 'invitation_not_found';
  end if;

  if v_inv.expires_at <= now() then
    update public.organization_invitations
    set status = 'expired'
    where id = v_inv.id;
    raise exception 'invitation_expired';
  end if;

  if lower(v_inv.email) <> v_email then
    raise exception 'invitation_email_mismatch';
  end if;

  if exists (
    select 1 from public.organization_members
    where auth_user_id = v_sub
      and organization_id = v_inv.organization_id
      and status in ('active', 'invited')
  ) then
    raise exception 'staff_membership_exists';
  end if;

  insert into public.organization_members (
    organization_id,
    auth_user_id,
    display_name,
    role,
    status
  )
  values (
    v_inv.organization_id,
    v_sub,
    v_email,
    v_inv.role,
    'active'
  )
  returning id into v_member_id;

  update public.organization_invitations
  set status = 'accepted', accepted_at = now()
  where id = v_inv.id;

  insert into public.staff_active_organizations (auth_user_id, organization_id, updated_at)
  values (v_sub, v_inv.organization_id, now())
  on conflict (auth_user_id) do update
    set organization_id = excluded.organization_id,
        updated_at = now();

  return jsonb_build_object(
    'member_id', v_member_id,
    'organization_id', v_inv.organization_id,
    'role', v_inv.role
  );
end;
$$;

revoke all on function public.staff_list_my_workspaces() from public, anon;
revoke all on function public.staff_set_active_organization(uuid) from public, anon;
revoke all on function public.staff_create_shop(text) from public, anon;
revoke all on function public.platform_create_organization_with_shop(text, text, text) from public, anon;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.staff_list_my_workspaces() to authenticated;
    grant execute on function public.staff_set_active_organization(uuid) to authenticated;
    grant execute on function public.staff_create_shop(text) to authenticated;
    grant execute on function public.platform_create_organization_with_shop(text, text, text) to authenticated;
  end if;
end
$$;
