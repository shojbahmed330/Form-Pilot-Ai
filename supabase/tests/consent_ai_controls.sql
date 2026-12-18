-- Local rollback-only test for versioned consent policies/records, trusted
-- consent grant/revoke/check/assisted-capture RPCs, AI audit metadata, RLS,
-- and immutable audit behavior. No real customer data or provider calls.

begin;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin bypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
end
$$;

grant usage on schema public to service_role;
grant usage on schema public to authenticated;

-- Synthetic tenants, customers, staff, relationships, and applications.
insert into public.customer_identities (id, status)
values
  ('aaaa1111-1111-4111-8111-111111111111', 'active'),
  ('aaaa2222-2222-4222-8222-222222222222', 'active');

insert into public.customer_auth_identities (customer_id, auth_user_id)
values
  ('aaaa1111-1111-4111-8111-111111111111', 'aaaa7777-7777-4777-8777-777777777771'),
  ('aaaa2222-2222-4222-8222-222222222222', 'aaaa7777-7777-4777-8777-777777777772');

insert into public.organizations (id, name, slug)
values
  ('bbbb1111-1111-4111-8111-111111111111', 'Consent Org', 'consent-org'),
  ('bbbb2222-2222-4222-8222-222222222222', 'Other Consent Org', 'consent-other-org');

insert into public.organization_members (
  id, organization_id, auth_user_id, display_name, role, status
)
values
  (
    'cccc1111-1111-4111-8111-111111111111',
    'bbbb1111-1111-4111-8111-111111111111',
    'aaaa7777-7777-4777-8777-777777777773',
    'Owner', 'owner', 'active'
  ),
  (
    'cccc2222-2222-4222-8222-222222222222',
    'bbbb1111-1111-4111-8111-111111111111',
    'aaaa7777-7777-4777-8777-777777777774',
    'Operator', 'operator', 'active'
  ),
  (
    'cccc3333-3333-4333-8333-333333333333',
    'bbbb2222-2222-4222-8222-222222222222',
    'aaaa7777-7777-4777-8777-777777777775',
    'Other Owner', 'owner', 'active'
  );

insert into public.shop_customer_links (
  id, customer_id, tenant_id, shop_id, status
)
values
  (
    'dddd1111-1111-4111-8111-111111111111',
    'aaaa1111-1111-4111-8111-111111111111',
    'bbbb1111-1111-4111-8111-111111111111',
    'dddd2222-2222-4222-8222-222222222222',
    'active'
  ),
  (
    'dddd5555-5555-4555-8555-555555555555',
    'aaaa2222-2222-4222-8222-222222222222',
    'bbbb2222-2222-4222-8222-222222222222',
    'dddd6666-6666-4666-8666-666666666666',
    'active'
  );

insert into public.shop_access_grants (
  id, customer_id, tenant_id, shop_id, purposes, status
)
values
  (
    'dddd3333-3333-4333-8333-333333333333',
    'aaaa1111-1111-4111-8111-111111111111',
    'bbbb1111-1111-4111-8111-111111111111',
    'dddd2222-2222-4222-8222-222222222222',
    array['documents.read', 'documents.write', 'applications.manage'],
    'active'
  ),
  (
    'dddd7777-7777-4777-8777-777777777777',
    'aaaa2222-2222-4222-8222-222222222222',
    'bbbb2222-2222-4222-8222-222222222222',
    'dddd6666-6666-4666-8666-666666666666',
    array['documents.read', 'applications.manage'],
    'active'
  );

insert into public.customer_assignments (
  id, organization_id, customer_id, member_id, assignment_role
)
values (
  'dddd4444-4444-4444-8444-444444444444',
  'bbbb1111-1111-4111-8111-111111111111',
  'aaaa1111-1111-4111-8111-111111111111',
  'cccc2222-2222-4222-8222-222222222222',
  'operator'
);

insert into public.applications (
  id, customer_id, tenant_id, shop_id, title, destination_name, status
)
values
  (
    'eeee1111-1111-4111-8111-111111111111',
    'aaaa1111-1111-4111-8111-111111111111',
    'bbbb1111-1111-4111-8111-111111111111',
    'dddd2222-2222-4222-8222-222222222222',
    'CSE Application', 'Example University', 'draft'
  ),
  (
    'eeee2222-2222-4222-8222-222222222222',
    'aaaa2222-2222-4222-8222-222222222222',
    'bbbb2222-2222-4222-8222-222222222222',
    'dddd6666-6666-4666-8666-666666666666',
    'Other Application', 'Other University', 'draft'
  );

-- Synthetic customer documents in clean state for authorized AI audit runs.
insert into public.customer_documents (id, customer_id, category, status)
values
  (
    'd1111111-1111-4111-8111-111111111111',
    'aaaa1111-1111-4111-8111-111111111111',
    'passport', 'active'
  ),
  (
    'd2222222-2222-4222-8222-222222222222',
    'aaaa2222-2222-4222-8222-222222222222',
    'passport', 'active'
  );

insert into public.customer_document_versions (
  id, document_id, customer_id, version, sha256, mime_type, size_bytes,
  storage_bucket, storage_path, clean_storage_bucket, clean_storage_path,
  scan_status, scan_engine, scan_checked_at
)
values
  (
    'd3333333-3333-4333-8333-333333333333',
    'd1111111-1111-4111-8111-111111111111',
    'aaaa1111-1111-4111-8111-111111111111',
    1, repeat('1', 64), 'application/pdf', 1024,
    'customer-document-quarantine',
    'aaaa1111-1111-4111-8111-111111111111/passport.pdf',
    'customer-document-vault',
    'aaaa1111-1111-4111-8111-111111111111/clean/passport.pdf',
    'clean', 'clamav', now()
  ),
  (
    'd4444444-4444-4444-8444-444444444444',
    'd2222222-2222-4222-8222-222222222222',
    'aaaa2222-2222-4222-8222-222222222222',
    1, repeat('2', 64), 'application/pdf', 1024,
    'customer-document-quarantine',
    'aaaa2222-2222-4222-8222-222222222222/passport.pdf',
    'customer-document-vault',
    'aaaa2222-2222-4222-8222-222222222222/clean/passport.pdf',
    'clean', 'clamav', now()
  );

