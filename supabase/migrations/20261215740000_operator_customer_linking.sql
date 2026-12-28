-- Operators can link an existing customer account (by login email) to a shop
-- in their active organization and issue the scoped access grant, without
-- waiting for an Owner/Admin. The linking operator is auto-assigned as the
-- operator for that customer so the linked customer appears in their workspace
-- and can be used for autopilot jobs. Grant revocation remains Owner/Admin only.
-- The customer must still grant AI / external-submission consents in the portal.

create or replace function public.staff_link_customer_by_email(
  p_email text,
  p_shop_id uuid,
  p_purposes text[],
  p_local_customer_number text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_member_id uuid := app.current_staff_member_id();
  v_org uuid := app.current_staff_organization_id();
  v_actor_role text := app.current_staff_role();
  v_actor uuid := app.current_staff_member_id();
  v_email text := lower(nullif(btrim(p_email), ''));
  v_auth_id uuid;
  v_customer_id uuid;
  v_customer_status text;
  v_shop record;
  v_purposes text[];
  v_link_id uuid;
  v_grant_id uuid;
  v_assignment_id uuid;
  v_local text := nullif(btrim(coalesce(p_local_customer_number, '')), '');
begin
  if v_member_id is null or v_org is null then
    raise exception 'staff_auth_required';
  end if;

  if v_actor_role is null or v_actor_role not in ('owner', 'admin', 'operator') then
    raise exception 'staff_role_not_permitted';
  end if;

  if v_email is null
     or char_length(v_email) > 320
     or position('@' in v_email) <= 1
     or v_email ~ '\s' then
    raise exception 'customer_email_invalid';
  end if;

  if p_shop_id is null then
    raise exception 'shop_not_found';
  end if;

  select s.id, s.name
  into v_shop
  from public.shops s
  where s.id = p_shop_id
    and s.organization_id = v_org
    and s.status = 'active';

  if v_shop.id is null then
    raise exception 'shop_not_found';
  end if;

  if p_purposes is null or cardinality(p_purposes) = 0 then
    raise exception 'customer_grant_purposes_invalid';
  end if;

  if array_position(p_purposes, null) is not null then
    raise exception 'customer_grant_purposes_invalid';
  end if;

  if exists (
    select 1
    from unnest(p_purposes) as requested(purpose)
    where requested.purpose not in (
      'profile.read',
      'profile.write',
      'documents.read',
      'documents.write',
      'applications.manage'
    )
  ) then
    raise exception 'customer_grant_purposes_invalid';
  end if;

  select array_agg(distinct_value order by distinct_value)
  into v_purposes
  from (select distinct unnest(p_purposes) as distinct_value) as values_list;

  if not ('profile.read' = any(v_purposes)) then
    raise exception 'customer_grant_profile_read_required';
  end if;

  if v_local is not null and char_length(v_local) > 100 then
    raise exception 'local_customer_number_invalid';
  end if;

  select u.id
  into v_auth_id
  from auth.users u
  where lower(u.email) = v_email
  limit 1;

  if v_auth_id is null then
    raise exception 'customer_not_found';
  end if;

  select ci.id, ci.status
  into v_customer_id, v_customer_status
  from public.customer_auth_identities ca
  join public.customer_identities ci on ci.id = ca.customer_id
  where ca.auth_user_id = v_auth_id
  limit 1;

  if v_customer_id is null then
    raise exception 'customer_not_found';
  end if;

  if v_customer_status <> 'active' or public.customer_deletion_is_pending(v_customer_id) then
    raise exception 'customer_not_active';
  end if;

  insert into public.shop_customer_links (
    customer_id, tenant_id, shop_id, local_customer_number, status
  )
  values (v_customer_id, v_org, p_shop_id, v_local, 'active')
  on conflict (tenant_id, shop_id, customer_id) do update
    set status = 'active',
        local_customer_number = coalesce(
          excluded.local_customer_number,
          shop_customer_links.local_customer_number
        ),
        updated_at = now()
  returning id into v_link_id;

  update public.shop_access_grants
  set status = 'revoked',
      revoked_at = now(),
      updated_at = now()
  where customer_id = v_customer_id
    and tenant_id = v_org
    and shop_id = p_shop_id
    and status = 'active';

  insert into public.shop_access_grants (
    customer_id, tenant_id, shop_id, purposes, status, granted_at, expires_at
  )
  values (v_customer_id, v_org, p_shop_id, v_purposes, 'active', now(), null)
  returning id into v_grant_id;

  -- When an Operator links the customer, auto-assign them so the linked
  -- customer is visible in their workspace. Owner/Admin linking keeps the
  -- existing assignment flow unchanged.
  if v_actor_role = 'operator' then
    insert into public.customer_assignments (
      organization_id,
      customer_id,
      member_id,
      assignment_role,
      assigned_by_member_id
    )
    values (v_org, v_customer_id, v_member_id, 'operator', v_actor)
    on conflict (organization_id, customer_id, member_id, assignment_role) do update
      set assigned_by_member_id = coalesce(
        customer_assignments.assigned_by_member_id,
        excluded.assigned_by_member_id
      )
    returning id into v_assignment_id;
  end if;

  insert into public.organization_audit_events (
    organization_id, actor_member_id, actor_type, action, target_type, target_id, metadata
  )
  values (
    v_org,
    v_actor,
    'staff',
    'customer.access_granted',
    'customer',
    v_customer_id::text,
    jsonb_build_object(
      'grant_id', v_grant_id,
      'link_id', v_link_id,
      'shop_id', p_shop_id,
      'purposes', to_jsonb(v_purposes),
      'local_customer_number', v_local,
      'linked_by_role', v_actor_role,
      'auto_assignment_id', v_assignment_id
    )
  );

  return jsonb_build_object(
    'customer_id', v_customer_id,
    'link_id', v_link_id,
    'grant_id', v_grant_id,
    'shop_id', p_shop_id,
    'shop_name', v_shop.name,
    'purposes', to_jsonb(v_purposes),
    'local_customer_number', v_local,
    'email', v_email,
    'assignment_id', v_assignment_id
  );
end;
$$;

revoke all on function public.staff_link_customer_by_email(text, uuid, text[], text)
  from public, anon;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.staff_link_customer_by_email(text, uuid, text[], text)
      to authenticated;
  end if;
end
$$;
