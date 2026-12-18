-- Local rollback-only test for browser human handoff sessions and submission
-- authorization/idempotency/evidence/audit/RLS. No real credentials or sites.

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

create temp table test_ids (
  name text primary key,
  id uuid
) on commit drop;

grant select, insert on test_ids to authenticated;

insert into public.customer_identities (id, status)
values
  ('b1111111-1111-4111-8111-111111111111', 'active'),
  ('b2222222-2222-4222-8222-222222222222', 'active');

insert into public.customer_auth_identities (customer_id, auth_user_id)
values
  ('b1111111-1111-4111-8111-111111111111', 'c1111111-1111-4111-8111-111111111111'),
  ('b2222222-2222-4222-8222-222222222222', 'c2222222-2222-4222-8222-222222222222');

insert into public.organizations (id, name, slug)
values
  ('bbbb1111-1111-4111-8111-111111111111', 'Browser Org One', 'browser-org-one'),
  ('bbbb2222-2222-4222-8222-222222222222', 'Browser Org Two', 'browser-org-two');

insert into public.organization_members (
  id, organization_id, auth_user_id, display_name, role, status
)
values
  (
    'cccc1111-1111-4111-8111-111111111111',
    'bbbb1111-1111-4111-8111-111111111111',
    'a1111111-1111-4111-8111-111111111111',
    'Owner One', 'owner', 'active'
  ),
  (
    'cccc2222-2222-4222-8222-222222222222',
    'bbbb1111-1111-4111-8111-111111111111',
    'a2222222-2222-4222-8222-222222222222',
    'Operator One', 'operator', 'active'
  ),
  (
    'cccc3333-3333-4333-8333-333333333333',
    'bbbb2222-2222-4222-8222-222222222222',
    'a3333333-3333-4333-8333-333333333333',
    'Owner Two', 'owner', 'active'
  );

insert into public.shop_customer_links (
  id, customer_id, tenant_id, shop_id, status
)
values
  (
    'dddd1111-1111-4111-8111-111111111111',
    'b1111111-1111-4111-8111-111111111111',
    'bbbb1111-1111-4111-8111-111111111111',
    'dddd2222-2222-4222-8222-222222222222',
    'active'
  ),
  (
    'dddd5555-5555-4555-8555-555555555555',
    'b2222222-2222-4222-8222-222222222222',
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
    'b1111111-1111-4111-8111-111111111111',
    'bbbb1111-1111-4111-8111-111111111111',
    'dddd2222-2222-4222-8222-222222222222',
    array['documents.read', 'documents.write', 'applications.manage'],
    'active'
  ),
  (
    'dddd7777-7777-4777-8777-777777777777',
    'b2222222-2222-4222-8222-222222222222',
    'bbbb2222-2222-4222-8222-222222222222',
    'dddd6666-6666-4666-8666-666666666666',
    array['applications.manage'],
    'active'
  );

insert into public.customer_assignments (
  id, organization_id, customer_id, member_id, assignment_role
)
values (
  'dddd4444-4444-4444-8444-444444444444',
  'bbbb1111-1111-4111-8111-111111111111',
  'b1111111-1111-4111-8111-111111111111',
  'cccc2222-2222-4222-8222-222222222222',
  'operator'
);

insert into public.applications (
  id, customer_id, tenant_id, shop_id, title, destination_name, status
)
values (
  'eeee1111-1111-4111-8111-111111111111',
  'b1111111-1111-4111-8111-111111111111',
  'bbbb1111-1111-4111-8111-111111111111',
  'dddd2222-2222-4222-8222-222222222222',
  'Submission Application',
  'Example University',
  'draft'
);

insert into test_ids values ('app1', 'eeee1111-1111-4111-8111-111111111111');

-- Integration + canary + tenant enablement setup via trusted RPCs.
do $$
declare
  v_spec jsonb := '{
    "canonicalDomain": "example.edu",
    "canonicalUrl": "https://example.edu/admissions/apply",
    "displayName": "Example University Admissions",
    "urlPatterns": ["https://example.edu/admissions/*"],
    "fieldMap": [
      {
        "externalKey": "full_name",
        "label": "Full name",
        "semanticKey": "full_name",
        "source": "profile",
        "required": true,
        "selector": "#full_name"
      }
    ],
    "requirementRefs": ["full_name"],
    "authMethod": "public",
    "blockers": [],
    "successSignal": {"selector": "#confirmation", "receiptFormat": "reference"},
    "selectors": [
      {"name": "full_name", "selector": "#full_name", "required": true, "kind": "field"},
      {"name": "submit", "selector": "#submit", "required": true, "kind": "submit"}
    ],
    "testTargetUrl": "https://example.edu/admissions/apply",
    "riskTier": "standard"
  }'::jsonb;
  v_result jsonb;
  v_integration uuid;
  v_revision uuid;