update public.customer_documents
set current_version_id = 'd3333333-3333-4333-8333-333333333333'
where id = 'd1111111-1111-4111-8111-111111111111';

update public.customer_documents
set current_version_id = 'd4444444-4444-4444-8444-444444444444'
where id = 'd2222222-2222-4222-8222-222222222222';

-- Versioned policies (synthetic text, no legal claim).
insert into public.consent_policies (
  id, purpose, version, locale, title, text_md, text_hash, effective_from
)
values
  (
    'c1111111-1111-4111-8111-111111111111',
    'ai_extraction', '2026-12-15', 'en', 'AI extraction consent',
    'Synthetic extraction consent text.',
    repeat('a', 64), now() - interval '1 day'
  ),
  (
    'c2222222-2222-4222-8222-222222222222',
    'ai_form_filling', '2026-12-15', 'en', 'AI form filling consent',
    'Synthetic form filling consent text.',
    repeat('b', 64), now() - interval '1 day'
  ),
  (
    'c3333333-3333-4333-8333-333333333333',
    'external_submission', '2026-12-15', 'en', 'External submission consent',
    'Synthetic external submission consent text.',
    repeat('c', 64), now() - interval '1 day'
  ),
  (
    'c4444444-4444-4444-8444-444444444444',
    'ai_extraction', '2027-01-15', 'en', 'Future AI extraction consent',
    'Synthetic future extraction consent text.',
    repeat('d', 64), now() + interval '30 days'
  ),
  (
    'c5555555-5555-4555-8555-555555555555',
    'ai_extraction', '2025-12-15', 'en', 'Retired AI extraction consent',
    'Synthetic retired extraction consent text.',
    repeat('e', 64), now() - interval '30 days'
  ),
  (
    'c6666666-6666-4666-8666-666666666666',
    'credential_handoff', '2026-12-15', 'en', 'Credential handoff consent',
    'Synthetic credential handoff consent text.',
    repeat('f', 64), now() - interval '1 day'
  );

update public.consent_policies
set retired_at = now() - interval '1 day'
where id = 'c5555555-5555-4555-8555-555555555555';

-- Policy constraints and immutability.
do $$
begin
  begin
    insert into public.consent_policies (
      purpose, version, locale, title, text_md, text_hash, effective_from
    )
    values (
      'service_access', '2026-12-15', 'en', 'Bad purpose',
      'Not a consent purpose.', repeat('1', 64), now()
    );
    raise exception 'service_access must not be accepted as a consent purpose';
  exception
    when check_violation then null;
  end;

  begin
    insert into public.consent_policies (
      purpose, version, locale, title, text_md, text_hash, effective_from
    )
    values (
      'analytics', '2026-12-15', 'en', 'Bad hash', 'Bad hash text.',
      'not-a-hash', now()
    );
    raise exception 'non-hex policy hash must fail';
  exception
    when check_violation then null;
  end;

  begin
    insert into public.consent_policies (
      purpose, version, locale, title, text_md, text_hash, effective_from
    )
    values (
      'ai_extraction', '2026-12-15', 'en', 'Duplicate version', 'Duplicate.',
      repeat('3', 64), now()
    );
    raise exception 'duplicate policy purpose/version/locale must fail';
  exception
    when unique_violation then null;
  end;

  begin
    update public.consent_policies
    set text_md = 'Tampered policy text.'
    where id = 'c1111111-1111-4111-8111-111111111111';
    raise exception 'policy text must be immutable';
  exception
    when others then
      if sqlerrm not like '%consent_policy_immutable%' then raise; end if;
  end;

  begin
    delete from public.consent_policies
    where id = 'c1111111-1111-4111-8111-111111111111';
    raise exception 'policy rows must not be deletable';
  exception
    when others then
      if sqlerrm not like '%consent_policy_immutable%' then raise; end if;
  end;

  if not exists (
    select 1 from public.consent_policies
    where id = 'c6666666-6666-4666-8666-666666666666'
      and purpose = 'credential_handoff'
  ) then
    raise exception 'credential_handoff policy purpose missing';
  end if;
end
$$;

-- Customer portal consent capture and customer-scoped RLS.
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'aaaa7777-7777-4777-8777-777777777771',
    'role', 'authenticated'
  )::text,
  true
);

do $$
declare
  v_result jsonb;
  v_consent_id uuid;
