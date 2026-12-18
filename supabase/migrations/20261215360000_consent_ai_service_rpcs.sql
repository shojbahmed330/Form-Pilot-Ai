-- Step 3 (local-safe): trusted consent and AI audit RPCs.
--
-- Customer-session RPCs resolve the customer and Auth principal from the
-- session and never accept a customer ID. Staff/service consent checks and AI
-- audit recording are callable only by service_role.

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

  -- A customer may grant consent only for a tenant they actually belong to.
  if not exists (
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

create or replace function public.customer_consent_revoke(p_consent_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_customer_id uuid := app.current_customer_id();
  v_consent public.consents;
  v_revoked_at timestamptz;
begin
  if v_customer_id is null or app.current_role() <> 'customer' then
    return jsonb_build_object('ok', false, 'reason', 'unauthenticated');
  end if;

  if public.customer_deletion_is_pending(v_customer_id) then
    return jsonb_build_object('ok', false, 'reason', 'deletion_pending');
  end if;

  if p_consent_id is null then
    return jsonb_build_object('ok', false, 'reason', 'invalid_request');
  end if;

  select * into v_consent
  from public.consents
  where id = p_consent_id
    and customer_id = v_customer_id;

  if v_consent.id is null then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(
      v_customer_id::text || ':' || v_consent.tenant_id::text || ':' || v_consent.purpose,
      0
    )
  );

  select * into v_consent
  from public.consents
  where id = p_consent_id
    and customer_id = v_customer_id
  for update;

  if v_consent.id is null then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;

  if v_consent.status = 'revoked' then
    return jsonb_build_object(
      'ok', true,
      'consent_id', v_consent.id,
      'status', 'revoked',
      'revoked_at', v_consent.revoked_at,
      'already_revoked', true
    );
  end if;

  update public.consents
  set status = 'revoked',
      revoked_at = now()
  where id = v_consent.id
  returning revoked_at into v_revoked_at;

  return jsonb_build_object(
    'ok', true,
    'consent_id', v_consent.id,
    'status', 'revoked',
    'revoked_at', v_revoked_at,
    'already_revoked', false
  );
end;
$$;

create or replace function public.consent_record_assisted(
  p_tenant_id uuid,
  p_customer_id uuid,
  p_staff_auth_user_id uuid,
  p_policy_version_id uuid,
  p_evidence_document_id uuid,
  p_signature_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_now timestamptz := now();
  v_policy public.consent_policies;
  v_member_id uuid;
  v_consent_id uuid;
  v_signature_hash text := lower(nullif(btrim(p_signature_hash), ''));
begin
  if p_tenant_id is null
     or p_customer_id is null
     or p_staff_auth_user_id is null
     or p_policy_version_id is null
     or p_evidence_document_id is null then
    raise exception 'consent_arguments_invalid';
  end if;

  if v_signature_hash is null or v_signature_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'consent_signature_invalid';
  end if;

  if public.customer_deletion_is_pending(p_customer_id) then
    raise exception 'customer_deletion_pending';
  end if;

  if not exists (
    select 1
    from public.customer_identities ci
    where ci.id = p_customer_id
      and ci.status = 'active'
  ) then
    raise exception 'customer_not_active';
  end if;

  select * into v_policy
  from public.consent_policies
  where id = p_policy_version_id;

  if v_policy.id is null then
    raise exception 'consent_policy_not_found';
  end if;

  if v_policy.effective_from > v_now
     or (v_policy.retired_at is not null and v_policy.retired_at <= v_now) then
    raise exception 'consent_policy_not_active';
  end if;

  -- Assisted capture requires an active authorized staff member with an
  -- active applications.manage grant and assignment (or owner/admin).
  select m.id into v_member_id
  from public.organization_members m
  join public.organizations o
    on o.id = m.organization_id
   and o.status = 'active'
  where m.auth_user_id = p_staff_auth_user_id
    and m.organization_id = p_tenant_id
    and m.status = 'active'
    and (
      m.role in ('owner', 'admin')
      or exists (
        select 1
        from public.customer_assignments ca
        where ca.organization_id = p_tenant_id
          and ca.customer_id = p_customer_id
          and ca.member_id = m.id
      )
    )
    and exists (
      select 1
      from public.shop_access_grants g
      where g.customer_id = p_customer_id
        and g.tenant_id = p_tenant_id
        and g.status = 'active'
        and (g.expires_at is null or g.expires_at > v_now)
        and 'applications.manage' = any(g.purposes)
    )
  limit 1;

  if v_member_id is null then
    raise exception 'consent_staff_not_authorized';
  end if;

  if not exists (
    select 1
    from public.customer_documents d
    where d.id = p_evidence_document_id
      and d.customer_id = p_customer_id
      and d.status = 'active'
  ) then
    raise exception 'consent_evidence_invalid';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(
      p_customer_id::text || ':' || p_tenant_id::text || ':' || v_policy.purpose,
      0
    )
  );

  update public.consents
  set status = 'expired'
  where tenant_id = p_tenant_id
    and customer_id = p_customer_id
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
    captured_by_member_id,
    evidence_document_id,
    signature_hash,
    policy_text_hash,
    granted_at,
    created_at
  )
  values (
    p_tenant_id,
    p_customer_id,
    v_policy.purpose,
    v_policy.id,
    'granted',
    'assisted_signed',
    null,
    v_member_id,
    p_evidence_document_id,
    v_signature_hash,
    v_policy.text_hash,
    v_now,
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
    'capture_method', 'assisted_signed',
    'captured_by_member_id', v_member_id,
    'evidence_document_id', p_evidence_document_id,
    'granted_at', v_now
  );
