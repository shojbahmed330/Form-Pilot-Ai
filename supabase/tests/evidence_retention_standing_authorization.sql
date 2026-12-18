-- Local rollback-only test for standing submission authorization (OD-01),
-- high-risk exact-approval enforcement, revocation race, and 180-day
-- hash/reference evidence retention purge (U-23). No real credentials/sites.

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
values ('bbbb1111-1111-4111-8111-111111111111', 'Retention Org One', 'retention-org-one');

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
  );

insert into public.shop_customer_links (
  id, customer_id, tenant_id, shop_id, status
)
values (
  'dddd1111-1111-4111-8111-111111111111',
  'b1111111-1111-4111-8111-111111111111',
  'bbbb1111-1111-4111-8111-111111111111',
  'dddd2222-2222-4222-8222-222222222222',
  'active'
);

insert into public.shop_access_grants (
  id, customer_id, tenant_id, shop_id, purposes, status
)
values (
  'dddd3333-3333-4333-8333-333333333333',
  'b1111111-1111-4111-8111-111111111111',
  'bbbb1111-1111-4111-8111-111111111111',
  'dddd2222-2222-4222-8222-222222222222',
  array['documents.read', 'documents.write', 'applications.manage'],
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
  'Retention Application',
  'Example University',
  'draft'
);

insert into test_ids values ('app1', 'eeee1111-1111-4111-8111-111111111111');

-- Create standard-risk and high-risk integrations via trusted RPCs.
do $$
declare
  v_standard jsonb := '{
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
  v_high jsonb := '{
    "canonicalDomain": "visa.example.org",
    "canonicalUrl": "https://visa.example.org/apply",
    "displayName": "High Risk Visa Portal",
    "urlPatterns": ["https://visa.example.org/*"],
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
    "blockers": [{"type": "captcha"}],
    "successSignal": {"selector": "#confirmation", "receiptFormat": "reference"},
    "selectors": [
      {"name": "full_name", "selector": "#full_name", "required": true, "kind": "field"},
      {"name": "submit", "selector": "#submit", "required": true, "kind": "submit"}
    ],
    "testTargetUrl": "https://visa.example.org/apply",
    "riskTier": "high"
  }'::jsonb;
  v_result jsonb;
  v_integration uuid;
  v_revision uuid;
begin
  v_result := public.site_integration_create_draft(
    v_standard, 'cccc1111-1111-4111-8111-111111111111', 'legal'
  );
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

  v_result := public.site_integration_create_draft(
    v_high, 'cccc1111-1111-4111-8111-111111111111', 'legal'
  );
  v_integration := (v_result ->> 'integration_id')::uuid;
  v_revision := (v_result ->> 'revision_id')::uuid;
  insert into test_ids values ('integration_high', v_integration);
  insert into test_ids values ('revision_high', v_revision);
  perform public.site_integration_review(
    v_integration, v_revision, 'approved',
    'cccc1111-1111-4111-8111-111111111111', 'Synthetic high-risk site', 'approved', 'high'
  );
  perform public.site_integration_record_canary(
    v_integration, v_revision, null, 'passed', false,
    '{"checks":[{"name":"submit","found":true}]}'::jsonb, 'worker'
  );
end
$$;

-- Enable both integrations for the tenant as Owner.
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
    (select id from test_ids where name = 'integration1'), true
  );
  if not (v_result ->> 'ok')::boolean then
    raise exception 'standard tenant enablement failed: %', v_result;
  end if;

  v_result := public.staff_set_site_integration_enablement(
    (select id from test_ids where name = 'integration_high'), true
  );
  if not (v_result ->> 'ok')::boolean then
    raise exception 'high-risk tenant enablement failed: %', v_result;
  end if;
end
$$;

-- Create durable automation job as assigned Operator.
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
    'retention-job-idem-0001',
    '{"readyForPlanning":true}'::jsonb,
    'eeee1111-1111-4111-8111-111111111111'
  );
  insert into test_ids values ('job1', (v_result ->> 'id')::uuid);
end
$$;

-- Snapshot + active external_submission consent.
reset role;

insert into public.application_snapshots (
  id, application_id, customer_id, tenant_id, snapshot_number,
  title, destination_name, fields, created_by_member_id
)
values (
  'f1111111-1111-4111-8111-111111111111',
  'eeee1111-1111-4111-8111-111111111111',
  'b1111111-1111-4111-8111-111111111111',
  'bbbb1111-1111-4111-8111-111111111111',
  1,
  'Retention Application',
  'Example University',
  '[{"field_key":"full_name","field_value":"Karim Rahman"}]'::jsonb,
  'cccc1111-1111-4111-8111-111111111111'
);

