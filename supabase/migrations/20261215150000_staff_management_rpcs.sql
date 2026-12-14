-- Task 20 continuation: staff self-management RPCs on the organization schema.
-- Writes are validated server-side; direct table writes remain denied by RLS.

create or replace function public.staff_assert_admin()
returns uuid
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_member_id uuid := app.current_staff_member_id();
  v_role text := app.current_staff_role();
begin
  if v_member_id is null then
    raise exception 'staff_auth_required';
  end if;

  if v_role not in ('owner', 'admin') then
    raise exception 'staff_admin_required';
  end if;

  return app.current_staff_organization_id();
end;
$$;

revoke all on function public.staff_assert_admin() from public;

create or replace function public.staff_update_member_role(
  p_member_id uuid,
  p_role text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_org uuid := public.staff_assert_admin();
  v_actor_member uuid := app.current_staff_member_id();
  v_actor_role text := app.current_staff_role();
  v_target record;
  v_owner_count integer;
begin
  if p_role not in ('owner', 'admin', 'operator', 'reviewer') then
    raise exception 'invalid_staff_role';
  end if;

  select * into v_target
  from public.organization_members
  where id = p_member_id and organization_id = v_org
  for update;

  if v_target.id is null then
    raise exception 'member_not_found';
  end if;

  if v_target.status = 'removed' then
    raise exception 'member_removed';
  end if;

  if v_actor_role = 'admin' and (v_target.role = 'owner' or p_role = 'owner') then
    raise exception 'admin_cannot_manage_owner';
  end if;

  if v_target.id = v_actor_member and p_role <> 'owner' then
    raise exception 'cannot_demote_self';
  end if;

  if v_target.role = 'owner' and p_role <> 'owner' then
    select count(*) into v_owner_count
    from public.organization_members
    where organization_id = v_org
      and role = 'owner'
      and status = 'active';

    if v_owner_count <= 1 then
      raise exception 'last_owner_protected';
    end if;
  end if;

  update public.organization_members
  set role = p_role
  where id = p_member_id;

  return jsonb_build_object('member_id', p_member_id, 'role', p_role);
end;
$$;

create or replace function public.staff_remove_member(p_member_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_org uuid := public.staff_assert_admin();
  v_actor_member uuid := app.current_staff_member_id();
  v_actor_role text := app.current_staff_role();
  v_target record;
  v_owner_count integer;
begin
  select * into v_target
  from public.organization_members
  where id = p_member_id and organization_id = v_org
  for update;

  if v_target.id is null then
    raise exception 'member_not_found';
  end if;

  if v_target.id = v_actor_member then
    raise exception 'cannot_remove_self';
  end if;

  if v_actor_role = 'admin' and v_target.role = 'owner' then
    raise exception 'admin_cannot_manage_owner';
  end if;

  if v_target.role = 'owner' then
    select count(*) into v_owner_count
    from public.organization_members
    where organization_id = v_org
      and role = 'owner'
      and status = 'active';

    if v_owner_count <= 1 then
      raise exception 'last_owner_protected';
    end if;
  end if;

  update public.organization_members
  set status = 'removed'
  where id = p_member_id;

  return jsonb_build_object('member_id', p_member_id, 'status', 'removed');
end;
$$;

create or replace function public.staff_update_organization(
  p_name text,
  p_slug text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_org uuid := public.staff_assert_admin();
  v_name text := nullif(btrim(p_name), '');
  v_slug text := nullif(btrim(p_slug), '');
begin
  if v_name is null then
    raise exception 'organization_name_required';
  end if;

  if v_slug is not null and v_slug !~ '^[a-z0-9][a-z0-9-]{1,62}$' then
    raise exception 'organization_slug_invalid';
  end if;

  update public.organizations
  set name = v_name, slug = v_slug
  where id = v_org;

  return jsonb_build_object('organization_id', v_org, 'name', v_name, 'slug', v_slug);
end;
$$;

revoke all on function public.staff_update_member_role(uuid, text) from public;
revoke all on function public.staff_remove_member(uuid) from public;
revoke all on function public.staff_update_organization(text, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.staff_update_member_role(uuid, text) to authenticated;
    grant execute on function public.staff_remove_member(uuid) to authenticated;
    grant execute on function public.staff_update_organization(text, text) to authenticated;
  end if;
end
$$;