end;
$$;

create or replace function public.consent_check(
  p_tenant_id uuid,
  p_customer_id uuid,
  p_purpose text,
  p_policy_version_id uuid default null,
  p_now timestamptz default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_match record;
  v_latest record;
  v_reason text;
begin
  if p_tenant_id is null or p_customer_id is null or p_purpose is null then
    raise exception 'consent_arguments_invalid';
  end if;

  if p_purpose not in (
    'document_storage',
    'ai_extraction',
    'ai_form_filling',
    'external_submission',
    'credential_handoff',
    'analytics',
    'marketing'
  ) then
    raise exception 'consent_purpose_invalid';
  end if;

  if not exists (
    select 1
    from public.organizations o
    where o.id = p_tenant_id
      and o.status = 'active'
  ) or not exists (
    select 1
    from public.customer_identities ci
    where ci.id = p_customer_id
      and ci.status = 'active'
  ) or public.customer_deletion_is_pending(p_customer_id) then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'missing',
      'consent_id', null,
      'policy_version_id', null
    );
  end if;

  if not exists (
    select 1
    from public.consents c
    where c.tenant_id = p_tenant_id
      and c.customer_id = p_customer_id
      and c.purpose = p_purpose
  ) then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'missing',
      'consent_id', null,
      'policy_version_id', null
    );
  end if;

  select c.id as consent_id, c.policy_version_id
  into v_match
  from public.consents c
  join public.consent_policies p
    on p.id = c.policy_version_id
   and p.purpose = p_purpose
  where c.tenant_id = p_tenant_id
    and c.customer_id = p_customer_id
    and c.purpose = p_purpose
    and (p_policy_version_id is null or c.policy_version_id = p_policy_version_id)
    and p.effective_from <= v_now
    and (p.retired_at is null or p.retired_at > v_now)
    and c.status = 'granted'
    and c.revoked_at is null
    and c.granted_at <= v_now
    and (c.expires_at is null or c.expires_at > v_now)
    and c.policy_text_hash = p.text_hash
  order by c.granted_at desc
  limit 1;

  if v_match.consent_id is not null then
    return jsonb_build_object(
      'allowed', true,
      'reason', 'active',
      'consent_id', v_match.consent_id,
      'policy_version_id', v_match.policy_version_id
    );
  end if;

  select c.id as consent_id,
         c.policy_version_id,
         c.status,
         c.revoked_at,
         c.expires_at,
         c.granted_at,
         c.policy_text_hash,
         p.text_hash
  into v_latest
  from public.consents c
  join public.consent_policies p
    on p.id = c.policy_version_id
   and p.purpose = p_purpose
  where c.tenant_id = p_tenant_id
    and c.customer_id = p_customer_id
    and c.purpose = p_purpose
    and (
      (p_policy_version_id is not null and c.policy_version_id = p_policy_version_id)
      or (
        p_policy_version_id is null
        and p.effective_from <= v_now
        and (p.retired_at is null or p.retired_at > v_now)
      )
    )
  order by c.created_at desc
  limit 1;

  if v_latest.consent_id is null then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'policy_mismatch',
      'consent_id', null,
      'policy_version_id', null
    );
  end if;

  if v_latest.status = 'revoked' or v_latest.revoked_at is not null then
    v_reason := 'revoked';
  elsif v_latest.status = 'expired'
     or (v_latest.expires_at is not null and v_latest.expires_at <= v_now) then
    v_reason := 'expired';
  elsif v_latest.granted_at > v_now then
    v_reason := 'not_yet_valid';
  elsif v_latest.policy_text_hash <> v_latest.text_hash then
    v_reason := 'policy_mismatch';
  else
    v_reason := 'expired';
  end if;

  return jsonb_build_object(
    'allowed', false,
    'reason', v_reason,
    'consent_id', v_latest.consent_id,
    'policy_version_id', v_latest.policy_version_id
  );