insert into test_ids values ('snapshot1', 'f1111111-1111-4111-8111-111111111111');

insert into public.consent_policies (
  id, purpose, version, locale, title, text_md, text_hash, effective_from
)
values (
  'c1111111-1111-4111-8111-111111111111',
  'external_submission', '2026-12-15', 'en', 'External submission consent',
  'Synthetic external submission consent text.',
  repeat('d', 64), now() - interval '1 day'
);

insert into public.consents (
  tenant_id, customer_id, purpose, policy_version_id, status,
  capture_method, customer_user_id, policy_text_hash, granted_at, created_at
)
values (
  'bbbb1111-1111-4111-8111-111111111111',
  'b1111111-1111-4111-8111-111111111111',
  'external_submission',
  'c1111111-1111-4111-8111-111111111111',
  'granted', 'portal',
  'c1111111-1111-4111-8111-111111111111',
  repeat('d', 64),
  now() - interval '1 hour', now() - interval '1 hour'
);

-- Without a standing authorization, the policy mode still requires exact approval.
do $$
declare
  v_result jsonb;
  v_hash text := public.application_snapshot_canonical_hash(
    (select id from test_ids where name = 'snapshot1')
  );
begin
  v_result := public.submission_attempt_authorize_with_policy(
    'bbbb1111-1111-4111-8111-111111111111',
    'b1111111-1111-4111-8111-111111111111',
    (select id from test_ids where name = 'app1'),
    (select id from test_ids where name = 'job1'),
    (select id from test_ids where name = 'snapshot1'),
    v_hash,
    (select id from test_ids where name = 'integration1'),
    (select id from test_ids where name = 'revision1'),
    'standing-idem-0001',
    'standing_authorization',
    null
  );

  if (v_result ->> 'allowed')::boolean or v_result ->> 'reason' <> 'approval_required' then
    raise exception 'standing authorization without customer grant must require approval: %', v_result;
  end if;

  v_result := public.submission_attempt_authorize_with_policy(
    'bbbb1111-1111-4111-8111-111111111111',
    'b1111111-1111-4111-8111-111111111111',
    (select id from test_ids where name = 'app1'),
    (select id from test_ids where name = 'job1'),
    (select id from test_ids where name = 'snapshot1'),
    v_hash,
    (select id from test_ids where name = 'integration_high'),
    (select id from test_ids where name = 'revision_high'),
    'standing-idem-0002',
    'standing_authorization',
    null
  );

  if (v_result ->> 'allowed')::boolean or v_result ->> 'reason' <> 'approval_required' then
    raise exception 'high-risk site must never allow standing authorization: %', v_result;
  end if;
end
$$;

-- Customer grants scoped standing authorization; cross-customer isolation and
-- high-risk refusal are enforced.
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
  v_grant jsonb;
  v_high_id uuid := (select id from test_ids where name = 'integration_high');
begin
  v_grant := public.customer_grant_submit_authorization(
    (select id from test_ids where name = 'app1'),
    (select id from test_ids where name = 'integration1'),
    'policy-2026-12',
    now() + interval '30 days'
  );

  if v_grant ->> 'status' <> 'active'
     or v_grant ->> 'policy_mode' <> 'standing_authorization'
     or v_grant ->> 'policy_version' <> 'policy-2026-12' then
    raise exception 'customer standing authorization grant failed: %', v_grant;
  end if;

  insert into test_ids values ('auth1', (v_grant ->> 'id')::uuid);

  begin
    perform public.customer_grant_submit_authorization(
      (select id from test_ids where name = 'app1'),
      v_high_id,
      'policy-2026-12',
      now() + interval '30 days'
    );
    raise exception 'high-risk standing grant must fail';
  exception
    when others then
      if sqlerrm not like '%high_risk_requires_exact_approval%' then raise; end if;
  end;

  begin
    insert into public.application_submit_authorizations (
      tenant_id, customer_id, application_id, integration_id,
      policy_version, expires_at
    )
    values (
      'bbbb1111-1111-4111-8111-111111111111',
      'b1111111-1111-4111-8111-111111111111',
      (select id from test_ids where name = 'app1'),
      (select id from test_ids where name = 'integration1'),
      'direct', now() + interval '1 day'
    );
    raise exception 'direct authenticated grant insert must fail';
  exception
    when insufficient_privilege then null;
  end;

  if (select count(*) from public.application_submit_authorizations) <> 1 then
    raise exception 'customer should see own submit authorization';
  end if;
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
begin
  if (select count(*) from public.application_submit_authorizations) <> 0 then
    raise exception 'other customer must not see submit authorizations';
  end if;
end
$$;

-- Service-role authorization before revocation.
reset role;