begin
  if has_function_privilege(
    'anon',
    'public.customer_consent_grant(uuid, uuid, timestamptz, text, text)',
    'EXECUTE'
  ) or has_function_privilege(
    'anon',
    'public.customer_consent_revoke(uuid)',
    'EXECUTE'
  ) then
    raise exception 'anon must not execute customer consent RPCs';
  end if;

  if not has_function_privilege(
    'authenticated',
    'public.customer_consent_grant(uuid, uuid, timestamptz, text, text)',
    'EXECUTE'
  ) or not has_function_privilege(
    'authenticated',
    'public.customer_consent_revoke(uuid)',
    'EXECUTE'
  ) then
    raise exception 'authenticated customer must be able to execute consent RPCs';
  end if;

  if has_function_privilege(
    'authenticated',
    'public.consent_check(uuid, uuid, text, uuid, timestamptz)',
    'EXECUTE'
  ) or has_function_privilege(
    'authenticated',
    'public.ai_run_record(uuid, uuid, uuid, uuid, text, text, text, text, jsonb, text, text, uuid, text, integer, integer, integer, text)',
    'EXECUTE'
  ) or has_function_privilege(
    'authenticated',
    'public.consent_record_assisted(uuid, uuid, uuid, uuid, uuid, text)',
    'EXECUTE'
  ) then
    raise exception 'authenticated must not execute trusted consent/AI audit RPCs';
  end if;

  if has_table_privilege('authenticated', 'public.consents', 'INSERT')
     or has_table_privilege('authenticated', 'public.consents', 'UPDATE')
     or has_table_privilege('authenticated', 'public.consents', 'DELETE')
     or has_table_privilege('authenticated', 'public.consent_policies', 'INSERT')
     or has_table_privilege('authenticated', 'public.ai_runs', 'INSERT')
     or has_table_privilege('authenticated', 'public.ai_runs', 'UPDATE')
     or has_table_privilege('authenticated', 'public.ai_runs', 'DELETE') then
    raise exception 'authenticated must not write consent/AI audit tables directly';
  end if;

  begin
    insert into public.consents (
      tenant_id, customer_id, purpose, policy_version_id, status,
      capture_method, customer_user_id, policy_text_hash, granted_at
    )
    values (
      'bbbb1111-1111-4111-8111-111111111111',
      'aaaa1111-1111-4111-8111-111111111111',
      'ai_extraction',
      'c1111111-1111-4111-8111-111111111111',
      'granted', 'portal',
      'aaaa7777-7777-4777-8777-777777777771',
      repeat('a', 64), now()
    );
    raise exception 'direct authenticated consent insert must fail';
  exception
    when insufficient_privilege then null;
  end;

  v_result := public.customer_consent_grant(
    'bbbb1111-1111-4111-8111-111111111111',
    'c1111111-1111-4111-8111-111111111111',
    null,
    repeat('1', 64),
    repeat('2', 64)
  );

  if not (v_result ->> 'ok')::boolean
     or v_result ->> 'status' <> 'granted'
     or v_result ->> 'purpose' <> 'ai_extraction'
     or v_result ->> 'capture_method' <> 'portal'
     or v_result ->> 'policy_version_id' <> 'c1111111-1111-4111-8111-111111111111'
     or v_result ->> 'policy_text_hash' <> repeat('a', 64) then
    raise exception 'portal consent grant returned unexpected payload: %', v_result;
  end if;

  v_consent_id := (v_result ->> 'consent_id')::uuid;

  if (
    select customer_user_id from public.consents where id = v_consent_id
  ) is distinct from 'aaaa7777-7777-4777-8777-777777777771'::uuid then
    raise exception 'portal consent must record the authenticated customer user';
  end if;

  if (select count(*) from public.consents) <> 1 then
    raise exception 'customer should see exactly the own consent';
  end if;

  v_result := public.customer_consent_grant(
    'bbbb1111-1111-4111-8111-111111111111',
    'c1111111-1111-4111-8111-111111111111'
  );

  if not (v_result ->> 'ok')::boolean
     or (v_result ->> 'consent_id')::uuid <> v_consent_id
     or not coalesce((v_result ->> 'reused')::boolean, false) then
    raise exception 'repeat grant for the same active policy must be idempotent: %', v_result;
  end if;

  v_result := public.customer_consent_grant(
    'bbbb1111-1111-4111-8111-111111111111',
    'c4444444-4444-4444-8444-444444444444'
  );

  if (v_result ->> 'ok')::boolean or v_result ->> 'reason' <> 'policy_not_active' then
    raise exception 'future policy must not be grantable: %', v_result;
  end if;

  v_result := public.customer_consent_grant(
    'bbbb1111-1111-4111-8111-111111111111',
    'c5555555-5555-4555-8555-555555555555'
  );

  if (v_result ->> 'ok')::boolean or v_result ->> 'reason' <> 'policy_not_active' then
    raise exception 'retired policy must not be grantable: %', v_result;
  end if;

  v_result := public.customer_consent_grant(
    'bbbb1111-1111-4111-8111-111111111111',
    'c1111111-1111-4111-8111-111111111111',
    now() - interval '1 hour'
  );

  if (v_result ->> 'ok')::boolean or v_result ->> 'reason' <> 'invalid_request' then
    raise exception 'past consent expiry must be rejected: %', v_result;
  end if;

  if (
    select consent_epoch from public.customer_identities
    where id = 'aaaa1111-1111-4111-8111-111111111111'
  ) <> 1 then
    raise exception 'portal grant must increment consent_epoch exactly once';
  end if;
end
$$;

-- Customer 2 cannot read or mutate customer 1's consents, and cannot grant
-- against a tenant they have no relationship with. Customer 2 can grant in
-- their own tenant with a separate purpose (no bundling).
reset role;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'aaaa7777-7777-4777-8777-777777777772',
    'role', 'authenticated'
  )::text,
  true
);

do $$
declare
  v_result jsonb;
begin
  if (select count(*) from public.consents) <> 0 then
    raise exception 'another customer must not see foreign consents';
  end if;

  v_result := public.customer_consent_grant(
    'bbbb1111-1111-4111-8111-111111111111',
    'c2222222-2222-4222-8222-222222222222'
  );

  if (v_result ->> 'ok')::boolean or v_result ->> 'reason' <> 'not_authorized' then
    raise exception 'cross-tenant consent grant was not rejected: %', v_result;
  end if;

  v_result := public.customer_consent_grant(
    'bbbb2222-2222-4222-8222-222222222222',
    'c2222222-2222-4222-8222-222222222222'
  );

  if not (v_result ->> 'ok')::boolean or v_result ->> 'purpose' <> 'ai_form_filling' then
    raise exception 'customer 2 own-tenant grant failed: %', v_result;
  end if;

  if (select count(*) from public.consents) <> 1 then
    raise exception 'customer 2 should see exactly the own consent';
  end if;

  v_result := public.customer_consent_revoke('33333333-3333-4333-8333-333333333333');

  if (v_result ->> 'ok')::boolean or v_result ->> 'reason' <> 'not_found' then
    raise exception 'foreign consent revoke was not rejected: %', v_result;
  end if;

  if (select count(*) from public.consent_policies) < 6 then
    raise exception 'authenticated must be able to read versioned consent policies';
  end if;