begin
  v_result := public.site_integration_create_draft(v_spec, 'cccc1111-1111-4111-8111-111111111111', 'legal');
  v_integration := (v_result ->> 'integration_id')::uuid;
  v_revision := (v_result ->> 'revision_id')::uuid;
  insert into test_ids values ('integration1', v_integration);
  insert into test_ids values ('revision1', v_revision);

  perform public.site_integration_review(
    v_integration, v_revision, 'approved',
    'cccc1111-1111-4111-8111-111111111111', 'Synthetic approved site', 'approved', 'standard'
  );
  perform public.site_integration_record_canary(
    v_integration, v_revision, null, 'passed', false,
    '{"checks":[{"name":"submit","found":true}]}'::jsonb, 'worker'
  );
end
$$;

reset role;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'a1111111-1111-4111-8111-111111111111',
    'role', 'authenticated'
  )::text,
  true
);

do $$
declare
  v_result jsonb;
begin
  v_result := public.staff_set_site_integration_enablement(
    (select id from test_ids where name = 'integration1'),
    true
  );

  if not (v_result ->> 'ok')::boolean then
    raise exception 'tenant enablement failed: %', v_result;
  end if;
end
$$;

-- Create durable automation job via operator intake for FK links.
reset role;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'a2222222-2222-4222-8222-222222222222',
    'role', 'authenticated'
  )::text,
  true
);

do $$
declare
  v_result jsonb;
begin
  v_result := public.staff_create_automation_job(
    'b1111111-1111-4111-8111-111111111111',
    'Apply for Karim to CSE at Example University by 2027-01-15',
    'browser-job-idem-0001',
    '{"readyForPlanning":true}'::jsonb,
    'eeee1111-1111-4111-8111-111111111111'
  );
  insert into test_ids values ('job1', (v_result ->> 'id')::uuid);
end
$$;

-- Snapshots, approvals, consent policy/record setup.
reset role;

insert into public.application_snapshots (
  id, application_id, customer_id, tenant_id, snapshot_number,
  title, destination_name, fields, created_by_member_id
)
values
  (
    'f1111111-1111-4111-8111-111111111111',
    'eeee1111-1111-4111-8111-111111111111',
    'b1111111-1111-4111-8111-111111111111',
    'bbbb1111-1111-4111-8111-111111111111',
    1, 'Submission Application', 'Example University',
    '[{"field_key":"full_name","field_value":"Karim Rahman"}]'::jsonb,
    'cccc1111-1111-4111-8111-111111111111'
  ),
  (
    'f2222222-2222-4222-8222-222222222222',
    'eeee1111-1111-4111-8111-111111111111',
    'b1111111-1111-4111-8111-111111111111',
    'bbbb1111-1111-4111-8111-111111111111',
    2, 'Submission Application', 'Example University',
    '[{"field_key":"full_name","field_value":"Karim Rahman"}]'::jsonb,
    'cccc1111-1111-4111-8111-111111111111'
  ),
  (
    'f3333333-3333-4333-8333-333333333333',
    'eeee1111-1111-4111-8111-111111111111',
    'b1111111-1111-4111-8111-111111111111',
    'bbbb1111-1111-4111-8111-111111111111',
    3, 'Submission Application', 'Example University',
    '[{"field_key":"full_name","field_value":"Karim Rahman"}]'::jsonb,
    'cccc1111-1111-4111-8111-111111111111'
  );

insert into test_ids values ('snapshot1', 'f1111111-1111-4111-8111-111111111111');
insert into test_ids values ('snapshot2', 'f2222222-2222-4222-8222-222222222222');
insert into test_ids values ('snapshot3', 'f3333333-3333-4333-8333-333333333333');

