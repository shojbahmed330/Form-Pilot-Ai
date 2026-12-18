-- Local rollback-only test for durable autopilot jobs, staff instruction
-- intake, idempotency, RLS, transitions/stages/events, leases/attempts,
-- pause/resume/cancel/retry, budgets, document-request resume, and audit.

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
  ('bbbb1111-1111-4111-8111-111111111111', 'Automation Org One', 'automation-org-one'),
  ('bbbb2222-2222-4222-8222-222222222222', 'Automation Org Two', 'automation-org-two');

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
    'bbbb1111-1111-4111-8111-111111111111',
    'a3333333-3333-4333-8333-333333333333',
    'Reviewer One', 'reviewer', 'active'
  ),
  (
    'cccc4444-4444-4444-8444-444444444444',
    'bbbb2222-2222-4222-8222-222222222222',
    'a4444444-4444-4444-8444-444444444444',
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
  'Existing Application',
  'Existing University',
  'draft'
);

-- Supporting requirement/gap/document request rows for resume trigger test.
insert into public.requirement_sets (
  id, application_id, customer_id, tenant_id, version, status, created_by
)
values (
  'ffff1111-1111-4111-8111-111111111111',
  'eeee1111-1111-4111-8111-111111111111',
  'b1111111-1111-4111-8111-111111111111',
  'bbbb1111-1111-4111-8111-111111111111',
  1,
  'validated',
  'test'
);

insert into public.gap_reports (
  id, requirement_set_id, application_id, customer_id, status, summary
)
values (
  'ffff4444-4444-4444-8444-444444444444',
  'ffff1111-1111-4111-8111-111111111111',
  'eeee1111-1111-4111-8111-111111111111',
  'b1111111-1111-4111-8111-111111111111',
  'requires_customer_action',
  '{}'::jsonb
);

insert into public.document_requests (
  id, tenant_id, customer_id, application_id, requirement_set_id,
  gap_report_id, status, expires_at
)
values (
  '11111111-aaaa-4111-8111-111111111111',
  'bbbb1111-1111-4111-8111-111111111111',
  'b1111111-1111-4111-8111-111111111111',
  'eeee1111-1111-4111-8111-111111111111',
  'ffff1111-1111-4111-8111-111111111111',
  'ffff4444-4444-4444-8444-444444444444',
  'open',
  now() + interval '7 days'
);

insert into test_ids values ('request1', '11111111-aaaa-4111-8111-111111111111');

-- Staff instruction intake: created application + job, idempotency, plan state.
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
  v_plan jsonb := '{
    "instructionText": "Apply for Karim to CSE department at XYZ University by 2027-01-15",
    "customerName": "Karim",
    "institutionName": "XYZ University",
    "programName": "CSE department",
    "deadline": "2027-01-15",
    "readyForPlanning": true,
    "clarificationQuestions": []
  }'::jsonb;
  v_result jsonb;
  v_again jsonb;
  v_job_id uuid;
  v_application_id uuid;