end;
$$;

create or replace function public.ai_run_record(
  p_tenant_id uuid,
  p_customer_id uuid,
  p_application_id uuid,
  p_job_id uuid,
  p_purpose text,
  p_provider text,
  p_model text,
  p_prompt_version text,
  p_input_refs jsonb,
  p_output_sha256 text,
  p_status text,
  p_consent_id uuid,
  p_worker_id text,
  p_token_count integer default null,
  p_cost_cents integer default null,
  p_duration_ms integer default null,
  p_error_code text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_uuid_regex constant text :=
    '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_provider text := nullif(btrim(p_provider), '');
  v_model text := nullif(btrim(p_model), '');
  v_prompt_version text := nullif(btrim(p_prompt_version), '');
  v_worker_id text := nullif(btrim(p_worker_id), '');
  v_error_code text := nullif(btrim(p_error_code), '');
  v_output_sha256 text := lower(nullif(btrim(p_output_sha256), ''));
  v_input_refs jsonb;
  v_consent_purpose text;
  v_doc_ids jsonb := '[]'::jsonb;
  v_doc_id text;
  v_doc_count integer;
  v_doc_distinct integer;
  v_run_id uuid;
begin
  if p_tenant_id is null
     or p_customer_id is null
     or p_application_id is null
     or p_job_id is null
     or p_consent_id is null then
    raise exception 'ai_run_payload_invalid';
  end if;

  if p_purpose is null or p_purpose not in ('extract', 'map', 'suggest_requirements') then
    raise exception 'ai_run_payload_invalid';
  end if;

  if p_status is null or p_status not in ('succeeded', 'failed', 'rejected') then
    raise exception 'ai_run_payload_invalid';
  end if;

  if v_provider is null
     or length(v_provider) > 64
     or v_model is null
     or length(v_model) > 200
     or v_prompt_version is null
     or length(v_prompt_version) > 120
     or v_worker_id is null
     or length(v_worker_id) > 120 then
    raise exception 'ai_run_payload_invalid';
  end if;

  if v_output_sha256 is not null and v_output_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'ai_run_payload_invalid';
  end if;

  if p_status = 'succeeded' and v_output_sha256 is null then
    raise exception 'ai_run_payload_invalid';
  end if;

  if (p_token_count is not null and p_token_count < 0)
     or (p_cost_cents is not null and p_cost_cents < 0)
     or (p_duration_ms is not null and p_duration_ms < 0) then
    raise exception 'ai_run_payload_invalid';
  end if;

  if v_error_code is not null and v_error_code !~ '^[a-z][a-z0-9_]{0,63}$' then
    raise exception 'ai_run_payload_invalid';
  end if;

  if p_input_refs is null or jsonb_typeof(p_input_refs) <> 'object' then
    raise exception 'ai_run_input_refs_invalid';
  end if;

  if (p_input_refs - 'input_sha256' - 'document_version_ids'
      - 'requirement_set_id' - 'form_template_version_id' - 'profile_version_id')
     <> '{}'::jsonb then
    raise exception 'ai_run_input_refs_invalid';
  end if;

  if (p_input_refs ->> 'input_sha256') is null
     or (p_input_refs ->> 'input_sha256') !~* '^[0-9a-f]{64}$' then
    raise exception 'ai_run_input_refs_invalid';
  end if;

  v_input_refs := jsonb_set(
    p_input_refs,
    '{input_sha256}',
    to_jsonb(lower(p_input_refs ->> 'input_sha256'))
  );

  if p_input_refs ? 'requirement_set_id' then
    if jsonb_typeof(p_input_refs -> 'requirement_set_id') <> 'string'
       or (p_input_refs ->> 'requirement_set_id') !~* v_uuid_regex then
      raise exception 'ai_run_input_refs_invalid';
    end if;

    v_input_refs := jsonb_set(
      v_input_refs,
      '{requirement_set_id}',
      to_jsonb(lower(p_input_refs ->> 'requirement_set_id'))
    );

    if not exists (
      select 1
      from public.requirement_sets rs
      where rs.id = lower(p_input_refs ->> 'requirement_set_id')::uuid
        and rs.customer_id = p_customer_id
        and (rs.tenant_id is null or rs.tenant_id = p_tenant_id)
    ) then
      raise exception 'ai_run_requirement_set_unauthorized';
    end if;
  end if;

  if p_input_refs ? 'form_template_version_id' then
    if jsonb_typeof(p_input_refs -> 'form_template_version_id') <> 'string'
       or (p_input_refs ->> 'form_template_version_id') !~* v_uuid_regex then
      raise exception 'ai_run_input_refs_invalid';
    end if;

    v_input_refs := jsonb_set(
      v_input_refs,
      '{form_template_version_id}',
      to_jsonb(lower(p_input_refs ->> 'form_template_version_id'))
    );
  end if;

  if p_input_refs ? 'profile_version_id' then
    if jsonb_typeof(p_input_refs -> 'profile_version_id') <> 'string'
       or (p_input_refs ->> 'profile_version_id') !~* v_uuid_regex then
      raise exception 'ai_run_input_refs_invalid';
    end if;

    v_input_refs := jsonb_set(
      v_input_refs,
      '{profile_version_id}',
      to_jsonb(lower(p_input_refs ->> 'profile_version_id'))
    );

    if not exists (
      select 1
      from public.customer_profile_versions pv
      where pv.id = lower(p_input_refs ->> 'profile_version_id')::uuid
        and pv.customer_id = p_customer_id
    ) then
      raise exception 'ai_run_profile_version_unauthorized';
    end if;
  end if;

  if p_input_refs ? 'document_version_ids' then
    if jsonb_typeof(p_input_refs -> 'document_version_ids') <> 'array' then
      raise exception 'ai_run_input_refs_invalid';
    end if;

    select count(*), count(distinct value)
    into v_doc_count, v_doc_distinct
    from jsonb_array_elements_text(p_input_refs -> 'document_version_ids');

    if v_doc_count <> v_doc_distinct then
      raise exception 'ai_run_input_refs_invalid';
    end if;

    for v_doc_id in
      select value from jsonb_array_elements_text(p_input_refs -> 'document_version_ids')
    loop
      if v_doc_id !~* v_uuid_regex then
        raise exception 'ai_run_input_refs_invalid';
      end if;

      if not exists (
        select 1
        from public.customer_document_versions v
        where v.id = lower(v_doc_id)::uuid
          and v.customer_id = p_customer_id
          and v.scan_status = 'clean'
      ) then
        raise exception 'ai_run_document_unauthorized';
      end if;

      v_doc_ids := v_doc_ids || jsonb_build_array(lower(v_doc_id));
    end loop;

    v_input_refs := jsonb_set(v_input_refs, '{document_version_ids}', v_doc_ids);
  end if;

  if not exists (
    select 1
    from public.organizations o
    where o.id = p_tenant_id
      and o.status = 'active'
  ) then
    raise exception 'ai_run_tenant_inactive';
  end if;

  if not exists (
    select 1
    from public.customer_identities ci
    where ci.id = p_customer_id
      and ci.status = 'active'
  ) or public.customer_deletion_is_pending(p_customer_id) then
    raise exception 'ai_run_customer_inactive';
  end if;

  if not exists (
    select 1
    from public.applications a
    where a.id = p_application_id
      and a.customer_id = p_customer_id
      and a.tenant_id = p_tenant_id
  ) then
    raise exception 'ai_run_application_invalid';
  end if;

  v_consent_purpose := case p_purpose
    when 'extract' then 'ai_extraction'
    else 'ai_form_filling'
  end;

  if not exists (
    select 1
    from public.consents c
    join public.consent_policies p on p.id = c.policy_version_id
    where c.id = p_consent_id
      and c.tenant_id = p_tenant_id
      and c.customer_id = p_customer_id
      and c.purpose = v_consent_purpose
      and c.status = 'granted'
      and c.revoked_at is null
      and c.granted_at <= now()
      and (c.expires_at is null or c.expires_at > now())
      and p.purpose = v_consent_purpose
      and p.effective_from <= now()
      and (p.retired_at is null or p.retired_at > now())
      and c.policy_text_hash = p.text_hash
  ) then
    raise exception 'consent_required';
  end if;

  insert into public.ai_runs (
    tenant_id,
    customer_id,
    application_id,
    job_id,
    purpose,
    provider,
    model,
    prompt_version,
    input_refs_json,
    output_sha256,
    status,
    consent_id,
    token_count,
    cost_cents,
    duration_ms,
    worker_id,
    error_code
  )
  values (
    p_tenant_id,
    p_customer_id,
    p_application_id,
    p_job_id,
    p_purpose,
    v_provider,
    v_model,
    v_prompt_version,
    v_input_refs,
    v_output_sha256,
    p_status,
    p_consent_id,
    p_token_count,
    p_cost_cents,
    p_duration_ms,
    v_worker_id,
    v_error_code
  )
  returning id into v_run_id;

  return jsonb_build_object(
    'ok', true,
    'ai_run_id', v_run_id,
    'status', p_status,
    'input_sha256', v_input_refs ->> 'input_sha256',
    'output_sha256', v_output_sha256
  );
end;
$$;

revoke all on function public.customer_consent_grant(uuid, uuid, timestamptz, text, text)
  from public, anon;
revoke all on function public.customer_consent_revoke(uuid)
  from public, anon;
revoke all on function public.consent_record_assisted(uuid, uuid, uuid, uuid, uuid, text)
  from public, anon, authenticated;
revoke all on function public.consent_check(uuid, uuid, text, uuid, timestamptz)
  from public, anon, authenticated;
revoke all on function public.ai_run_record(
  uuid, uuid, uuid, uuid, text, text, text, text, jsonb, text, text, uuid, text,
  integer, integer, integer, text
) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.customer_consent_grant(uuid, uuid, timestamptz, text, text)
      to authenticated;
    grant execute on function public.customer_consent_revoke(uuid)
      to authenticated;
  end if;

  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.consent_record_assisted(uuid, uuid, uuid, uuid, uuid, text)
      to service_role;
    grant execute on function public.consent_check(uuid, uuid, text, uuid, timestamptz)
      to service_role;
    grant execute on function public.ai_run_record(
      uuid, uuid, uuid, uuid, text, text, text, text, jsonb, text, text, uuid, text,
      integer, integer, integer, text
    ) to service_role;
  end if;
end
$$;
