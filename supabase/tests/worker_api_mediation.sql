-- Local rollback-only tests for durable worker job-token replay/revocation and
-- browser worker job claim/heartbeat mediation.

begin;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin bypassrls;
  end if;
end
$$;

insert into public.customer_identities (id, status)
values
  ('a1111111-1111-4111-8111-111111111111', 'active');

insert into public.organizations (id, name, slug)
values
  ('a2222222-2222-4222-8222-222222222222', 'Worker API Org', 'worker-api-org');

insert into public.applications (
  id, customer_id, tenant_id, title, destination_name, status
)
values
  (
    'a3333333-3333-4333-8333-333333333333',
    'a1111111-1111-4111-8111-111111111111',
    'a2222222-2222-4222-8222-222222222222',
    'Worker API Application',
    'Example University',
    'in_preparation'
  );

insert into public.site_integrations (
  id, canonical_domain, canonical_url, display_name,
  status, tos_status, risk_tier, health_status
)
values (
  'a4444444-4444-4444-8444-444444444444',
  'worker.example.edu',
  'https://worker.example.edu/apply',
  'Worker Example',
  'approved',
  'approved',
  'standard',
  'passing'
);

insert into public.site_integration_revisions (
  id, integration_id, version, status, spec_json, spec_hash
)
values (
  'a5555555-5555-4555-8555-555555555555',
  'a4444444-4444-4444-8444-444444444444',
  1,
  'approved',
  '{
    "canonicalDomain": "worker.example.edu",
    "canonicalUrl": "https://worker.example.edu/apply",
    "displayName": "Worker Example",
    "urlPatterns": ["https://worker.example.edu/*"],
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
    "successSignal": {"selector": "#done", "receiptFormat": "reference"},
    "selectors": [
      {"name": "full_name", "selector": "#full_name", "required": true, "kind": "field"},
      {"name": "submit", "selector": "#submit", "required": true, "kind": "submit"}
    ],
    "testTargetUrl": "https://worker.example.edu/apply",
    "riskTier": "standard"
  }'::jsonb,
  repeat('a', 64)
);

update public.site_integrations
set current_revision_id = 'a5555555-5555-4555-8555-555555555555'
where id = 'a4444444-4444-4444-8444-444444444444';

insert into public.application_snapshots (
  id, application_id, customer_id, tenant_id, snapshot_number,
  title, destination_name, fields
)
values (
  'a6666666-6666-4666-8666-666666666666',
  'a3333333-3333-4333-8333-333333333333',
  'a1111111-1111-4111-8111-111111111111',
  'a2222222-2222-4222-8222-222222222222',
  1,
  'Worker API Application',
  'Example University',
  '[{"fieldKey":"full_name","value":"Synthetic Worker"}]'::jsonb
);

insert into public.automation_jobs (
  id, tenant_id, customer_id, application_id,
  status, instruction_text, instruction_hash, idempotency_key, plan_json,
  integration_id, integration_revision_id, snapshot_id, snapshot_hash
)
values
  (
    'a7777777-7777-4777-8777-777777777777',
    'a2222222-2222-4222-8222-222222222222',
    'a1111111-1111-4111-8111-111111111111',
    'a3333333-3333-4333-8333-333333333333',
    'submitting',
    'Apply for worker claim test',
    repeat('b', 64),
    'worker-claim-job-0001',
    '{"readyForPlanning":true}'::jsonb,
    'a4444444-4444-4444-8444-444444444444',
    'a5555555-5555-4555-8555-555555555555',
    'a6666666-6666-4666-8666-666666666666',
    public.application_snapshot_canonical_hash('a6666666-6666-4666-8666-666666666666')
  ),
  (
    'a8888888-8888-4888-8888-888888888888',
    'a2222222-2222-4222-8222-222222222222',
    'a1111111-1111-4111-8111-111111111111',
    'a3333333-3333-4333-8333-333333333333',
    'planning',
    'Second job for authorization version test',
    repeat('c', 64),
    'worker-auth-job-0002',
    '{"readyForPlanning":true}'::jsonb,
    null, null, null, null
  );