insert into public.application_customer_approvals (
  id, application_id, customer_id, decision, snapshot_id, note
)
values
  (
    'a1111111-1111-4111-8111-111111111111',
    'eeee1111-1111-4111-8111-111111111111',
    'b1111111-1111-4111-8111-111111111111',
    'approved',
    'f1111111-1111-4111-8111-111111111111',
    'Synthetic exact snapshot approval'
  ),
  (
    'a2222222-2222-4222-8222-222222222222',
    'eeee1111-1111-4111-8111-111111111111',
    'b1111111-1111-4111-8111-111111111111',
    'approved',
    'f2222222-2222-4222-8222-222222222222',
    'Synthetic exact snapshot approval 2'
  ),
  (
    'a3333333-3333-4333-8333-333333333333',
    'eeee1111-1111-4111-8111-111111111111',
    'b1111111-1111-4111-8111-111111111111',
    'approved',
    'f3333333-3333-4333-8333-333333333333',
    'Synthetic exact snapshot approval 3'
  );

insert into test_ids values ('approval1', 'a1111111-1111-4111-8111-111111111111');
insert into test_ids values ('approval2', 'a2222222-2222-4222-8222-222222222222');
insert into test_ids values ('approval3', 'a3333333-3333-4333-8333-333333333333');

insert into public.consent_policies (
  id, purpose, version, locale, title, text_md, text_hash, effective_from
)
values (
  'c1111111-1111-4111-8111-111111111111',
  'external_submission', '2026-12-15', 'en', 'External submission consent',
  'Synthetic external submission consent text.',
  repeat('d', 64), now() - interval '1 day'
);

-- Submission authorization: consent, approval, snapshot, kill-switch gates.
do $$
declare
  v_snapshot1 uuid := (select id from test_ids where name = 'snapshot1');
  v_snapshot_hash text := public.application_snapshot_canonical_hash(
    (select id from test_ids where name = 'snapshot1')
  );
  v_tenant uuid := 'bbbb1111-1111-4111-8111-111111111111';
  v_customer uuid := 'b1111111-1111-4111-8111-111111111111';
  v_app uuid := (select id from test_ids where name = 'app1');
  v_job uuid := (select id from test_ids where name = 'job1');
  v_integration uuid := (select id from test_ids where name = 'integration1');
  v_revision uuid := (select id from test_ids where name = 'revision1');
  v_approval1 uuid := (select id from test_ids where name = 'approval1');
  v_result jsonb;