begin
  if has_table_privilege('authenticated', 'public.automation_jobs', 'INSERT')
     or has_table_privilege('authenticated', 'public.automation_jobs', 'UPDATE')
     or has_table_privilege('authenticated', 'public.automation_jobs', 'DELETE')
     or has_table_privilege('authenticated', 'public.automation_job_stages', 'INSERT')
     or has_table_privilege('authenticated', 'public.automation_job_events', 'INSERT') then
    raise exception 'authenticated must not write automation tables directly';
  end if;

  if has_function_privilege(
    'authenticated',
    'public.automation_job_transition(uuid, text, text, text, jsonb, jsonb)',
    'EXECUTE'
  ) or has_function_privilege(
    'authenticated',
    'public.automation_job_claim(text, integer, timestamptz)',
    'EXECUTE'
  ) or has_function_privilege(
    'authenticated',
    'public.automation_job_complete_attempt(uuid, uuid, text, text, integer)',
    'EXECUTE'
  ) then
    raise exception 'authenticated must not execute trusted orchestrator queue RPCs';
  end if;

  if has_function_privilege('anon', 'public.staff_create_automation_job(uuid, text, text, jsonb, uuid)', 'EXECUTE')
     or has_function_privilege('anon', 'public.staff_cancel_automation_job(uuid, text)', 'EXECUTE') then
    raise exception 'anon must not execute staff automation RPCs';
  end if;

  v_result := public.staff_create_automation_job(
    'b1111111-1111-4111-8111-111111111111',
    'Apply for Karim to CSE department at XYZ University by 2027-01-15',
    'automation-idem-0001',
    v_plan,
    null
  );

  if not (v_result ->> 'created')::boolean
     or v_result ->> 'status' <> 'instruction_received'
     or v_result ->> 'customer_id' <> 'b1111111-1111-4111-8111-111111111111'
     or v_result ->> 'operator_member_id' <> 'cccc2222-2222-4222-8222-222222222222' then
    raise exception 'staff instruction intake returned unexpected result: %', v_result;
  end if;

  v_job_id := (v_result ->> 'id')::uuid;
  v_application_id := (v_result ->> 'application_id')::uuid;

  insert into test_ids values ('job1', v_job_id);
  insert into test_ids values ('app1', v_application_id);

  if not exists (
    select 1 from public.applications
    where id = v_application_id
      and customer_id = 'b1111111-1111-4111-8111-111111111111'
      and tenant_id = 'bbbb1111-1111-4111-8111-111111111111'
      and title like 'CSE department%'
      and destination_name = 'XYZ University'
      and status = 'draft'
  ) then
    raise exception 'instruction intake did not create a linked draft application';
  end if;

  if not exists (
    select 1 from public.automation_job_events
    where job_id = v_job_id
      and event = 'job_created'
  ) then
    raise exception 'job creation event missing';
  end if;

  v_again := public.staff_create_automation_job(
    'b1111111-1111-4111-8111-111111111111',
    'Apply for Karim to CSE department at XYZ University by 2027-01-15',
    'automation-idem-0001',
    v_plan,
    null
  );

  if (v_again ->> 'created')::boolean or (v_again ->> 'id')::uuid <> v_job_id then
    raise exception 'repeat instruction must return existing job idempotently: %', v_again;
  end if;

  begin
    perform public.staff_create_automation_job(
      'b1111111-1111-4111-8111-111111111111',
      'Apply for Different Person to Law at Other University by 2027-02-01',
      'automation-idem-0001',
      v_plan,
      null
    );
    raise exception 'conflicting idempotency key must fail';
  exception
    when others then
      if sqlerrm not like '%automation_idempotency_conflict%' then raise; end if;
  end;

  v_result := public.staff_create_automation_job(
    'b1111111-1111-4111-8111-111111111111',
    'Apply for Karim',
    'automation-idem-0002',
    '{"readyForPlanning":false,"clarificationQuestions":["Which institution?"]}'::jsonb,
    null
  );

  if v_result ->> 'status' <> 'awaiting_clarification'
     or v_result ->> 'pause_reason' <> 'clarification_required' then
    raise exception 'ambiguous instruction should wait for clarification: %', v_result;
  end if;

  begin
    insert into public.automation_jobs (
      tenant_id, customer_id, application_id, instruction_text,
      instruction_hash, idempotency_key
    )
    values (
      'bbbb1111-1111-4111-8111-111111111111',
      'b1111111-1111-4111-8111-111111111111',
      v_application_id,
      'Direct insert',
      repeat('a', 64),
      'direct-insert-0001'
    );
    raise exception 'direct authenticated insert must fail';
  exception
    when insufficient_privilege then null;
  end;
end
$$;

reset role;

do $$
declare
  v_job1 uuid := (select id from test_ids where name = 'job1');
  v_app1 uuid := (select id from test_ids where name = 'app1');
begin
  if not exists (
    select 1 from public.organization_audit_events
    where organization_id = 'bbbb1111-1111-4111-8111-111111111111'
      and action = 'automation.job_created'
      and target_id = v_job1::text
      and metadata ->> 'application_id' = v_app1::text
  ) then
    raise exception 'organization audit event for automation job missing';
  end if;

  if exists (
    select 1 from public.organization_audit_events
    where action = 'automation.job_created'
      and (
        metadata::text like '%Karim%'
        or metadata::text like '%CSE department%'
        or metadata::text like '%Apply for%'
      )
  ) then
    raise exception 'automation audit metadata must not contain instruction text';
  end if;
end
$$;

-- Reviewer cannot create; org2/other customers cannot create for customer 1.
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
  begin
    perform public.staff_create_automation_job(
      'b1111111-1111-4111-8111-111111111111',
      'Apply for Karim to CSE at XYZ University by 2027-01-15',
      'reviewer-idem-0001'
    );
    raise exception 'reviewer instruction intake must fail';
  exception
    when others then
      if sqlerrm not like '%staff_role_not_permitted%' then raise; end if;
  end;
end
$$;

reset role;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'a4444444-4444-4444-8444-444444444444',
    'role', 'authenticated'
  )::text,
  true
);

