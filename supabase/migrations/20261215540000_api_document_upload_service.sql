-- Decision #7: API-mediated customer document upload registration.
-- The trusted API authenticates the customer, validates file bytes/size/hash,
-- uploads to private quarantine storage, verifies document_storage consent,
-- and then calls this service-role-only registration RPC.

create or replace function public.service_customer_register_document_version(
  p_customer_id uuid,
  p_auth_user_id uuid,
  p_tenant_id uuid,
  p_document_id uuid,
  p_category text,
  p_scope text,
  p_reusable boolean,
  p_mime_type text,
  p_size_bytes bigint,
  p_sha256 text,
  p_storage_path text,
  p_expires_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_consent jsonb;
  v_tenant uuid;
  v_authorized boolean := false;
  v_result jsonb;
  v_previous_claims text := coalesce(current_setting('request.jwt.claims', true), '{}');
begin
  if p_customer_id is null or p_auth_user_id is null then
    raise exception 'customer_auth_required';
  end if;

  if not exists (
    select 1
    from public.customer_auth_identities
    where customer_id = p_customer_id
      and auth_user_id = p_auth_user_id
  ) then
    raise exception 'customer_auth_required';
  end if;

  if not exists (
    select 1 from public.customer_identities
    where id = p_customer_id and status = 'active'
  ) then
    raise exception 'customer_not_active';
  end if;

  if public.customer_deletion_is_pending(p_customer_id) then
    raise exception 'customer_deletion_pending';
  end if;

  if p_tenant_id is not null then
    v_consent := public.consent_check(
      p_tenant_id, p_customer_id, 'document_storage', null, now()
    );
    if coalesce((v_consent ->> 'allowed')::boolean, false) then
      v_authorized := true;
      v_tenant := p_tenant_id;
    end if;
  else
    for v_tenant in
      select distinct c.tenant_id
      from public.consents c
      where c.customer_id = p_customer_id
        and c.purpose = 'document_storage'
        and c.status = 'granted'
        and c.revoked_at is null
    loop
      v_consent := public.consent_check(
        v_tenant, p_customer_id, 'document_storage', null, now()
      );
      if coalesce((v_consent ->> 'allowed')::boolean, false) then
        v_authorized := true;
        exit;
      end if;
    end loop;
  end if;

  if not v_authorized or v_tenant is null then
    raise exception 'document_storage_consent_required';
  end if;

  perform set_config(
    'request.jwt.claims',
    jsonb_build_object(
      'sub', p_auth_user_id::text,
      'role', 'authenticated',
      'customer_id', p_customer_id::text
    )::text,
    true
  );

  begin
    v_result := public.customer_register_document_version(
      p_document_id,
      p_category,
      p_scope,
      p_reusable,
      p_mime_type,
      p_size_bytes,
      p_sha256,
      p_storage_path,
      p_expires_at
    );
  exception
    when others then
      perform set_config('request.jwt.claims', v_previous_claims, true);
      raise;
  end;

  perform set_config('request.jwt.claims', v_previous_claims, true);

  return v_result;
end;
$$;

revoke all on function public.service_customer_register_document_version(
  uuid, uuid, uuid, uuid, text, text, boolean, text, bigint, text, text, timestamptz
) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.service_customer_register_document_version(
      uuid, uuid, uuid, uuid, text, text, boolean, text, bigint, text, text, timestamptz
    ) to service_role;
  end if;
end
$$;
