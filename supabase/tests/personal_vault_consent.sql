-- Local rollback-only test for personal-vault document_storage consent.
-- A fresh customer without a shop/application relationship must be able to
-- grant document_storage consent against the platform personal-vault tenant.

begin;

insert into public.customer_identities (id, status)
values ('90011111-1111-4111-8111-111111111111', 'active');

insert into public.customer_auth_identities (customer_id, auth_user_id)
values (
  '90011111-1111-4111-8111-111111111111',
  '90017777-7777-4777-8777-777777777771'
);

do $$
declare
  v_vault uuid;
begin
  v_vault := public.customer_vault_organization_id();

  if v_vault is distinct from '00000000-0000-4000-8000-000000000001'::uuid then
    raise exception 'personal vault organization was not resolved: %', v_vault;
  end if;

  if not exists (
    select 1
    from public.organizations
    where id = v_vault
      and slug = 'formpilot-personal-vault'
      and status = 'active'
  ) then
    raise exception 'personal vault organization seed is missing';
  end if;

  if has_function_privilege(
    'anon',
    'public.customer_vault_organization_id()',
    'EXECUTE'
  ) or not has_function_privilege(
    'authenticated',
    'public.customer_vault_organization_id()',
    'EXECUTE'
  ) then
    raise exception 'customer_vault_organization_id privileges are incorrect';
  end if;
end
$$;

set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', '90017777-7777-4777-8777-777777777771',
    'role', 'authenticated'
  )::text,
  true
);

do $$
declare
  v_vault uuid := public.customer_vault_organization_id();
  v_storage_policy uuid;
  v_ai_policy uuid;
  v_result jsonb;
begin
  select id into v_storage_policy
  from public.consent_policies
  where purpose = 'document_storage'
    and retired_at is null
    and effective_from <= now()
  order by effective_from desc
  limit 1;

  select id into v_ai_policy
  from public.consent_policies
  where purpose = 'ai_extraction'
    and retired_at is null
    and effective_from <= now()
  order by effective_from desc
  limit 1;

  if v_storage_policy is null or v_ai_policy is null then
    raise exception 'active consent policies are missing';
  end if;

  -- A customer with no shop/application link can grant document_storage consent.
  v_result := public.customer_consent_grant(v_vault, v_storage_policy);

  if not coalesce((v_result ->> 'ok')::boolean, false)
     or v_result ->> 'purpose' <> 'document_storage'
     or v_result ->> 'status' <> 'granted' then
    raise exception 'personal vault consent grant failed: %', v_result;
  end if;

  if (
    select tenant_id
    from public.consents
    where id = (v_result ->> 'consent_id')::uuid
  ) is distinct from v_vault then
    raise exception 'personal vault consent must be stored against the vault organization';
  end if;

  -- The personal vault organization cannot be used for other consent purposes.
  v_result := public.customer_consent_grant(v_vault, v_ai_policy);

  if coalesce((v_result ->> 'ok')::boolean, false)
     or v_result ->> 'reason' <> 'not_authorized' then
    raise exception 'personal vault organization must reject non-storage consent: %', v_result;
  end if;

  if (select count(*) from public.consents) <> 1 then
    raise exception 'customer should see exactly one personal vault consent';
  end if;
end
$$;

reset role;

do $$
declare
  v_vault uuid := public.customer_vault_organization_id();
  v_consent jsonb;
  v_result jsonb;
begin
  v_consent := public.consent_check(
    v_vault,
    '90011111-1111-4111-8111-111111111111',
    'document_storage'
  );

  if not coalesce((v_consent ->> 'allowed')::boolean, false) then
    raise exception 'personal vault consent_check did not allow document_storage: %', v_consent;
  end if;

  -- The service-role registration RPC works with the vault tenant.
  v_result := public.service_customer_register_document_version(
    '90011111-1111-4111-8111-111111111111',
    '90017777-7777-4777-8777-777777777771',
    v_vault,
    null,
    'passport',
    'vault',
    true,
    'application/pdf',
    1024,
    repeat('d', 64),
    '90011111-1111-4111-8111-111111111111/personal-vault-upload.pdf',
    null
  );

  if v_result ->> 'scan_status' <> 'pending'
     or v_result ->> 'storage_bucket' <> 'customer-document-quarantine' then
    raise exception 'personal vault upload registration failed: %', v_result;
  end if;
end
$$;

set local role authenticated;

do $$
declare
  v_result jsonb;
begin
  v_result := public.customer_consent_revoke((
    select id
    from public.consents
    where purpose = 'document_storage'
      and status = 'granted'
  ));

  if not coalesce((v_result ->> 'ok')::boolean, false) then
    raise exception 'personal vault consent revoke failed: %', v_result;
  end if;
end
$$;

reset role;

do $$
declare
  v_vault uuid := public.customer_vault_organization_id();
  v_consent jsonb;
begin
  v_consent := public.consent_check(
    v_vault,
    '90011111-1111-4111-8111-111111111111',
    'document_storage'
  );

  if coalesce((v_consent ->> 'allowed')::boolean, false)
     or v_consent ->> 'reason' <> 'revoked' then
    raise exception 'revoked personal vault consent must not be allowed: %', v_consent;
  end if;
end
$$;

rollback;