insert into public.submission_attempts (
  id, tenant_id, customer_id, application_id, job_id,
  snapshot_id, snapshot_hash, integration_id, integration_revision_id,
  idempotency_key, status
)
values (
  'a9999999-9999-4999-8999-999999999999',
  'a2222222-2222-4222-8222-222222222222',
  'a1111111-1111-4111-8111-111111111111',
  'a3333333-3333-4333-8333-333333333333',
  'a7777777-7777-4777-8777-777777777777',
  'a6666666-6666-4666-8666-666666666666',
  public.application_snapshot_canonical_hash('a6666666-6666-4666-8666-666666666666'),
  'a4444444-4444-4444-8444-444444444444',
  'a5555555-5555-4555-8555-555555555555',
  'worker-attempt-0001',
  'authorized'
);

do $$
declare
  v_result jsonb;
  v_hash text := repeat('e', 64);
  v_replay jsonb;
  v_status text;
  v_job jsonb;
  v_lease uuid;
  v_heartbeat jsonb;
begin
  -- Replay consumption is atomic and insert-if-absent.
  v_replay := public.worker_job_token_consume_replay(v_hash, now() + interval '5 minutes');
  if not (v_replay ->> 'consumed')::boolean then
    raise exception 'first replay consumption failed';
  end if;

  v_replay := public.worker_job_token_consume_replay(v_hash, now() + interval '5 minutes');
  if (v_replay ->> 'consumed')::boolean then
    raise exception 'duplicate replay token was accepted';
  end if;

  begin
    perform public.worker_job_token_consume_replay('not-a-hash', now() + interval '5 minutes');
    raise exception 'invalid replay hash accepted';
  exception
    when others then
      if sqlerrm not like '%worker_replay_invalid%' then
        raise;
      end if;
  end;

  -- Authorization version and revocation checks.
  v_result := public.worker_job_authorization_ensure('a7777777-7777-4777-8777-777777777777');
  if (v_result ->> 'authorization_version')::integer <> 1 then
    raise exception 'expected initial authorization version 1';
  end if;

  v_status := public.worker_job_token_check_revocation(
    'a7777777-7777-4777-8777-777777777777', 1
  );
  if v_status <> 'active' then
    raise exception 'expected active authorization, got %', v_status;
  end if;

  v_result := public.worker_job_authorization_revoke(
    'a7777777-7777-4777-8777-777777777777', 'operator_cancelled'
  );
  if (v_result ->> 'authorization_version')::integer <> 2 then
    raise exception 'revocation did not increment authorization version';
  end if;

  v_status := public.worker_job_token_check_revocation(
    'a7777777-7777-4777-8777-777777777777', 2
  );
  if v_status <> 'revoked' then
    raise exception 'expected revoked status, got %', v_status;
  end if;

  perform public.worker_job_authorization_ensure('a8888888-8888-4888-8888-888888888888');
  update public.worker_job_authorizations
  set authorization_version = 2
  where job_id = 'a8888888-8888-4888-8888-888888888888';
  v_status := public.worker_job_token_check_revocation(
    'a8888888-8888-4888-8888-888888888888', 1
  );
  if v_status <> 'superseded' then
    raise exception 'expected superseded status, got %', v_status;
  end if;

  -- Browser claim requires an authorized submission attempt and grants a lease.
  v_job := public.worker_browser_job_claim('browser-worker-1', 60000);
  if v_job is null then
    raise exception 'browser claim returned null';
  end if;
  if v_job ->> 'id' <> 'a7777777-7777-4777-8777-777777777777'
     or v_job ->> 'lease_owner' <> 'browser-worker-1'
     or v_job ->> 'lease_id' is null then
    raise exception 'unexpected browser claim payload: %', v_job;
  end if;

  v_lease := (v_job ->> 'lease_id')::uuid;

  if public.worker_browser_job_claim('browser-worker-2', 60000) is not null then
    raise exception 'leased job was claimed twice';
  end if;

  v_heartbeat := public.worker_job_heartbeat(
    'a7777777-7777-4777-8777-777777777777', v_lease, 120000
  );
  if v_heartbeat ->> 'lease_id' <> v_lease::text then
    raise exception 'heartbeat did not return matching lease';
  end if;

  begin
    perform public.worker_job_heartbeat(
      'a7777777-7777-4777-8777-777777777777',
      gen_random_uuid(),
      120000
    );
    raise exception 'wrong lease heartbeat accepted';
  exception
    when others then
      if sqlerrm not like '%automation_job_lease_mismatch%' then
        raise;
      end if;
  end;
end
$$;

rollback;