begin
  if has_function_privilege('authenticated', 'public.submission_attempt_authorize(uuid, uuid, uuid, uuid, uuid, text, uuid, uuid, text, uuid)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.human_handoff_create(uuid, uuid, uuid, uuid, text, text, text, text, timestamptz)', 'EXECUTE')
     or has_table_privilege('authenticated', 'public.submission_attempts', 'INSERT')
     or has_table_privilege('authenticated', 'public.human_handoff_sessions', 'INSERT') then
    raise exception 'authenticated must not write browser handoff/submission tables or execute service RPCs';
  end if;

  if has_function_privilege('anon', 'public.customer_human_handoff_view(uuid)', 'EXECUTE') then
    raise exception 'anon must not execute customer handoff view RPC';
  end if;

  v_result := public.submission_attempt_authorize(
    v_tenant, v_customer, v_app, v_job, v_snapshot1, v_snapshot_hash,
    v_integration, v_revision, 'submission-idem-0001', v_approval1
  );

  if (v_result ->> 'allowed')::boolean
     or v_result ->> 'reason' <> 'external_submission_consent_required' then
    raise exception 'missing external_submission consent must block: %', v_result;
  end if;

  insert into public.consents (
    tenant_id, customer_id, purpose, policy_version_id, status,
    capture_method, customer_user_id, policy_text_hash, granted_at, created_at
  )
  values (
    v_tenant, v_customer, 'external_submission',
    'c1111111-1111-4111-8111-111111111111', 'granted', 'portal',
    'c1111111-1111-4111-8111-111111111111', repeat('d', 64),
    now() - interval '1 hour', now() - interval '1 hour'
  );

  v_result := public.submission_attempt_authorize(
    v_tenant, v_customer, v_app, v_job, v_snapshot1, v_snapshot_hash,
    v_integration, v_revision, 'submission-idem-0001', null
  );

  if (v_result ->> 'allowed')::boolean or v_result ->> 'reason' <> 'approval_required' then
    raise exception 'exact snapshot approval must be required: %', v_result;
  end if;

  v_result := public.submission_attempt_authorize(
    v_tenant, v_customer, v_app, v_job, v_snapshot1,
    repeat('0', 64), v_integration, v_revision, 'submission-idem-0001', v_approval1
  );

  if (v_result ->> 'allowed')::boolean or v_result ->> 'reason' <> 'snapshot_hash_mismatch' then
    raise exception 'snapshot hash mismatch must block: %', v_result;
  end if;

  v_result := public.submission_attempt_authorize(
    v_tenant, v_customer, v_app, v_job, gen_random_uuid(),
    repeat('0', 64), v_integration, v_revision, 'submission-idem-0001', v_approval1
  );

  if (v_result ->> 'allowed')::boolean or v_result ->> 'reason' <> 'snapshot_not_found' then
    raise exception 'missing snapshot must block: %', v_result;
  end if;

  v_result := public.site_integration_set_kill_switch(
    'integration', v_integration, null, true, 'Submission pause', null
  );

  v_result := public.submission_attempt_authorize(
    v_tenant, v_customer, v_app, v_job, v_snapshot1, v_snapshot_hash,
    v_integration, v_revision, 'submission-idem-0001', v_approval1
  );

  if (v_result ->> 'allowed')::boolean or v_result ->> 'reason' <> 'kill_switch_active' then
    raise exception 'kill switch must block submission: %', v_result;
  end if;

  perform public.site_integration_set_kill_switch(
    'integration', v_integration, null, false, 'Resume', null
  );

  v_result := public.submission_attempt_authorize(
    v_tenant, v_customer, v_app, v_job, v_snapshot1, v_snapshot_hash,
    v_integration, v_revision, 'submission-idem-0001', v_approval1
  );

  if not (v_result ->> 'allowed')::boolean
     or v_result ->> 'status' <> 'authorized'
     or v_result ->> 'resume' <> 'false' then
    raise exception 'valid submission authorization failed: %', v_result;
  end if;

  insert into test_ids values ('attempt1', (v_result ->> 'attempt_id')::uuid);

  v_result := public.submission_attempt_authorize(
    v_tenant, v_customer, v_app, v_job, v_snapshot1, v_snapshot_hash,
    v_integration, v_revision, 'submission-idem-0001', v_approval1
  );

  if not (v_result ->> 'allowed')::boolean or v_result ->> 'resume' <> 'true' then
    raise exception 'same idempotency key before dispatch should resume: %', v_result;
  end if;

  v_result := public.submission_attempt_authorize(
    v_tenant, v_customer, v_app, v_job, v_snapshot1, v_snapshot_hash,
    v_integration, v_revision, 'submission-idem-0002', v_approval1
  );

  if (v_result ->> 'allowed')::boolean or v_result ->> 'reason' <> 'duplicate_submission' then
    raise exception 'active attempt must block duplicate submission: %', v_result;
  end if;
end
$$;

-- Submission dispatch, evidence validation, result recording, reconciliation.
do $$
declare
  v_attempt1 uuid := (select id from test_ids where name = 'attempt1');
  v_tenant uuid := 'bbbb1111-1111-4111-8111-111111111111';
  v_customer uuid := 'b1111111-1111-4111-8111-111111111111';
  v_app uuid := (select id from test_ids where name = 'app1');
  v_job uuid := (select id from test_ids where name = 'job1');
  v_integration uuid := (select id from test_ids where name = 'integration1');
  v_revision uuid := (select id from test_ids where name = 'revision1');
  v_snapshot2 uuid := (select id from test_ids where name = 'snapshot2');
  v_snapshot3 uuid := (select id from test_ids where name = 'snapshot3');
  v_approval2 uuid := (select id from test_ids where name = 'approval2');
  v_approval3 uuid := (select id from test_ids where name = 'approval3');
  v_hash2 text := public.application_snapshot_canonical_hash(
    (select id from test_ids where name = 'snapshot2')
  );
  v_hash3 text := public.application_snapshot_canonical_hash(
    (select id from test_ids where name = 'snapshot3')
  );
  v_result jsonb;
  v_attempt2 uuid;
  v_attempt3 uuid;
