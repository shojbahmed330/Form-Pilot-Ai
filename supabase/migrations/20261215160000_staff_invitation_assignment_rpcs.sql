-- Task 20 continuation: staff invitation and customer assignment RPCs.
-- All writes validate the acting Owner/Admin membership server-side.

create or replace function public.staff_create_invitation(
  p_email text,
  p_role text,
  p_expires_days integer default 7
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_org uuid := public.staff_assert_admin();
  v_actor_role text := app.current_staff_role();
  v_email text := lower(nullif(btrim(p_email), ''));
  v_token text;
  v_id uuid;
  v_expires_at timestamptz;
begin
  if v_email is null or position('@' in v_email) <= 1 then
    raise exception 'invitation_email_invalid';
  end if;

  if p_role not in ('owner', 'admin', 'operator', 'reviewer') then
    raise exception 'invalid_staff_role';
  end if;

  if v_actor_role = 'admin' and p_role = 'owner' then
    raise exception 'admin_cannot_manage_owner';
  end if;

  if p_expires_days is null or p_expires_days < 1 or p_expires_days > 30 then
    raise exception 'invitation_expiry_invalid';
  end if;

  v_expires_at := now() + make_interval(days => p_expires_days);
  v_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');

  insert into public.organization_invitations (
    organization_id,
    email,
    role,
    status,
    token_hash,
    invited_by_member_id,
    expires_at
  )
  values (
    v_org,
    v_email,
    p_role,
    'pending',
    encode(sha256(convert_to(v_token, 'UTF8')), 'hex'),
    app.current_staff_member_id(),
    v_expires_at
  )
  returning id into v_id;

  return jsonb_build_object(
    'invitation_id', v_id,
    'email', v_email,
    'role', p_role,
    'expires_at', v_expires_at,
    'token', v_token
  );
end;
$$;

create or replace function public.staff_revoke_invitation(p_invitation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_org uuid := public.staff_assert_admin();
  v_id uuid;
begin
  update public.organization_invitations
  set status = 'revoked'
  where id = p_invitation_id
    and organization_id = v_org
    and status = 'pending'
  returning id into v_id;

  if v_id is null then
    raise exception 'invitation_not_found_or_not_pending';
  end if;

  return jsonb_build_object('invitation_id', v_id, 'status', 'revoked');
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
    where auth_user_id = v_sub and status in ('active', 'invited')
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

  return jsonb_build_object(
    'member_id', v_member_id,
    'organization_id', v_inv.organization_id,
    'role', v_inv.role
  );
end;
$$;

create or replace function public.staff_create_assignment(
  p_customer_id uuid,
  p_member_id uuid,
  p_assignment_role text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_org uuid := public.staff_assert_admin();
  v_member record;
  v_id uuid;
begin
  if p_assignment_role not in ('operator', 'reviewer') then
    raise exception 'invalid_assignment_role';
  end if;

  select * into v_member
  from public.organization_members
  where id = p_member_id
    and organization_id = v_org
    and status = 'active';

  if v_member.id is null then
    raise exception 'member_not_found';
  end if;

  if v_member.role <> p_assignment_role then
    raise exception 'assignment_role_mismatch';
  end if;

  if not exists (
    select 1 from public.customer_identities where id = p_customer_id
  ) then
    raise exception 'customer_not_found';
  end if;

  insert into public.customer_assignments (
    organization_id,
    customer_id,
    member_id,
    assignment_role,
    assigned_by_member_id
  )
  values (
    v_org,
    p_customer_id,
    p_member_id,
    p_assignment_role,
    app.current_staff_member_id()
  )
  on conflict (organization_id, customer_id, member_id, assignment_role) do nothing
  returning id into v_id;

  if v_id is null then
    select id into v_id
    from public.customer_assignments
    where organization_id = v_org
      and customer_id = p_customer_id
      and member_id = p_member_id
      and assignment_role = p_assignment_role;
  end if;

  return jsonb_build_object('assignment_id', v_id);
end;
$$;

create or replace function public.staff_remove_assignment(p_assignment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_org uuid := public.staff_assert_admin();
  v_id uuid;
begin
  delete from public.customer_assignments
  where id = p_assignment_id
    and organization_id = v_org
  returning id into v_id;

  if v_id is null then
    raise exception 'assignment_not_found';
  end if;

  return jsonb_build_object('assignment_id', v_id, 'removed', true);
end;
$$;

revoke all on function public.staff_create_invitation(text, text, integer) from public;
revoke all on function public.staff_revoke_invitation(uuid) from public;
revoke all on function public.staff_accept_invitation(text) from public;
revoke all on function public.staff_create_assignment(uuid, uuid, text) from public;
revoke all on function public.staff_remove_assignment(uuid) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.staff_create_invitation(text, text, integer) to authenticated;
    grant execute on function public.staff_revoke_invitation(uuid) to authenticated;
    grant execute on function public.staff_accept_invitation(text) to authenticated;
    grant execute on function public.staff_create_assignment(uuid, uuid, text) to authenticated;
    grant execute on function public.staff_remove_assignment(uuid) to authenticated;
  end if;
end
$$;