do $$
declare
  v_result jsonb;
  v_snapshot uuid := (select id from test_ids where name = 'snapshot1');
  v_hash text := public.application_snapshot_canonical_hash(
    (select id from test_ids where name = 'snapshot1')
  );
  v_auth1 uuid := (select id from test_ids where name = 'auth1');
begin
  if has_function_privilege(
    'authenticated',
    'public.submission_evidence_purge_due(integer, timestamptz)',
    'EXECUTE'
  ) or has_function_privilege(
    'authenticated',
    'public.submission_attempt_authorize_with_policy(uuid, uuid, uuid, uuid, uuid, text, uuid, uuid, text, text, uuid)',
    'EXECUTE'
  ) then
    raise exception 'authenticated must not execute service-role submission/retention RPCs';
  end if;

  v_result := public.submission_attempt_authorize_with_policy(
    'bbbb1111-1111-4111-8111-111111111111',
    'b1111111-1111-4111-8111-111111111111',
    (select id from test_ids where name = 'app1'),
    (select id from test_ids where name = 'job1'),
    v_snapshot,
    v_hash,
    (select id from test_ids where name = 'integration1'),
    (select id from test_ids where name = 'revision1'),
    'standing-idem-0003',
    'standing_authorization',
    null
  );

  if not (v_result ->> 'allowed')::boolean
     or v_result ->> 'authorization_id' <> v_auth1::text then
    raise exception 'active standing authorization should allow standard-risk submission: %', v_result;
  end if;

  insert into test_ids values ('attempt1', (v_result ->> 'attempt_id')::uuid);
end
$$;

-- Customer revokes the standing authorization through the customer RPC.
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
  v_auth1 uuid := (select id from test_ids where name = 'auth1');
  v_result jsonb;
begin
  v_result := public.customer_revoke_submit_authorization(v_auth1);

  if v_result ->> 'status' <> 'revoked' or v_result ->> 'revoked_at' is null then
    raise exception 'customer revoke submit authorization failed: %', v_result;
  end if;
end
$$;

-- Revocation race: external dispatch must be blocked and reauthorization must require approval.
reset role;

do $$
declare
  v_tenant uuid := 'bbbb1111-1111-4111-8111-111111111111';
  v_customer uuid := 'b1111111-1111-4111-8111-111111111111';
  v_app uuid := (select id from test_ids where name = 'app1');
  v_job uuid := (select id from test_ids where name = 'job1');
  v_snapshot uuid := (select id from test_ids where name = 'snapshot1');
  v_hash text := public.application_snapshot_canonical_hash(
    (select id from test_ids where name = 'snapshot1')
  );
  v_integration uuid := (select id from test_ids where name = 'integration1');
  v_revision uuid := (select id from test_ids where name = 'revision1');
  v_attempt1 uuid := (select id from test_ids where name = 'attempt1');
  v_result jsonb;
begin
  begin
    perform public.submission_attempt_mark_external_started(v_attempt1);
    raise exception 'revoked standing authorization must block external dispatch';
  exception
    when others then
      if sqlerrm not like '%submit_authorization_revoked%' then raise; end if;
  end;

  if (
    select status from public.submission_attempts where id = v_attempt1
  ) <> 'authorized' then
    raise exception 'blocked dispatch must leave attempt authorized';
  end if;

  v_result := public.submission_attempt_record_result(
    v_attempt1, 'failed', null, '{}'::jsonb, 'authorization_revoked'
  );
  if v_result ->> 'status' <> 'failed' then
    raise exception 'failed recording after revoked dispatch failed: %', v_result;
  end if;

  v_result := public.submission_attempt_authorize_with_policy(
    v_tenant, v_customer, v_app, v_job, v_snapshot, v_hash,
    v_integration, v_revision, 'standing-idem-0004', 'standing_authorization', null
  );

  if (v_result ->> 'allowed')::boolean or v_result ->> 'reason' <> 'approval_required' then
    raise exception 'revoked standing authorization must require exact approval: %', v_result;
  end if;
end
$$;

-- Customer grants a fresh standing authorization.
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
  v_grant jsonb;
begin
  v_grant := public.customer_grant_submit_authorization(
    (select id from test_ids where name = 'app1'),
    (select id from test_ids where name = 'integration1'),
    'policy-2026-12b',
    now() + interval '30 days'
  );

  if v_grant ->> 'status' <> 'active' then
    raise exception 'second standing grant failed: %', v_grant;
  end if;

  insert into test_ids values ('auth2', (v_grant ->> 'id')::uuid);
end
$$;

-- Submit with active standing authorization, then verify 180-day retention purge and expiry.
reset role;