begin
  v_result := public.submission_attempt_mark_external_started(v_attempt1);

  if v_result ->> 'status' <> 'external_started'
     or v_result ->> 'external_started_at' is null then
    raise exception 'external_started transition failed: %', v_result;
  end if;

  begin
    perform public.submission_attempt_mark_external_started(v_attempt1);
    raise exception 'double dispatch must fail';
  exception
    when others then
      if sqlerrm not like '%submission_attempt_invalid_transition%' then raise; end if;
  end;

  begin
    perform public.submission_attempt_record_result(v_attempt1, 'submitted', null, '{}'::jsonb, null);
    raise exception 'submitted result without receipt must fail';
  exception
    when others then
      if sqlerrm not like '%submission_receipt_required%' then raise; end if;
  end;

  begin
    perform public.submission_attempt_record_result(
      v_attempt1, 'submitted', 'RECEIPT-1',
      '{"receiptHash":"not-a-hash"}'::jsonb, null
    );
    raise exception 'invalid evidence hash must fail';
  exception
    when others then
      if sqlerrm not like '%submission_evidence_invalid%' then raise; end if;
  end;

  begin
    perform public.submission_attempt_record_result(
      v_attempt1, 'submitted', 'RECEIPT-1',
      '{"rawScreenshot":"base64"}'::jsonb, null
    );
    raise exception 'raw evidence key must fail';
  exception
    when others then
      if sqlerrm not like '%submission_evidence_invalid%' then raise; end if;
  end;

  v_result := public.submission_attempt_record_result(
    v_attempt1, 'submitted', 'RECEIPT-1',
    jsonb_build_object(
      'receiptHash', repeat('a', 64),
      'screenshotHashes', jsonb_build_array(repeat('b', 64)),
      'pageUrlHash', repeat('c', 64),
      'confirmationTextHash', repeat('d', 64)
    ),
    null
  );

  if v_result ->> 'status' <> 'submitted'
     or v_result ->> 'receipt_reference' <> 'RECEIPT-1'
     or jsonb_array_length(v_result -> 'evidence_hashes' -> 'screenshotHashes') <> 1 then
    raise exception 'submitted result recording failed: %', v_result;
  end if;

  begin
    update public.submission_attempts
    set receipt_reference = 'TAMPERED'
    where id = v_attempt1;
    raise exception 'submitted attempt must be immutable';
  exception
    when others then
      if sqlerrm not like '%submission_attempt_immutable%' then raise; end if;
  end;

  -- needs_review -> reconcile submitted.
  v_result := public.submission_attempt_authorize(
    v_tenant, v_customer, v_app, v_job, v_snapshot2, v_hash2,
    v_integration, v_revision, 'submission-idem-0003', v_approval2
  );
  v_attempt2 := (v_result ->> 'attempt_id')::uuid;
  perform public.submission_attempt_mark_external_started(v_attempt2);
  v_result := public.submission_attempt_record_result(
    v_attempt2, 'needs_review', null, '{"errorCode":"submission_timeout"}'::jsonb, null
  );

  if v_result ->> 'status' <> 'needs_review' or v_result ->> 'finished_at' is not null then
    raise exception 'uncertain outcome must enter needs_review: %', v_result;
  end if;

  v_result := public.submission_attempt_record_result(
    v_attempt2, 'submitted', 'RECEIPT-2', ('{"receiptHash":"' || repeat('e', 64) || '"}')::jsonb, null
  );

  if v_result ->> 'status' <> 'submitted' then
    raise exception 'needs_review reconciliation failed: %', v_result;
  end if;

  -- A failed attempt allows a new authorized attempt for the same snapshot.
  v_result := public.submission_attempt_authorize(
    v_tenant, v_customer, v_app, v_job, v_snapshot3, v_hash3,
    v_integration, v_revision, 'submission-idem-0004', v_approval3
  );
  v_attempt3 := (v_result ->> 'attempt_id')::uuid;
  v_result := public.submission_attempt_record_result(
    v_attempt3, 'failed', null, '{}'::jsonb, 'known_site_error'
  );

  if v_result ->> 'status' <> 'failed' or v_result ->> 'error_code' <> 'known_site_error' then
    raise exception 'failed attempt recording failed: %', v_result;
  end if;

  v_result := public.submission_attempt_authorize(
    v_tenant, v_customer, v_app, v_job, v_snapshot3, v_hash3,
    v_integration, v_revision, 'submission-idem-0005', v_approval3
  );

  if not (v_result ->> 'allowed')::boolean or v_result ->> 'status' <> 'authorized' then
    raise exception 'new authorization after failed attempt failed: %', v_result;
  end if;

  if not exists (
    select 1 from public.organization_audit_events
    where action = 'submission.attempt_authorized'
      and target_id = v_attempt1::text
  ) or not exists (
    select 1 from public.organization_audit_events
    where action = 'submission.attempt_submitted'
      and target_id = v_attempt1::text
  ) then
    raise exception 'submission audit events missing';
  end if;