do $$
begin
  if (select count(*) from public.automation_jobs) <> 0 then
    raise exception 'other organization must not see automation jobs';
  end if;

  begin
    perform public.staff_create_automation_job(
      'b1111111-1111-4111-8111-111111111111',
      'Apply for Karim to CSE at XYZ University by 2027-01-15',
      'cross-org-idem-0001'
    );
    raise exception 'cross-organization instruction intake must fail';
  exception
    when others then
      if sqlerrm not like '%automation_customer_not_authorized%' then raise; end if;
  end;
end
$$;

-- Service-role transitions, stage evidence, budget guard, claim/lease/retry.
reset role;

do $$
declare
  v_job1 uuid := (select id from test_ids where name = 'job1');
  v_app1 uuid := (select id from test_ids where name = 'app1');
  v_result jsonb;
  v_claim jsonb;
  v_claim2 jsonb;
  v_lease uuid;
  v_now timestamptz := now();
begin
  v_result := public.automation_job_transition(
    v_job1,
    'instruction_received',
    'planning',
    'planning',
    jsonb_build_object('plan_json', '{"readyForPlanning":true,"customerName":"Karim"}'::jsonb),
    jsonb_build_object(
      'stage_status', 'succeeded',
      'input_refs', jsonb_build_object('application_id', v_app1),
      'output_refs', jsonb_build_object('plan_version', 1)
    )
  );

  if v_result ->> 'status' <> 'planning'
     or (v_result -> 'plan_json' ->> 'customerName') <> 'Karim' then
    raise exception 'transition to planning failed: %', v_result;
  end if;

  if not exists (
    select 1 from public.automation_job_stages
    where job_id = v_job1
      and stage = 'planning'
      and status = 'succeeded'
      and output_refs ->> 'plan_version' = '1'
  ) then
    raise exception 'stage evidence row missing';
  end if;

  if not exists (
    select 1 from public.automation_job_events
    where job_id = v_job1
      and event = 'status_changed'
  ) then
    raise exception 'status change event missing';
  end if;

  begin
    perform public.automation_job_transition(
      v_job1,
      'planning',
      'planning',
      null,
      '{}'::jsonb,
      '{}'::jsonb
    );
    raise exception 'non-transition should fail';
  exception
    when others then
      if sqlerrm not like '%automation_job_invalid_transition%' then raise; end if;
  end;

  begin
    perform public.automation_job_transition(
      v_job1,
      'instruction_received',
      'planning',
      null,
      '{}'::jsonb,
      '{}'::jsonb
    );
    raise exception 'stale expected status must fail';
  exception
    when others then
      if sqlerrm not like '%automation_job_status_conflict%' then raise; end if;
  end;

  begin
    perform public.automation_job_transition(
      v_job1,
      'planning',
      'site_discovery',
      'planning',
      '{"cost_delta_cents":1000}'::jsonb,
      '{}'::jsonb
    );
    raise exception 'budget overrun must fail';
  exception
    when others then
      if sqlerrm not like '%automation_job_budget_exceeded%' then raise; end if;
  end;

  begin
    perform public.automation_job_transition(
      v_job1,
      'planning',
      'site_discovery',
      null,
      '{"unexpected_key":true}'::jsonb,
      '{}'::jsonb
    );
    raise exception 'unknown patch key must fail';
  exception
    when others then
      if sqlerrm not like '%automation_job_patch_invalid%' then raise; end if;
  end;

  v_result := public.automation_job_transition(
    v_job1,
    'planning',
    'site_discovery',
    'site_discovery',
    '{"cost_delta_cents":25}'::jsonb,
    '{"stage_status":"succeeded","output_refs":{"integration":"synthetic"}}'::jsonb
  );

  if v_result ->> 'status' <> 'site_discovery'
     or (v_result ->> 'cost_spent_cents')::integer <> 25 then
    raise exception 'transition with budget usage failed: %', v_result;
  end if;

  -- Claim/lease lifecycle.
  v_claim := public.automation_job_claim('worker-ai-1', 60000, v_now);

  if v_claim is null or (v_claim ->> 'id')::uuid <> v_job1 or (v_claim ->> 'attempt')::integer <> 1 then
    raise exception 'claim did not lease job1: %', v_claim;
  end if;

  v_lease := (v_claim ->> 'lease_id')::uuid;

  v_claim2 := public.automation_job_claim('worker-ai-2', 60000, v_now);

  if v_claim2 is not null then
    raise exception 'leased job must not be claimed twice';
  end if;

  begin
    perform public.automation_job_complete_attempt(v_job1, gen_random_uuid(), 'completed');
    raise exception 'wrong lease must fail';
  exception
    when others then
      if sqlerrm not like '%automation_job_lease_mismatch%' then raise; end if;
  end;

  v_result := public.automation_job_transition(
    v_job1,
    'site_discovery',
    'requirements_discovered',
    'requirements',
    '{}'::jsonb,
    '{"output_refs":{"requirement_set":"synthetic"}}'::jsonb
  );

  v_result := public.automation_job_complete_attempt(v_job1, v_lease, 'completed');

  if v_result ->> 'lease_id' is not null then
    raise exception 'completed attempt did not release lease';
  end if;

  v_claim := public.automation_job_claim('worker-ai-1', 60000, v_now);

  if v_claim is null or (v_claim ->> 'attempt')::integer <> 2 then
    raise exception 'next stage should claim attempt 2: %', v_claim;
  end if;

  v_lease := (v_claim ->> 'lease_id')::uuid;

  v_result := public.automation_job_complete_attempt(v_job1, v_lease, 'retry', 'stage_failed', 60000);

  if v_result ->> 'lease_id' is not null
     or v_result ->> 'error_code' <> 'stage_failed'
     or (v_result ->> 'next_run_at')::timestamptz <= v_now then
    raise exception 'retry outcome did not schedule backoff: %', v_result;
  end if;

  if public.automation_job_claim('worker-ai-1', 60000, v_now) is not null then
    raise exception 'job claimed before retry backoff elapsed';
  end if;

  v_claim := public.automation_job_claim('worker-ai-1', 60000, v_now + interval '61 seconds');

  if v_claim is null or (v_claim ->> 'attempt')::integer <> 3 then
    raise exception 'retry claim did not increment attempt: %', v_claim;
  end if;

  v_lease := (v_claim ->> 'lease_id')::uuid;
  v_result := public.automation_job_complete_attempt(v_job1, v_lease, 'completed');

  -- Exhausting attempts marks failed and releases the job.
  update public.automation_jobs
  set max_attempts = 3
  where id = v_job1;

  if public.automation_job_claim('worker-ai-1', 60000, v_now + interval '120 seconds') is not null then
    raise exception 'exhausted job must not be claimed';
  end if;

  if (
    select status from public.automation_jobs where id = v_job1
  ) <> 'failed' then
    raise exception 'exhausted attempts should fail job';
  end if;