end
$$;

-- Staff session cannot use portal consent capture RPCs.
reset role;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'aaaa7777-7777-4777-8777-777777777773',
    'role', 'authenticated'
  )::text,
  true
);

do $$
declare
  v_result jsonb;
begin
  v_result := public.customer_consent_grant(
    'bbbb1111-1111-4111-8111-111111111111',
    'c1111111-1111-4111-8111-111111111111'
  );

  if (v_result ->> 'ok')::boolean or v_result ->> 'reason' <> 'unauthenticated' then
    raise exception 'staff session must not forge portal consent: %', v_result;
  end if;
end
$$;

-- Service-level consent evaluation and AI audit RPCs (postgres/service role).
reset role;

do $$
declare
  v_consent1 uuid;
  v_result jsonb;
  v_run_id uuid;
begin
  if not has_function_privilege(
    'service_role',
    'public.consent_check(uuid, uuid, text, uuid, timestamptz)',
    'EXECUTE'
  ) or not has_function_privilege(
    'service_role',
    'public.ai_run_record(uuid, uuid, uuid, uuid, text, text, text, text, jsonb, text, text, uuid, text, integer, integer, integer, text)',
    'EXECUTE'
  ) or not has_function_privilege(
    'service_role',
    'public.consent_record_assisted(uuid, uuid, uuid, uuid, uuid, text)',
    'EXECUTE'
  ) then
    raise exception 'service_role must execute trusted consent/AI audit RPCs';
  end if;

  select id into v_consent1
  from public.consents
  where tenant_id = 'bbbb1111-1111-4111-8111-111111111111'
    and customer_id = 'aaaa1111-1111-4111-8111-111111111111'
    and purpose = 'ai_extraction'
    and status = 'granted';

  if v_consent1 is null then
    raise exception 'expected active ai_extraction consent for customer 1';
  end if;

  v_result := public.consent_check(
    'bbbb1111-1111-4111-8111-111111111111',
    'aaaa1111-1111-4111-8111-111111111111',
    'ai_extraction',
    'c1111111-1111-4111-8111-111111111111',
    now()
  );

  if not (v_result ->> 'allowed')::boolean
     or v_result ->> 'reason' <> 'active'
     or (v_result ->> 'consent_id')::uuid <> v_consent1
     or v_result ->> 'policy_version_id' <> 'c1111111-1111-4111-8111-111111111111' then
    raise exception 'active consent check failed: %', v_result;
  end if;

  v_result := public.consent_check(
    'bbbb1111-1111-4111-8111-111111111111',
    'aaaa1111-1111-4111-8111-111111111111',
    'ai_extraction',
    null,
    now()
  );

  if not (v_result ->> 'allowed')::boolean or v_result ->> 'reason' <> 'active' then
    raise exception 'active-policy consent check without explicit version failed: %', v_result;
  end if;

  v_result := public.consent_check(
    'bbbb1111-1111-4111-8111-111111111111',
    'aaaa1111-1111-4111-8111-111111111111',
    'ai_form_filling',
    'c2222222-2222-4222-8222-222222222222',
    now()
  );

  if (v_result ->> 'allowed')::boolean or v_result ->> 'reason' <> 'missing' then
    raise exception 'missing purpose consent was not rejected: %', v_result;
  end if;

  v_result := public.consent_check(
    'bbbb1111-1111-4111-8111-111111111111',
    'aaaa1111-1111-4111-8111-111111111111',
    'ai_extraction',
    'c4444444-4444-4444-8444-444444444444',
    now()
  );

  if (v_result ->> 'allowed')::boolean or v_result ->> 'reason' <> 'policy_mismatch' then
    raise exception 'policy mismatch was not rejected: %', v_result;
  end if;

  v_result := public.consent_check(
    'bbbb1111-1111-4111-8111-111111111111',
    'aaaa2222-2222-4222-8222-222222222222',
    'ai_extraction',
    'c1111111-1111-4111-8111-111111111111',
    now()
  );

  if (v_result ->> 'allowed')::boolean or v_result ->> 'reason' <> 'missing' then
    raise exception 'cross-customer consent check was not rejected: %', v_result;
  end if;

  v_result := public.ai_run_record(
    'bbbb1111-1111-4111-8111-111111111111',
    'aaaa1111-1111-4111-8111-111111111111',
    'eeee1111-1111-4111-8111-111111111111',
    'f1111111-1111-4111-8111-111111111111',
    'extract',
    'mock',
    'mock-v1',
    'prompt-extract-1',
    jsonb_build_object(
      'document_version_ids',
      jsonb_build_array('d3333333-3333-4333-8333-333333333333'),
      'input_sha256',
      repeat('9', 64)
    ),
    repeat('8', 64),
    'succeeded',
    v_consent1,
    'worker-ai-1',
    1200,
    2,
    450,
    null
  );

  if not (v_result ->> 'ok')::boolean or v_result ->> 'status' <> 'succeeded' then
    raise exception 'valid AI run audit record failed: %', v_result;
  end if;

  v_run_id := (v_result ->> 'ai_run_id')::uuid;

  if not exists (
    select 1 from public.ai_runs
    where id = v_run_id
      and tenant_id = 'bbbb1111-1111-4111-8111-111111111111'
      and customer_id = 'aaaa1111-1111-4111-8111-111111111111'
      and application_id = 'eeee1111-1111-4111-8111-111111111111'
      and job_id = 'f1111111-1111-4111-8111-111111111111'
      and purpose = 'extract'
      and provider = 'mock'
      and model = 'mock-v1'
      and prompt_version = 'prompt-extract-1'
      and consent_id = v_consent1
      and status = 'succeeded'
      and output_sha256 = repeat('8', 64)
      and input_refs_json ->> 'input_sha256' = repeat('9', 64)
      and input_refs_json -> 'document_version_ids' ->> 0 = 'd3333333-3333-4333-8333-333333333333'
      and token_count = 1200
      and cost_cents = 2
      and duration_ms = 450
      and worker_id = 'worker-ai-1'
  ) then
    raise exception 'AI run audit row content is incomplete';
  end if;

  if not exists (
    select 1 from public.organization_audit_events
    where organization_id = 'bbbb1111-1111-4111-8111-111111111111'
      and action = 'ai.run_recorded'
      and target_type = 'ai_run'
      and target_id = v_run_id::text
      and metadata ->> 'provider' = 'mock'
      and metadata ->> 'model' = 'mock-v1'
      and metadata ->> 'prompt_version' = 'prompt-extract-1'
      and metadata ->> 'status' = 'succeeded'
      and metadata ->> 'purpose' = 'extract'
  ) then
    raise exception 'AI run audit event missing required provider/outcome metadata';
  end if;

  if not exists (
    select 1 from public.organization_audit_events
    where organization_id = 'bbbb1111-1111-4111-8111-111111111111'
      and action = 'consent.granted'
      and target_type = 'consent'
      and target_id = v_consent1::text
      and actor_type = 'customer'
      and metadata ->> 'purpose' = 'ai_extraction'
      and metadata ->> 'policy_version_id' = 'c1111111-1111-4111-8111-111111111111'
  ) then
    raise exception 'portal consent grant audit event missing';
  end if;

  if exists (
    select 1 from public.organization_audit_events
    where action in ('consent.granted', 'consent.revoked', 'consent.expired', 'ai.run_recorded')
      and (
        metadata ? 'ip_hash'
        or metadata ? 'user_agent_hash'
        or metadata ? 'signature_hash'
        or metadata ? 'raw_text'
        or metadata::text like '%@%'
      )
  ) then
    raise exception 'consent/AI audit metadata must not contain raw PII or secret fields';
  end if;

  -- Invalid AI run payloads fail closed.
  begin
    perform public.ai_run_record(
      'bbbb1111-1111-4111-8111-111111111111',
      'aaaa1111-1111-4111-8111-111111111111',
      'eeee1111-1111-4111-8111-111111111111',
      'f1111111-1111-4111-8111-111111111111',
      'extract', 'mock', 'mock-v1', 'p1',
      jsonb_build_object('input_sha256', repeat('9', 64), 'raw_text', 'secret'),
      repeat('8', 64), 'succeeded', v_consent1, 'worker-ai-1'
    );
    raise exception 'raw input refs key must be rejected';
  exception
    when others then
      if sqlerrm not like '%ai_run_input_refs_invalid%' then raise; end if;
  end;

  begin
    perform public.ai_run_record(
      'bbbb1111-1111-4111-8111-111111111111',
      'aaaa1111-1111-4111-8111-111111111111',
      'eeee1111-1111-4111-8111-111111111111',
      'f1111111-1111-4111-8111-111111111111',
      'extract', 'mock', 'mock-v1', 'p1',
      jsonb_build_object('input_sha256', repeat('9', 64)),
      'not-a-hash', 'succeeded', v_consent1, 'worker-ai-1'
    );
    raise exception 'invalid output hash must be rejected';
  exception
    when others then
      if sqlerrm not like '%ai_run_payload_invalid%' then raise; end if;
  end;

  begin
    perform public.ai_run_record(
      'bbbb1111-1111-4111-8111-111111111111',
      'aaaa1111-1111-4111-8111-111111111111',
      'eeee1111-1111-4111-8111-111111111111',
      'f1111111-1111-4111-8111-111111111111',
      'extract', 'mock', 'mock-v1', 'p1',
      jsonb_build_object('input_sha256', repeat('9', 64)),
      null, 'succeeded', v_consent1, 'worker-ai-1'
    );
    raise exception 'succeeded run without output hash must be rejected';
  exception
    when others then
      if sqlerrm not like '%ai_run_payload_invalid%' then raise; end if;
  end;

  begin
    perform public.ai_run_record(
      'bbbb1111-1111-4111-8111-111111111111',
      'aaaa1111-1111-4111-8111-111111111111',
      'eeee1111-1111-4111-8111-111111111111',
      'f1111111-1111-4111-8111-111111111111',
      'extract', 'mock', 'mock-v1', 'p1',
      jsonb_build_object(
        'document_version_ids',
        jsonb_build_array('d4444444-4444-4444-8444-444444444444'),
        'input_sha256',
        repeat('9', 64)
      ),
      repeat('8', 64), 'succeeded', v_consent1, 'worker-ai-1'
    );
    raise exception 'unauthorized document version must be rejected';
  exception
    when others then
      if sqlerrm not like '%ai_run_document_unauthorized%' then raise; end if;
  end;

  begin
    perform public.ai_run_record(
      'bbbb1111-1111-4111-8111-111111111111',
      'aaaa1111-1111-4111-8111-111111111111',
      'eeee2222-2222-4222-8222-222222222222',
      'f1111111-1111-4111-8111-111111111111',
      'extract', 'mock', 'mock-v1', 'p1',
      jsonb_build_object('input_sha256', repeat('9', 64)),
      repeat('8', 64), 'succeeded', v_consent1, 'worker-ai-1'
    );
    raise exception 'foreign application must be rejected';
  exception
    when others then
      if sqlerrm not like '%ai_run_application_invalid%' then raise; end if;
  end;

  begin
    perform public.ai_run_record(
      'bbbb1111-1111-4111-8111-111111111111',
      'aaaa1111-1111-4111-8111-111111111111',
      'eeee1111-1111-4111-8111-111111111111',
      'f1111111-1111-4111-8111-111111111111',
      'map', 'mock', 'mock-v1', 'p1',
      jsonb_build_object('input_sha256', repeat('9', 64)),
      repeat('8', 64), 'succeeded', v_consent1, 'worker-ai-1'
    );
    raise exception 'extraction consent must not authorize mapping';
  exception
    when others then
      if sqlerrm not like '%consent_required%' then raise; end if;
  end;

  begin
    perform public.ai_run_record(
      'bbbb1111-1111-4111-8111-111111111111',
      'aaaa1111-1111-4111-8111-111111111111',
      'eeee1111-1111-4111-8111-111111111111',
      'f1111111-1111-4111-8111-111111111111',
      'extract', '', 'mock-v1', 'p1',
      jsonb_build_object('input_sha256', repeat('9', 64)),
      repeat('8', 64), 'succeeded', v_consent1, 'worker-ai-1'
    );
    raise exception 'blank provider must be rejected';
  exception
    when others then
      if sqlerrm not like '%ai_run_payload_invalid%' then raise; end if;
  end;