end
$$;

-- Human handoff sessions: no secrets, expiry, completion, cancellation, audit.
do $$
declare
  v_tenant uuid := 'bbbb1111-1111-4111-8111-111111111111';
  v_customer uuid := 'b1111111-1111-4111-8111-111111111111';
  v_app uuid := (select id from test_ids where name = 'app1');
  v_job uuid := (select id from test_ids where name = 'job1');
  v_handoff uuid;
  v_handoff_expired uuid;
  v_handoff_cancelled uuid;
  v_result jsonb;
begin
  v_result := public.human_handoff_create(
    v_tenant, v_customer, v_app, v_job, 'captcha',
    'CAPTCHA requires a human step', 'assisted_kiosk',
    'Complete the CAPTCHA in the isolated browser session.', now() + interval '15 minutes'
  );
  v_handoff := (v_result ->> 'id')::uuid;

  if v_result ->> 'status' <> 'pending' or v_result ->> 'handoff_type' <> 'captcha' then
    raise exception 'handoff creation failed: %', v_result;
  end if;

  begin
    perform public.human_handoff_create(
      v_tenant, v_customer, v_app, v_job, 'otp_mfa',
      'OTP', 'assisted_kiosk', null, now() + interval '30 hours'
    );
    raise exception 'handoff expiry over 24h must fail';
  exception
    when others then
      if sqlerrm not like '%human_handoff_expiry_invalid%' then raise; end if;
  end;

  begin
    perform public.human_handoff_create(
      v_tenant, v_customer, v_app, v_job, 'credential_vault',
      'Never allowed', 'assisted_kiosk', null, now() + interval '15 minutes'
    );
    raise exception 'credential vault handoff type must fail';
  exception
    when others then
      if sqlerrm not like '%human_handoff_type_invalid%' then raise; end if;
  end;

  v_result := public.human_handoff_complete(
    v_handoff, 'customer', null, 'c1111111-1111-4111-8111-111111111111', repeat('e', 64)
  );

  if v_result ->> 'status' <> 'completed'
     or v_result ->> 'completed_at' is null
     or v_result ->> 'completed_by_type' <> 'customer' then
    raise exception 'handoff completion failed: %', v_result;
  end if;

  begin
    perform public.human_handoff_complete(v_handoff, 'system', null, null, null);
    raise exception 'repeat handoff completion must fail';
  exception
    when others then
      if sqlerrm not like '%human_handoff_not_active%' then raise; end if;
  end;

  v_result := public.human_handoff_create(
    v_tenant, v_customer, v_app, v_job, 'otp_mfa',
    'OTP requires a human step', 'remote_handoff', null, now() + interval '10 minutes'
  );
  v_handoff_expired := (v_result ->> 'id')::uuid;

  v_result := public.human_handoff_expire_due(now() + interval '20 minutes');

  if (v_result ->> 'expired')::integer < 1 then
    raise exception 'handoff expire_due did not expire pending session: %', v_result;
  end if;

  if (
    select status from public.human_handoff_sessions where id = v_handoff_expired
  ) <> 'expired' then
    raise exception 'expired handoff status not persisted';
  end if;

  begin
    perform public.human_handoff_complete(v_handoff_expired, 'system', null, null, null);
    raise exception 'expired handoff must not complete';
  exception
    when others then
      if sqlerrm not like '%human_handoff_not_active%' then raise; end if;
  end;

  v_result := public.human_handoff_create(
    v_tenant, v_customer, v_app, v_job, 'login_required',
    'Login requires human handoff', 'assisted_kiosk', null, now() + interval '15 minutes'
  );
  v_handoff_cancelled := (v_result ->> 'id')::uuid;
  v_result := public.human_handoff_cancel(v_handoff_cancelled);

  if v_result ->> 'status' <> 'cancelled' then
    raise exception 'handoff cancellation failed: %', v_result;
  end if;

  if not exists (
    select 1 from public.organization_audit_events
    where action = 'handoff.created'
      and target_id = v_handoff::text
  ) or not exists (
    select 1 from public.organization_audit_events
    where action = 'handoff.completed'
      and target_id = v_handoff::text
  ) then
    raise exception 'handoff audit events missing';
  end if;

  if exists (
    select 1 from public.organization_audit_events
    where action like 'handoff.%'
      and (
        metadata ? 'instructions'
        or metadata::text like '%CAPTCHA requires%'
      )
  ) then
    raise exception 'handoff audit metadata must not contain instructions/text';
  end if;

  begin
    update public.human_handoff_sessions
    set status = 'pending'
    where id = v_handoff;
    raise exception 'completed handoff must be immutable';
  exception
    when others then
      if sqlerrm not like '%human_handoff_immutable%' then raise; end if;
  end;