do $$
declare
  v_tenant uuid := 'bbbb1111-1111-4111-8111-111111111111';
  v_customer uuid := 'b1111111-1111-4111-8111-111111111111';
  v_app uuid := (select id from test_ids where name = 'app1');
  v_job uuid := (select id from test_ids where name = 'job1');
  v_snapshot uuid := (select id from test_ids where name = 'snapshot1');
  v_hash text := public.application_snapshot_canonical_hash(
    (select id from test_ids where name = 'snapshot1')
  );
  v_integration uuid := (select id from test_ids where name = 'integration1');
  v_revision uuid := (select id from test_ids where name = 'revision1');
  v_auth1 uuid := (select id from test_ids where name = 'auth1');
  v_result jsonb;
  v_attempt2 uuid;
begin
  v_result := public.submission_attempt_authorize_with_policy(
    v_tenant, v_customer, v_app, v_job, v_snapshot, v_hash,
    v_integration, v_revision, 'standing-idem-0005', 'standing_authorization', null
  );

  if not (v_result ->> 'allowed')::boolean then
    raise exception 'regranted standing authorization should allow submission: %', v_result;
  end if;

  v_attempt2 := (v_result ->> 'attempt_id')::uuid;
  insert into test_ids values ('attempt2', v_attempt2);

  v_result := public.submission_attempt_mark_external_started(v_attempt2);
  if v_result ->> 'status' <> 'external_started' then
    raise exception 'external_started failed: %', v_result;
  end if;

  v_result := public.submission_attempt_record_result(
    v_attempt2, 'submitted', 'RECEIPT-RET-1',
    jsonb_build_object(
      'receiptHash', repeat('a', 64),
      'screenshotHashes', jsonb_build_array(repeat('b', 64))
    ),
    null
  );

  if v_result ->> 'status' <> 'submitted'
     or v_result ->> 'receipt_reference' <> 'RECEIPT-RET-1' then
    raise exception 'submitted result with standing authorization failed: %', v_result;
  end if;

  if (
    select evidence_retention_until
    from public.submission_attempts
    where id = v_attempt2
  ) < now() + interval '170 days' then
    raise exception 'default evidence retention must be about 180 days';
  end if;

  v_result := public.submission_evidence_purge_due(100, now());
  if (v_result ->> 'purged')::integer <> 0 then
    raise exception 'retention purge before deadline must not purge: %', v_result;
  end if;

  v_result := public.submission_evidence_purge_due(100, now() + interval '181 days');
  if (v_result ->> 'purged')::integer < 1 then
    raise exception 'retention purge after 180 days did not purge: %', v_result;
  end if;

  if not exists (
    select 1 from public.submission_attempts
    where id = v_attempt2
      and status = 'submitted'
      and receipt_reference is null
      and evidence_hashes = '{}'::jsonb
      and evidence_purged_at is not null
  ) then
    raise exception 'retention purge did not clear evidence while keeping status';
  end if;

  if not exists (
    select 1 from public.organization_audit_events
    where action = 'submission.evidence_purged'
      and target_id = v_attempt2::text
  ) then
    raise exception 'retention purge audit event missing';
  end if;

  v_result := public.submission_evidence_purge_due(100, now() + interval '181 days');
  if (v_result ->> 'purged')::integer <> 0 then
    raise exception 'retention purge must be idempotent: %', v_result;
  end if;

  begin
    update public.submission_attempts
    set evidence_hashes = '{"errorCode":"tampered"}'::jsonb
    where id = v_attempt2;
    raise exception 'post-purge tamper must fail';
  exception
    when others then
      if sqlerrm not like '%submission_attempt_immutable%' then raise; end if;
  end;

  v_result := public.submit_authorization_expire_due(now() + interval '31 days');
  if (v_result ->> 'expired')::integer < 1 then
    raise exception 'submit authorization expiry failed: %', v_result;
  end if;

  v_result := public.submission_attempt_authorize_with_policy(
    v_tenant, v_customer, v_app, v_job, v_snapshot, v_hash,
    v_integration, v_revision, 'standing-idem-0006', 'standing_authorization', null
  );

  if (v_result ->> 'allowed')::boolean or v_result ->> 'reason' <> 'approval_required' then
    raise exception 'expired standing authorization must require exact approval: %', v_result;
  end if;

  if not exists (
    select 1 from public.organization_audit_events
    where action = 'submit_authorization.granted'
      and target_id = v_auth1::text
  ) or not exists (
    select 1 from public.organization_audit_events
    where action = 'submit_authorization.revoked'
      and target_id = v_auth1::text
  ) then
    raise exception 'submit authorization audit events missing';
  end if;
end
$$;

reset role;

rollback;