end
$$;

-- Expired consent is treated as absent; a fresh portal grant expires the old
-- row, records it, and becomes active.
insert into public.consents (
  id, tenant_id, customer_id, purpose, policy_version_id, status,
  capture_method, customer_user_id, policy_text_hash, granted_at,
  expires_at, created_at
)
values (
  'e1111111-1111-4111-8111-111111111111',
  'bbbb1111-1111-4111-8111-111111111111',
  'aaaa1111-1111-4111-8111-111111111111',
  'ai_form_filling',
  'c2222222-2222-4222-8222-222222222222',
  'granted',
  'portal',
  'aaaa7777-7777-4777-8777-777777777771',
  repeat('b', 64),
  now() - interval '2 days',
  now() - interval '1 day',
  now() - interval '2 days'
);

do $$
declare
  v_result jsonb;
begin
  v_result := public.consent_check(
    'bbbb1111-1111-4111-8111-111111111111',
    'aaaa1111-1111-4111-8111-111111111111',
    'ai_form_filling',
    'c2222222-2222-4222-8222-222222222222',
    now()
  );

  if (v_result ->> 'allowed')::boolean or v_result ->> 'reason' <> 'expired' then
    raise exception 'expired consent must be treated as absent: %', v_result;
  end if;
end
$$;

