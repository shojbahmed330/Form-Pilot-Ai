-- Personal vault document_storage consent (A-27 global customer-owned vault).
--
-- A customer owns a global document vault that must work without a shop or
-- application relationship. Consents remain tenant-scoped for auditability, so
-- seed one platform "personal vault" organization as the tenant for the
-- customer's own document_storage consent. No shop access, staff membership, or
-- other-purpose consent is granted through this organization.

insert into public.organizations (id, name, slug, status)
values (
  '00000000-0000-4000-8000-000000000001',
  'FormPilot Personal Vault',
  'formpilot-personal-vault',
  'active'
)
on conflict (id) do nothing;

create or replace function public.customer_vault_organization_id()
returns uuid
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select o.id
  from public.organizations o
  where o.id = '00000000-0000-4000-8000-000000000001'::uuid
    and o.slug = 'formpilot-personal-vault'
    and o.status = 'active'
$$;

revoke all on function public.customer_vault_organization_id() from public, anon;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.customer_vault_organization_id() to authenticated;
  end if;

  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.customer_vault_organization_id() to service_role;
  end if;
end
$$;

create or replace function public.customer_consent_grant(
  p_tenant_id uuid,
  p_policy_version_id uuid,
  p_expires_at timestamptz default null,
  p_ip_hash text default null,
  p_user_agent_hash text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_customer_id uuid := app.current_customer_id();
  v_user_id uuid := nullif(app.claim_text('sub'), '')::uuid;
  v_now timestamptz := now();
  v_policy public.consent_policies;
  v_existing public.consents;
  v_consent_id uuid;
  v_ip_hash text := nullif(btrim(p_ip_hash), '');
  v_user_agent_hash text := nullif(btrim(p_user_agent_hash), '');
  v_vault_tenant uuid := public.customer_vault_organization_id();
begin
  if v_customer_id is null or app.current_role() <> 'customer' then
    return jsonb_build_object('ok', false, 'reason', 'unauthenticated');
  end if;

  if v_user_id is null or not exists (
    select 1
    from public.customer_auth_identities a
    where a.auth_user_id = v_user_id
      and a.customer_id = v_customer_id
  ) then
    return jsonb_build_object('ok', false, 'reason', 'unauthenticated');
  end if;

  if public.customer_deletion_is_pending(v_customer_id) then
    return jsonb_build_object('ok', false, 'reason', 'deletion_pending');
  end if;

  if p_tenant_id is null or p_policy_version_id is null then
    return jsonb_build_object('ok', false, 'reason', 'invalid_request');
  end if;

  if not exists (
    select 1
    from public.customer_identities ci
    where ci.id = v_customer_id
      and ci.status = 'active'
  ) then
    return jsonb_build_object('ok', false, 'reason', 'customer_not_active');
  end if;

  if not exists (
    select 1
    from public.organizations o
    where o.id = p_tenant_id
      and o.status = 'active'
  ) then
    return jsonb_build_object('ok', false, 'reason', 'not_authorized');
  end if;

  select * into v_policy
  from public.consent_policies
  where id = p_policy_version_id;

  if v_policy.id is null then
    return jsonb_build_object('ok', false, 'reason', 'policy_not_found');
  end if;

  if v_policy.effective_from > v_now
     or (v_policy.retired_at is not null and v_policy.retired_at <= v_now) then
    return jsonb_build_object('ok', false, 'reason', 'policy_not_active');
  end if;

  -- The personal vault organization only supports the customer's own
  -- document_storage consent. Shop/tenant consents still require membership.
  if p_tenant_id = v_vault_tenant then
    if v_policy.purpose <> 'document_storage' then
      return jsonb_build_object('ok', false, 'reason', 'not_authorized');
    end if;
  elsif not exists (
    select 1
    from public.shop_customer_links l
    where l.customer_id = v_customer_id
      and l.tenant_id = p_tenant_id
      and l.status = 'active'
  ) and not exists (
    select 1
    from public.applications a
    where a.customer_id = v_customer_id
      and a.tenant_id = p_tenant_id
  ) then
    return jsonb_build_object('ok', false, 'reason', 'not_authorized');
  end if;

  if v_ip_hash is not null and v_ip_hash !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_request');
  end if;

  if v_user_agent_hash is not null and v_user_agent_hash !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_request');
  end if;

  if p_expires_at is not null and p_expires_at <= v_now then
    return jsonb_build_object('ok', false, 'reason', 'invalid_request');
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(
      v_customer_id::text || ':' || p_tenant_id::text || ':' || v_policy.purpose,
      0
    )
  );

  select * into v_existing
  from public.consents
  where tenant_id = p_tenant_id
    and customer_id = v_customer_id
    and purpose = v_policy.purpose
    and policy_version_id = p_policy_version_id
    and status = 'granted'
  order by created_at desc
  limit 1
  for update;

  if v_existing.id is not null then
    if v_existing.expires_at is null or v_existing.expires_at > v_now then
      return jsonb_build_object(
        'ok', true,
        'consent_id', v_existing.id,
        'status', v_existing.status,
        'purpose', v_existing.purpose,
        'policy_version_id', v_existing.policy_version_id,
        'policy_text_hash', v_existing.policy_text_hash,
        'granted_at', v_existing.granted_at,
        'expires_at', v_existing.expires_at,
        'capture_method', v_existing.capture_method,
        'reused', true
      );
    end if;

    update public.consents
    set status = 'expired'
    where id = v_existing.id;
  end if;

  -- Only one active grant per tenant/customer/purpose; a new policy version or
  -- fresh grant expires prior grants instead of stacking consent purposes.
  update public.consents
  set status = 'expired'
  where tenant_id = p_tenant_id
    and customer_id = v_customer_id
    and purpose = v_policy.purpose
    and status = 'granted';

  insert into public.consents (
    tenant_id,
    customer_id,
    purpose,
    policy_version_id,
    status,
    capture_method,
    customer_user_id,
    ip_hash,
    user_agent_hash,
    policy_text_hash,
    granted_at,
    expires_at,
    created_at
  )
  values (
    p_tenant_id,
    v_customer_id,
    v_policy.purpose,
    v_policy.id,
    'granted',
    'portal',
    v_user_id,
    v_ip_hash,
    v_user_agent_hash,
    v_policy.text_hash,
    v_now,
    p_expires_at,
    v_now
  )
  returning id into v_consent_id;

  return jsonb_build_object(
    'ok', true,
    'consent_id', v_consent_id,
    'status', 'granted',
    'purpose', v_policy.purpose,
    'policy_version_id', v_policy.id,
    'policy_text_hash', v_policy.text_hash,
    'granted_at', v_now,
    'expires_at', p_expires_at,
    'capture_method', 'portal',
    'reused', false
  );
end;
$$;

revoke all on function public.customer_consent_grant(uuid, uuid, timestamptz, text, text)
  from public, anon;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.customer_consent_grant(uuid, uuid, timestamptz, text, text)
      to authenticated;
  end if;
end
$$;
