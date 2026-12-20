-- Enforce Owner delegation for staff website registry support requests.
-- Business Owner always has website.request; Admin/Operator requires an
-- active organization_member_permissions grant delegated by the Owner.

create or replace function public.staff_website_registry_request(
  p_domain text,
  p_url text,
  p_category_key text,
  p_country_code text,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_member uuid := app.current_staff_member_id();
  v_org uuid := app.current_staff_organization_id();
  v_role text := app.current_staff_role();
  v_auth uuid := nullif(app.claim_text('sub'), '')::uuid;
  v_domain text := lower(rtrim(btrim(coalesce(p_domain, '')), '.'));
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_category text := lower(nullif(btrim(coalesce(p_category_key, '')), ''));
  v_country text := upper(nullif(btrim(coalesce(p_country_code, '')), ''));
  v_row public.website_registry_requests;
begin
  if v_member is null or v_org is null then
    return jsonb_build_object('ok', false, 'reason', 'unauthenticated');
  end if;
  if v_role not in ('owner', 'admin', 'operator') then
    return jsonb_build_object('ok', false, 'reason', 'website_business_permission_required');
  end if;
  if v_role <> 'owner' and not exists (
    select 1 from public.organization_member_permissions p
    where p.organization_id = v_org
      and p.member_id = v_member
      and p.permission = 'website.request'
      and p.status = 'active'
      and p.revoked_at is null
  ) then
    return jsonb_build_object('ok', false, 'reason', 'website_business_permission_required');
  end if;
  if v_domain is null or v_domain !~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_domain');
  end if;
  if p_url is not null and btrim(p_url) <> '' and (btrim(p_url) !~ '^https://' or length(btrim(p_url)) > 2000) then
    return jsonb_build_object('ok', false, 'reason', 'invalid_url');
  end if;
  if v_category is not null and not exists (select 1 from public.website_registry_categories where key = v_category and active) then
    return jsonb_build_object('ok', false, 'reason', 'invalid_category');
  end if;
  if v_country is not null and v_country !~ '^[A-Z]{2}$' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_country');
  end if;
  if v_reason is null or length(v_reason) > 1000 then
    return jsonb_build_object('ok', false, 'reason', 'invalid_reason');
  end if;

  insert into public.website_registry_requests (
    requested_by_member_id, requested_by_auth_user_id, organization_id,
    requested_domain, requested_url, category_key, country_code, reason
  )
  values (
    v_member, v_auth, v_org, v_domain, nullif(btrim(coalesce(p_url, '')), ''),
    v_category, v_country, v_reason
  )
  returning * into v_row;

  insert into public.website_registry_audit_events (
    hostname, action, actor_type, actor_member_id, actor_auth_user_id,
    actor_role, business_id, metadata, reason
  )
  values (
    v_domain, 'website_request_submitted', 'staff', v_member, v_auth,
    coalesce(v_role, 'staff'), v_org,
    jsonb_build_object('request_id', v_row.id), v_reason
  );

  return jsonb_build_object('ok', true, 'request_id', v_row.id, 'status', v_row.status);
end;
$$;