-- Foreign customer cannot revoke a known consent row.
reset role;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'aaaa7777-7777-4777-8777-777777777772',
    'role', 'authenticated'
  )::text,
  true
);

do $$
declare
  v_result jsonb;
begin
  v_result := public.customer_consent_revoke('e1111111-1111-4111-8111-111111111111');

  if (v_result ->> 'ok')::boolean or v_result ->> 'reason' <> 'not_found' then
    raise exception 'foreign consent revoke by id was not rejected: %', v_result;
  end if;
end
$$;

-- Customer 1 grants fresh ai_form_filling consent; the expired row is closed.
reset role;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'aaaa7777-7777-4777-8777-777777777771',
    'role', 'authenticated'
  )::text,
  true
);

do $$
declare
  v_result jsonb;
  v_new_consent uuid;
  v_extraction_consent uuid;
  v_epoch integer;
begin
  v_result := public.customer_consent_grant(
    'bbbb1111-1111-4111-8111-111111111111',
    'c2222222-2222-4222-8222-222222222222'
  );

  if not (v_result ->> 'ok')::boolean or v_result ->> 'purpose' <> 'ai_form_filling' then
    raise exception 'fresh ai_form_filling grant failed: %', v_result;
  end if;

  v_new_consent := (v_result ->> 'consent_id')::uuid;

  if (
    select status from public.consents
    where id = 'e1111111-1111-4111-8111-111111111111'
  ) <> 'expired' then
    raise exception 'expired prior consent must be marked expired on fresh grant';
  end if;

  if (
    select status from public.consents
    where id = v_new_consent
  ) <> 'granted' then
    raise exception 'new consent must be granted';
  end if;

  select consent_epoch into v_epoch
  from public.customer_identities
  where id = 'aaaa1111-1111-4111-8111-111111111111';

  if v_epoch < 3 then
    raise exception 'fresh grant/expiry must increment consent_epoch, got %', v_epoch;
  end if;

  v_result := public.customer_consent_revoke(v_new_consent);

  if not (v_result ->> 'ok')::boolean or v_result ->> 'status' <> 'revoked' then
    raise exception 'customer revoke failed: %', v_result;
  end if;

  v_result := public.customer_consent_revoke(v_new_consent);

  if not (v_result ->> 'ok')::boolean
     or v_result ->> 'status' <> 'revoked'
     or not coalesce((v_result ->> 'already_revoked')::boolean, false) then
    raise exception 'repeat customer revoke must be idempotent: %', v_result;
  end if;

  select id into v_extraction_consent
  from public.consents
  where purpose = 'ai_extraction'
    and status = 'granted';

  if v_extraction_consent is null then
    raise exception 'expected active ai_extraction consent to revoke';
  end if;

  v_result := public.customer_consent_revoke(v_extraction_consent);

  if not (v_result ->> 'ok')::boolean or v_result ->> 'status' <> 'revoked' then
    raise exception 'ai_extraction consent revoke failed: %', v_result;
  end if;

  v_result := public.customer_consent_revoke('33333333-3333-4333-8333-333333333333');

  if (v_result ->> 'ok')::boolean or v_result ->> 'reason' <> 'not_found' then
    raise exception 'missing consent revoke was not rejected: %', v_result;
  end if;
end
$$;

-- Revoking the ai_extraction consent blocks both evaluation and AI runs.
reset role;

do $$
declare
  v_consent1 uuid;
  v_result jsonb;
