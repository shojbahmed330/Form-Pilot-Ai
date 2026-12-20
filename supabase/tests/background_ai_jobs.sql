-- Local rollback-only test for PostgreSQL-authoritative background AI job queue (Decision #8).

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

insert into public.customer_identities (id, status)
values ('a1111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'active');

insert into public.organizations (id, name, slug)
values ('b1111111-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'AI Queue Org', 'ai-queue-org');

insert into public.shop_customer_links (id, customer_id, tenant_id, shop_id, status)
values (
  'c1111111-cccc-4ccc-8ccc-cccccccccccc',
  'a1111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'b1111111-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  'd1111111-dddd-4ddd-8ddd-dddddddddddd',
  'active'
);

insert into public.applications (id, customer_id, tenant_id, shop_id, title, destination_name, status)
values (
  'e1111111-eeee-4eee-8eee-eeeeeeeeeeee',
  'a1111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'b1111111-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  'd1111111-dddd-4ddd-8ddd-dddddddddddd',
  'AI Queue Application',
  'AI Queue Destination',
  'draft'
);

do $$
begin
  if has_function_privilege('authenticated', 'public.ai_worker_job_enqueue(uuid, uuid, uuid, uuid, text, text, jsonb, integer)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.ai_worker_job_claim(text, integer, timestamptz)', 'EXECUTE')
     or has_function_privilege('anon', 'public.ai_worker_job_complete(uuid, uuid, text)', 'EXECUTE')
     or has_table_privilege('authenticated', 'public.ai_worker_jobs', 'SELECT')
     or has_table_privilege('authenticated', 'public.ai_worker_jobs', 'INSERT') then
    raise exception 'browser roles must not access AI worker job queue';
  end if;

  if not public.automation_job_transition_allowed('filling', 'ai_processing')
     or not public.automation_job_transition_allowed('ai_processing', 'ready_for_submission')
     or not public.automation_job_transition_allowed('ai_processing', 'awaiting_clarification') then
    raise exception 'ai_processing transitions missing';
  end if;
end
$$;

do $$
declare
  v_job jsonb;
  v_again jsonb;
  v_claim jsonb;
  v_claim2 jsonb;
  v_result jsonb;
  v_id uuid;
  v_id2 uuid;
  v_id3 uuid;
begin
  -- Idempotent enqueue.
  v_job := public.ai_worker_job_enqueue(
    'b1111111-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    'a1111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'e1111111-eeee-4eee-8eee-eeeeeeeeeeee',
    null, 'ai_extract', 'ai-job-key-0001',
    jsonb_build_object('document_version_ids', jsonb_build_array('v1')), 2
  );
  if not (v_job ->> 'created')::boolean or v_job ->> 'status' <> 'queued' then
    raise exception 'ai job enqueue failed: %', v_job;
  end if;
  v_id := (v_job ->> 'id')::uuid;

  v_again := public.ai_worker_job_enqueue(
    'b1111111-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    'a1111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'e1111111-eeee-4eee-8eee-eeeeeeeeeeee',
    null, 'ai_extract', 'ai-job-key-0001',
    jsonb_build_object('document_version_ids', jsonb_build_array('v1')), 2
  );
  if (v_again ->> 'created')::boolean or (v_again ->> 'id')::uuid <> v_id then
    raise exception 'idempotent enqueue returned a different job';
  end if;

  begin
    perform public.ai_worker_job_enqueue(
      'b1111111-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      'a1111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      'e1111111-eeee-4eee-8eee-eeeeeeeeeeee',
      null, 'ai_map', 'ai-job-key-0001', '{}'::jsonb, 2
    );
    raise exception 'conflicting idempotency key must fail';
  exception
    when others then
      if sqlerrm not like '%ai_job_idempotency_conflict%' then raise; end if;
  end;

  -- Single claim, lease validation, heartbeat, result storage and completion.
  v_claim := public.ai_worker_job_claim('ai-worker-1', 60000);
  if v_claim is null or (v_claim ->> 'id')::uuid <> v_id
     or (v_claim ->> 'attempt')::integer <> 1
     or v_claim ->> 'status' <> 'leased'
     or v_claim ->> 'lease_owner' <> 'ai-worker-1' then
    raise exception 'ai job claim invalid: %', v_claim;
  end if;

  if public.ai_worker_job_claim('ai-worker-2', 60000) is not null then
    raise exception 'leased job must not be double-claimed';
  end if;

  begin
    perform public.ai_worker_job_heartbeat(
      v_id, (v_claim ->> 'lease_id')::uuid, 'wrong-worker', 60000
    );
    raise exception 'wrong worker heartbeat must fail';
  exception
    when others then
      if sqlerrm not like '%ai_job_lease_invalid%' then raise; end if;
  end;

  v_result := public.ai_worker_job_heartbeat(
    v_id, (v_claim ->> 'lease_id')::uuid, 'ai-worker-1', 60000
  );
  if v_result ->> 'lease_id' <> v_claim ->> 'lease_id' then
    raise exception 'heartbeat did not preserve lease';
  end if;

  v_result := public.ai_worker_job_record_result(
    v_id, (v_claim ->> 'lease_id')::uuid, 'ai-worker-1',
    jsonb_build_object('fields_count', 2, 'needs_input', jsonb_build_array())
  );
  if (v_result -> 'output_refs' ->> 'fields_count')::integer <> 2 then
    raise exception 'output refs not stored';
  end if;

  v_result := public.ai_worker_job_complete(v_id, (v_claim ->> 'lease_id')::uuid, 'ai-worker-1');
  if v_result ->> 'status' <> 'succeeded' or v_result ->> 'lease_id' is not null then
    raise exception 'ai job completion failed: %', v_result;
  end if;

  -- Retry with backoff then failure; expired lease recovery consumes attempts.
  v_job := public.ai_worker_job_enqueue(
    'b1111111-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    'a1111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'e1111111-eeee-4eee-8eee-eeeeeeeeeeee',
    null, 'ai_extract', 'ai-job-key-0002', '{}'::jsonb, 2
  );
  v_id2 := (v_job ->> 'id')::uuid;
  v_claim := public.ai_worker_job_claim('ai-worker-1', 60000);
  if (v_claim ->> 'id')::uuid <> v_id2 then
    raise exception 'expected second job claim';
  end if;

  v_result := public.ai_worker_job_retry(
    v_id2, (v_claim ->> 'lease_id')::uuid, 'ai-worker-1', 'provider_timeout', 60000
  );
  if v_result ->> 'status' <> 'queued' or v_result ->> 'error_code' <> 'provider_timeout' then
    raise exception 'retry did not requeue job: %', v_result;
  end if;
  if public.ai_worker_job_claim('ai-worker-1', 60000) is not null then
    raise exception 'retry backoff was not respected';
  end if;

  update public.ai_worker_jobs set next_run_at = now() - interval '1 second' where id = v_id2;
  v_claim := public.ai_worker_job_claim('ai-worker-2', 60000);
  if v_claim is null or (v_claim ->> 'attempt')::integer <> 2 then
    raise exception 'retry attempt claim failed';
  end if;

  v_result := public.ai_worker_job_fail(
    v_id2, (v_claim ->> 'lease_id')::uuid, 'ai-worker-2', 'invalid_ai_output'
  );
  if v_result ->> 'status' <> 'failed' or v_result ->> 'error_code' <> 'invalid_ai_output' then
    raise exception 'ai job fail failed';
  end if;

  -- Expired lease is recoverable by another worker; authorization revoke cancels.
  v_job := public.ai_worker_job_enqueue(
    'b1111111-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    'a1111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'e1111111-eeee-4eee-8eee-eeeeeeeeeeee',
    null, 'ai_extract', 'ai-job-key-0003', '{}'::jsonb, 3
  );
  v_id3 := (v_job ->> 'id')::uuid;
  v_claim := public.ai_worker_job_claim('ai-worker-1', 1000);
  update public.ai_worker_jobs
  set lease_expires_at = now() - interval '1 second'
  where id = v_id3;
  v_claim2 := public.ai_worker_job_claim('ai-worker-2', 60000);
  if v_claim2 is null or (v_claim2 ->> 'id')::uuid <> v_id3
     or (v_claim2 ->> 'attempt')::integer <> 2 then
    raise exception 'expired lease was not recovered: %', v_claim2;
  end if;

  v_result := public.ai_worker_job_authorization_revoke(v_id3, 'revoked');
  if v_result ->> 'status' <> 'cancelled'
     or (v_result ->> 'authorization_version')::integer <> 2 then
    raise exception 'authorization revoke did not cancel job: %', v_result;
  end if;
end
$$;

rollback;