end
$$;

-- Customer-safe handoff view, cross-customer denial, and staff RLS visibility.
reset role;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'c1111111-1111-4111-8111-111111111111',
    'role', 'authenticated'
  )::text,
  true
);

do $$
declare
  v_handoff uuid;
  v_result jsonb;
begin
  select id into v_handoff
  from public.human_handoff_sessions
  where status = 'completed'
  limit 1;

  v_result := public.customer_human_handoff_view(v_handoff);

  if not (v_result ->> 'ok')::boolean
     or v_result ->> 'status' <> 'completed'
     or v_result ? 'evidence_hash'
     or v_result ? 'completed_by_customer_user_id' then
    raise exception 'customer handoff view unsafe or unexpected: %', v_result;
  end if;

  if (select count(*) from public.human_handoff_sessions) < 1 then
    raise exception 'customer should see own handoff sessions';
  end if;

  if (select count(*) from public.submission_attempts) <> 0 then
    raise exception 'customer must not read internal submission attempts';
  end if;

  begin
    insert into public.human_handoff_sessions (
      tenant_id, customer_id, application_id, job_id, handoff_type,
      mode, reason, expires_at
    )
    values (
      'bbbb1111-1111-4111-8111-111111111111',
      'b1111111-1111-4111-8111-111111111111',
      'eeee1111-1111-4111-8111-111111111111',
      (select id from test_ids where name = 'job1'),
      'captcha', 'assisted_kiosk', 'direct', now() + interval '15 minutes'
    );
    raise exception 'direct authenticated handoff insert must fail';
  exception
    when insufficient_privilege then null;
  end;
end
$$;

reset role;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'c2222222-2222-4222-8222-222222222222',
    'role', 'authenticated'
  )::text,
  true
);

do $$
declare
  v_handoff uuid;
  v_result jsonb;
begin
  select id into v_handoff
  from public.human_handoff_sessions
  limit 1;
  -- Customer 2 cannot see customer 1's rows; use known id from a public-safe lookup impossible,
  -- so test a random id and cross-customer count.
  v_result := public.customer_human_handoff_view('00000000-0000-4000-8000-000000000000');

  if (v_result ->> 'ok')::boolean then
    raise exception 'unknown handoff view must fail';
  end if;

  if (select count(*) from public.human_handoff_sessions) <> 0 then
    raise exception 'customer 2 must not see customer 1 handoff sessions';
  end if;

  if (select count(*) from public.submission_attempts) <> 0 then
    raise exception 'customer 2 must not see submission attempts';
  end if;
end
$$;

-- Staff RLS visibility for org 1 operator and org 2 owner.
reset role;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'a2222222-2222-4222-8222-222222222222',
    'role', 'authenticated'
  )::text,
  true
);

do $$
begin
  if (select count(*) from public.submission_attempts) < 1 then
    raise exception 'assigned operator should see submission attempts';
  end if;

  if (select count(*) from public.human_handoff_sessions) < 1 then
    raise exception 'assigned operator should see handoff sessions';
  end if;
end
$$;

reset role;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'a3333333-3333-4333-8333-333333333333',
    'role', 'authenticated'
  )::text,
  true
);

do $$
begin
  if (select count(*) from public.submission_attempts) <> 0
     or (select count(*) from public.human_handoff_sessions) <> 0 then
    raise exception 'other organization must not see submission/handoff rows';
  end if;
end
$$;

reset role;

rollback;