begin
  select id into v_consent1
  from public.consents
  where tenant_id = 'bbbb1111-1111-4111-8111-111111111111'
    and customer_id = 'aaaa1111-1111-4111-8111-111111111111'
    and purpose = 'ai_extraction'
    and status = 'revoked';

  if v_consent1 is null then
    raise exception 'expected revoked ai_extraction consent';
  end if;

  v_result := public.consent_check(
    'bbbb1111-1111-4111-8111-111111111111',
    'aaaa1111-1111-4111-8111-111111111111',
    'ai_extraction',
    'c1111111-1111-4111-8111-111111111111',
    now()
  );

  if (v_result ->> 'allowed')::boolean or v_result ->> 'reason' <> 'revoked' then
    raise exception 'revoked consent must not authorize processing: %', v_result;
  end if;

  begin
    perform public.ai_run_record(
      'bbbb1111-1111-4111-8111-111111111111',
      'aaaa1111-1111-4111-8111-111111111111',
      'eeee1111-1111-4111-8111-111111111111',
      'f1111111-1111-4111-8111-111111111111',
      'extract', 'mock', 'mock-v1', 'p1',
      jsonb_build_object('input_sha256', repeat('9', 64)),
      repeat('8', 64), 'succeeded', v_consent1, 'worker-ai-1'
    );
    raise exception 'revoked consent must block AI run recording';
  exception
    when others then
      if sqlerrm not like '%consent_required%' then raise; end if;
  end;

  begin
    update public.consents
    set status = 'granted', revoked_at = null
    where id = v_consent1;
    raise exception 'revoked consent must not be resurrected';
  exception
    when others then
      if sqlerrm not like '%consent_immutable%' then raise; end if;
  end;

  if not exists (
    select 1 from public.organization_audit_events
    where organization_id = 'bbbb1111-1111-4111-8111-111111111111'
      and action = 'consent.revoked'
      and target_id = v_consent1::text
      and actor_type = 'customer'
  ) then
    raise exception 'consent revocation audit event missing';
  end if;

  if not exists (
    select 1 from public.organization_audit_events
    where organization_id = 'bbbb1111-1111-4111-8111-111111111111'
      and action = 'consent.expired'
      and target_id = 'e1111111-1111-4111-8111-111111111111'
  ) then
    raise exception 'consent expiry audit event missing';
  end if;
end
$$;

-- Assisted signed capture: service-role only, fresh evidence and authorized staff.
do $$
declare
  v_result jsonb;
  v_consent_id uuid;
begin
  v_result := public.consent_record_assisted(
    'bbbb1111-1111-4111-8111-111111111111',
    'aaaa1111-1111-4111-8111-111111111111',
    'aaaa7777-7777-4777-8777-777777777773',
    'c3333333-3333-4333-8333-333333333333',
    'd1111111-1111-4111-8111-111111111111',
    repeat('7', 64)
  );

  if not (v_result ->> 'ok')::boolean
     or v_result ->> 'capture_method' <> 'assisted_signed'
     or v_result ->> 'captured_by_member_id' <> 'cccc1111-1111-4111-8111-111111111111'
     or v_result ->> 'policy_text_hash' <> repeat('c', 64) then
    raise exception 'assisted capture returned unexpected payload: %', v_result;
  end if;

  v_consent_id := (v_result ->> 'consent_id')::uuid;

  if not exists (
    select 1 from public.organization_audit_events
    where organization_id = 'bbbb1111-1111-4111-8111-111111111111'
      and action = 'consent.granted'
      and target_id = v_consent_id::text
      and actor_type = 'staff'
      and actor_member_id = 'cccc1111-1111-4111-8111-111111111111'
      and metadata ->> 'capture_method' = 'assisted_signed'
  ) then
    raise exception 'assisted capture audit event missing';
  end if;

  v_result := public.consent_check(
    'bbbb1111-1111-4111-8111-111111111111',
    'aaaa1111-1111-4111-8111-111111111111',
    'external_submission',
    'c3333333-3333-4333-8333-333333333333',
    now()
  );

  if not (v_result ->> 'allowed')::boolean
     or (v_result ->> 'consent_id')::uuid <> v_consent_id then
    raise exception 'assisted external_submission consent not active: %', v_result;
  end if;

  -- Separate purposes are not bundled: external submission did not restore
  -- the revoked ai_extraction consent.
  v_result := public.consent_check(
    'bbbb1111-1111-4111-8111-111111111111',
    'aaaa1111-1111-4111-8111-111111111111',
    'ai_extraction',
    'c1111111-1111-4111-8111-111111111111',
    now()
  );

  if (v_result ->> 'allowed')::boolean then
    raise exception 'external_submission consent must not imply ai_extraction';
  end if;

  begin
    perform public.consent_record_assisted(
      'bbbb1111-1111-4111-8111-111111111111',
      'aaaa2222-2222-4222-8222-222222222222',
      'aaaa7777-7777-4777-8777-777777777775',
      'c3333333-3333-4333-8333-333333333333',
      'd2222222-2222-4222-8222-222222222222',
      repeat('7', 64)
    );
    raise exception 'assisted capture by unrelated staff must fail';
  exception
    when others then
      if sqlerrm not like '%consent_staff_not_authorized%' then raise; end if;
  end;

  begin
    perform public.consent_record_assisted(
      'bbbb1111-1111-4111-8111-111111111111',
      'aaaa1111-1111-4111-8111-111111111111',
      'aaaa7777-7777-4777-8777-777777777773',
      'c3333333-3333-4333-8333-333333333333',
      'd2222222-2222-4222-8222-222222222222',
      repeat('7', 64)
    );
    raise exception 'assisted capture with foreign evidence must fail';
  exception
    when others then
      if sqlerrm not like '%consent_evidence_invalid%' then raise; end if;
  end;

  begin
    perform public.consent_record_assisted(
      'bbbb1111-1111-4111-8111-111111111111',
      'aaaa1111-1111-4111-8111-111111111111',
      'aaaa7777-7777-4777-8777-777777777773',
      'c3333333-3333-4333-8333-333333333333',
      'd1111111-1111-4111-8111-111111111111',
      'not-a-signature-hash'
    );
    raise exception 'assisted capture with invalid signature hash must fail';
  exception
    when others then
      if sqlerrm not like '%consent_signature_invalid%' then raise; end if;
  end;

  begin
    perform public.consent_record_assisted(
      'bbbb1111-1111-4111-8111-111111111111',
      'aaaa1111-1111-4111-8111-111111111111',
      'aaaa7777-7777-4777-8777-777777777773',
      'c5555555-5555-4555-8555-555555555555',
      'd1111111-1111-4111-8111-111111111111',
      repeat('7', 64)
    );
    raise exception 'assisted capture with retired policy must fail';
  exception
    when others then
      if sqlerrm not like '%consent_policy_not_active%' then raise; end if;
  end;
