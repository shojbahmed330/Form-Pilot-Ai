-- Staff workspace helper: list customers linked to the staff member's
-- organization with an active profile.read grant, so staff can copy the
-- Customer ID into application/autopilot forms without manual UUID lookups.
--
-- Owner/admin see every linked customer in their organization; operators see
-- only customers assigned to them. Reviewers are not permitted.

create or replace function public.staff_list_linked_customers()
returns table (
  customer_id uuid,
  display_name text,
  email text,
  phone text,
  shop_id uuid,
  shop_name text,
  local_customer_number text,
  linked_at timestamptz,
  grant_id uuid,
  grant_purposes text[]
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_member_id uuid := app.current_staff_member_id();
  v_org_id uuid := app.current_staff_organization_id();
  v_role text := app.current_staff_role();
begin
  if v_member_id is null or v_org_id is null then
    raise exception 'staff_auth_required';
  end if;

  if v_role is null or v_role not in ('owner', 'admin', 'operator') then
    raise exception 'staff_role_not_permitted';
  end if;

  return query
  select
    x.customer_id,
    x.display_name,
    x.email,
    x.phone,
    x.shop_id,
    x.shop_name,
    x.local_customer_number,
    x.linked_at,
    x.grant_id,
    x.grant_purposes
  from (
    select distinct on (l.customer_id)
      l.customer_id,
      coalesce(
        nullif(btrim(p.full_name), ''),
        'Customer ' || left(l.customer_id::text, 8)
      ) as display_name,
      p.email,
      p.phone,
      l.shop_id,
      s.name as shop_name,
      l.local_customer_number,
      l.created_at as linked_at,
      g.id as grant_id,
      g.purposes as grant_purposes
    from public.shop_customer_links l
    join public.shops s
      on s.id = l.shop_id
     and s.organization_id = v_org_id
    join public.customer_identities ci
      on ci.id = l.customer_id
     and ci.status = 'active'
    join lateral (
      select g2.id, g2.purposes
      from public.shop_access_grants g2
      where g2.customer_id = l.customer_id
        and g2.tenant_id = v_org_id
        and g2.shop_id = l.shop_id
        and g2.status = 'active'
        and (g2.expires_at is null or g2.expires_at > now())
        and 'profile.read' = any(g2.purposes)
      order by g2.granted_at desc
      limit 1
    ) g on true
    left join lateral (
      select pv.id
      from public.customer_profile_versions pv
      where pv.customer_id = l.customer_id
      order by pv.version desc
      limit 1
    ) lv on true
    left join lateral (
      select
        (
          select f.field_value
          from public.customer_profile_fields f
          where f.profile_version_id = lv.id
            and f.customer_id = l.customer_id
            and f.field_name in ('full_name', 'legal_name', 'display_name')
            and f.status not in ('rejected', 'superseded')
          order by
            case f.field_name
              when 'full_name' then 1
              when 'legal_name' then 2
              else 3
            end,
            f.created_at desc
          limit 1
        ) as full_name,
        (
          select f.field_value
          from public.customer_profile_fields f
          where f.profile_version_id = lv.id
            and f.customer_id = l.customer_id
            and f.field_name = 'email'
            and f.status not in ('rejected', 'superseded')
          order by f.created_at desc
          limit 1
        ) as email,
        (
          select f.field_value
          from public.customer_profile_fields f
          where f.profile_version_id = lv.id
            and f.customer_id = l.customer_id
            and f.field_name = 'phone'
            and f.status not in ('rejected', 'superseded')
          order by f.created_at desc
          limit 1
        ) as phone
    ) p on true
    where l.tenant_id = v_org_id
      and l.status = 'active'
      and not public.customer_deletion_is_pending(l.customer_id)
      and (
        v_role in ('owner', 'admin')
        or exists (
          select 1
          from public.customer_assignments ca
          where ca.organization_id = v_org_id
            and ca.customer_id = l.customer_id
            and ca.member_id = v_member_id
        )
      )
    order by l.customer_id, l.created_at desc
  ) x
  order by x.display_name nulls last, x.customer_id;
end;
$$;

revoke all on function public.staff_list_linked_customers() from public, anon;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.staff_list_linked_customers() to authenticated;
  end if;
end
$$;