end
$$;

-- Staff pause/resume/retry/cancel and authorization.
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
  v_job1 uuid := (select id from test_ids where name = 'job1');
  v_result jsonb;
begin
  v_result := public.staff_retry_automation_job(v_job1);

  if v_result ->> 'status' <> 'planning'
     or (v_result ->> 'attempt')::integer <> 0
     or v_result ->> 'error_code' is not null then
    raise exception 'staff retry did not reset failed job: %', v_result;
  end if;

  v_result := public.staff_pause_automation_job(v_job1, 'Operator review');

  if v_result ->> 'status' <> 'paused'
     or v_result ->> 'resume_status' <> 'planning'
     or v_result ->> 'pause_reason' <> 'Operator review' then
    raise exception 'staff pause returned unexpected result: %', v_result;
  end if;

  v_result := public.staff_resume_automation_job(v_job1);

  if v_result ->> 'status' <> 'planning'
     or v_result ->> 'resume_status' is not null
     or v_result ->> 'pause_reason' is not null then
    raise exception 'staff resume returned unexpected result: %', v_result;
  end if;

  v_result := public.staff_cancel_automation_job(v_job1, 'Operator cancelled');

  if v_result ->> 'status' <> 'cancelled'
     or v_result ->> 'cancel_requested_at' is null then
    raise exception 'staff cancel returned unexpected result: %', v_result;
  end if;

  begin
    perform public.staff_cancel_automation_job(v_job1, 'Twice');
    raise exception 'repeat cancel must fail';
  exception
    when others then
      if sqlerrm not like '%automation_job_not_cancellable%' then raise; end if;
  end;

  if (
    select count(*) from public.automation_jobs
  ) < 2 then
    raise exception 'assigned operator should see own customer jobs';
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
declare
  v_job1 uuid := (select id from test_ids where name = 'job1');
begin
  begin
    perform public.staff_cancel_automation_job(v_job1, 'Reviewer cannot');
    raise exception 'reviewer cancel must fail';
  exception
    when others then
      if sqlerrm not like '%staff_role_not_permitted%' then raise; end if;
  end;
end
$$;

-- Document request ready trigger resumes awaiting_documents job.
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
  v_job3 uuid;
begin
  v_result := public.staff_create_automation_job(
    'b1111111-1111-4111-8111-111111111111',
    'Apply for Karim to CSE at XYZ University by 2027-01-15',
    'document-resume-idem-0002',
    '{"readyForPlanning":true}'::jsonb,
    'eeee1111-1111-4111-8111-111111111111'
  );
  v_job3 := (v_result ->> 'id')::uuid;
  insert into test_ids values ('job3', v_job3);