end
$$;

-- AI audit rows are immutable and schema-level allowlisted.
do $$
declare
  v_run_id uuid;
  v_consent2 uuid;
begin
  select id into v_run_id
  from public.ai_runs
  where job_id = 'f1111111-1111-4111-8111-111111111111'
  limit 1;

  if v_run_id is null then
    raise exception 'expected recorded AI run';
  end if;

  begin
    update public.ai_runs
    set status = 'failed'
    where id = v_run_id;
    raise exception 'AI audit rows must be immutable';
  exception
    when others then
      if sqlerrm not like '%ai_run_immutable%' then raise; end if;
  end;

  begin
    delete from public.ai_runs
    where id = v_run_id;
    raise exception 'AI audit rows must not be deletable';
  exception
    when others then
      if sqlerrm not like '%ai_run_immutable%' then raise; end if;
  end;

  select id into v_consent2
  from public.consents
  where tenant_id = 'bbbb2222-2222-4222-8222-222222222222'
    and customer_id = 'aaaa2222-2222-4222-8222-222222222222'
    and purpose = 'ai_form_filling'
    and status = 'granted';

  if v_consent2 is null then
    raise exception 'expected active consent for direct-insert schema check';
  end if;

  begin
    insert into public.ai_runs (
      tenant_id, customer_id, application_id, job_id, purpose, provider,
      model, prompt_version, input_refs_json, output_sha256, status,
      consent_id, worker_id
    )
    values (
      'bbbb2222-2222-4222-8222-222222222222',
      'aaaa2222-2222-4222-8222-222222222222',
      'eeee2222-2222-4222-8222-222222222222',
      'f2222222-2222-4222-8222-222222222222',
      'map',
      'mock',
      'mock-v1',
      'p1',
      jsonb_build_object(
        'input_sha256', repeat('9', 64),
        'raw_text', 'must not be stored'
      ),
      repeat('8', 64),
      'succeeded',
      v_consent2,
      'worker-ai-1'
    );
    raise exception 'AI audit input refs must be schema-allowlisted';
  exception
    when check_violation then null;
  end;
end
$$;

-- Staff/customer RLS on consents and AI runs.
reset role;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'aaaa7777-7777-4777-8777-777777777771',
    'role', 'authenticated'
  )::text,
  true
);

do $$
begin
  if (select count(*) from public.ai_runs) <> 0 then
    raise exception 'customer must not see internal AI run audit rows';
  end if;

  if (select count(*) from public.consents) <> 4 then
    raise exception 'customer 1 should see 4 own consents, got %',
      (select count(*) from public.consents);
  end if;
end
$$;

reset role;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'aaaa7777-7777-4777-8777-777777777772',
    'role', 'authenticated'
  )::text,
  true
);

do $$
begin
  if (select count(*) from public.consents) <> 1 then
    raise exception 'customer 2 should see only their own consent';
  end if;

  if exists (
    select 1 from public.consents
    where customer_id <> 'aaaa2222-2222-4222-8222-222222222222'
  ) then
    raise exception 'customer 2 must not see foreign consents';
  end if;
end
$$;

-- Owner org 1 sees own tenant consents and AI runs; org 2 sees none of org 1.
reset role;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'aaaa7777-7777-4777-8777-777777777773',
    'role', 'authenticated'
  )::text,
  true
);

do $$
begin
  if (select count(*) from public.consents) <> 4 then
    raise exception 'owner org 1 should see 4 tenant consents, got %',
      (select count(*) from public.consents);
  end if;

  if (select count(*) from public.ai_runs) < 1 then
    raise exception 'owner org 1 should see tenant AI run audit rows';
  end if;

  if exists (
    select 1 from public.ai_runs
    where tenant_id <> 'bbbb1111-1111-4111-8111-111111111111'
  ) then
    raise exception 'owner org 1 must not see other-tenant AI runs';
  end if;
end
$$;

reset role;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'aaaa7777-7777-4777-8777-777777777775',
    'role', 'authenticated'
  )::text,
  true
);

do $$
begin
  if (select count(*) from public.consents) <> 1 then
    raise exception 'owner org 2 should see only org 2 consents';
  end if;

  if (select count(*) from public.ai_runs) <> 0 then
    raise exception 'owner org 2 must not see org 1 AI runs';
  end if;
end
$$;

-- Assigned operator with active documents.read grant sees consents but not
-- admin-only AI runs; revoking the grant hides consents (existing grant pattern).
reset role;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'aaaa7777-7777-4777-8777-777777777774',
    'role', 'authenticated'
  )::text,
  true
);

do $$
begin
  if (select count(*) from public.consents) <> 4 then
    raise exception 'assigned operator with grant should see tenant consents';
  end if;

  if (select count(*) from public.ai_runs) <> 0 then
    raise exception 'operator must not see admin-only AI run audit rows';
  end if;
end
$$;

reset role;
update public.shop_access_grants
set status = 'revoked', revoked_at = now()
where id = 'dddd3333-3333-4333-8333-333333333333';

set local role authenticated;

do $$
begin
  if (select count(*) from public.consents) <> 0 then
    raise exception 'revoked documents.read grant must hide consents';
  end if;
end
$$;

-- Authenticated can select ai_runs (RLS filters) but not write consent/AI tables.
do $$
begin
  if not has_table_privilege('authenticated', 'public.ai_runs', 'SELECT') then
    raise exception 'authenticated should have filtered SELECT on ai_runs';
  end if;

  if has_table_privilege('authenticated', 'public.consent_policies', 'UPDATE')
     or has_table_privilege('authenticated', 'public.consent_policies', 'DELETE') then
    raise exception 'authenticated must not mutate consent policies';
  end if;
end
$$;

reset role;

rollback;