end
$$;

reset role;

do $$
declare
  v_job3 uuid := (select id from test_ids where name = 'job3');
  v_request uuid := (select id from test_ids where name = 'request1');
  v_result jsonb;
  v_claim jsonb;
  v_now timestamptz := now();
begin
  perform public.automation_job_transition(v_job3, 'instruction_received', 'planning', 'planning', '{}'::jsonb, '{}'::jsonb);
  perform public.automation_job_transition(v_job3, 'planning', 'site_discovery', 'site_discovery', '{}'::jsonb, '{}'::jsonb);
  perform public.automation_job_transition(v_job3, 'site_discovery', 'requirements_discovered', 'requirements', '{}'::jsonb, '{}'::jsonb);
  perform public.automation_job_transition(v_job3, 'requirements_discovered', 'gap_analysis', 'gap_analysis', '{}'::jsonb, '{}'::jsonb);
  perform public.automation_job_transition(
    v_job3,
    'gap_analysis',
    'awaiting_documents',
    'document_request',
    jsonb_build_object('document_request_id', v_request),
    '{}'::jsonb
  );

  if (
    select status from public.automation_jobs where id = v_job3
  ) <> 'awaiting_documents' then
    raise exception 'job did not enter awaiting_documents';
  end if;

  update public.document_requests
  set status = 'ready'
  where id = v_request;

  if (
    select status from public.automation_jobs where id = v_job3
  ) <> 'documents_ready' then
    raise exception 'ready document request did not resume job';
  end if;

  v_claim := public.automation_job_claim('worker-ai-1', 60000, v_now);

  if v_claim is null or (v_claim ->> 'id')::uuid <> v_job3 then
    raise exception 'resumed job was not claimable: %', v_claim;
  end if;

  v_result := public.automation_job_complete_attempt(v_job3, (v_claim ->> 'lease_id')::uuid, 'completed');
  perform public.automation_job_transition(v_job3, 'documents_ready', 'filling', 'filling', '{}'::jsonb, '{}'::jsonb);
  perform public.automation_job_transition(v_job3, 'filling', 'ready_for_submission', 'snapshot', ('{"snapshot_hash":"' || repeat('c', 64) || '"}')::jsonb, '{}'::jsonb);
  perform public.automation_job_transition(v_job3, 'ready_for_submission', 'submitting', 'submission', '{}'::jsonb, '{}'::jsonb);
  v_result := public.automation_job_transition(v_job3, 'submitting', 'submitted', 'evidence', '{"receipt_reference":"RECEIPT-123"}'::jsonb, '{}'::jsonb);

  if v_result ->> 'status' <> 'submitted'
     or v_result ->> 'receipt_reference' <> 'RECEIPT-123' then
    raise exception 'submission completion transition failed: %', v_result;
  end if;

  begin
    update public.automation_jobs
    set status = 'failed'
    where id = v_job3;
    raise exception 'terminal submitted job must be immutable';
  exception
    when others then
      if sqlerrm not like '%automation_job_terminal_immutable%' then raise; end if;
  end;

  begin
    update public.automation_job_events
    set event = 'tampered'
    where job_id = v_job3;
    raise exception 'job events must be immutable';
  exception
    when others then
      if sqlerrm not like '%automation_job_event_immutable%' then raise; end if;
  end;

  begin
    update public.automation_job_stages
    set status = 'failed'
    where job_id = v_job3;
    raise exception 'job stages must be immutable';
  exception
    when others then
      if sqlerrm not like '%automation_job_stage_immutable%' then raise; end if;
  end;

  if not exists (
    select 1 from public.automation_job_events
    where job_id = v_job3
      and metadata ->> 'status' = 'documents_ready'
  ) then
    raise exception 'document request resume event missing';
  end if;

  if not exists (
    select 1 from public.organization_audit_events
    where action = 'automation.status_changed'
      and target_id = v_job3::text
      and metadata ->> 'status' = 'submitted'
  ) then
    raise exception 'submission audit event missing';
  end if;
end
$$;

-- Revoking the grant hides jobs from assigned staff RLS.
reset role;
update public.shop_access_grants
set status = 'revoked', revoked_at = now()
where id = 'dddd3333-3333-4333-8333-333333333333';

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
  if (select count(*) from public.automation_jobs) <> 0 then
    raise exception 'revoked applications.manage grant must hide automation jobs';
  end if;
end
$$;

reset role;

rollback;
