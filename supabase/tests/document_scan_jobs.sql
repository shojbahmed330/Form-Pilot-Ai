-- Local rollback-only test for the durable document scan job queue.

begin;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin bypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
end
$$;

grant usage on schema public to service_role;
grant usage on schema public to authenticated;

insert into public.customer_identities (id, status)
values ('dddd1111-1111-4111-8111-111111111111', 'active');

insert into public.customer_documents (id, customer_id, category, status)
values
  (
    'dddd2222-2222-4222-8222-222222222222',
    'dddd1111-1111-4111-8111-111111111111',
    'passport',
    'active'
  ),
  (
    'dddd3333-3333-4333-8333-333333333333',
    'dddd1111-1111-4111-8111-111111111111',
    'proof_of_address',
    'active'
  );

-- Pending version: the insert trigger must enqueue exactly one scan job.
insert into public.customer_document_versions (
  id, document_id, customer_id, version, sha256, mime_type, size_bytes,
  storage_bucket, storage_path
)
values (
  'dddd4444-4444-4444-8444-444444444444',
  'dddd2222-2222-4222-8222-222222222222',
  'dddd1111-1111-4111-8111-111111111111',
  1,
  repeat('d', 64),
  'application/pdf',
  1024,
  'customer-document-quarantine',
  'dddd1111-1111-4111-8111-111111111111/passport.pdf'
);

-- Already-clean version: no scan job is needed.
insert into public.customer_document_versions (
  id, document_id, customer_id, version, sha256, mime_type, size_bytes,
  storage_bucket, storage_path, clean_storage_bucket, clean_storage_path,
  scan_status, scan_engine, scan_checked_at
)
values (
  'dddd5555-5555-4555-8555-555555555555',
  'dddd3333-3333-4333-8333-333333333333',
  'dddd1111-1111-4111-8111-111111111111',
  1,
  repeat('e', 64),
  'image/png',
  2048,
  'customer-document-quarantine',
  'dddd1111-1111-4111-8111-111111111111/utility.png',
  'customer-document-vault',
  'dddd1111-1111-4111-8111-111111111111/clean/utility.png',
  'clean',
  'clamav',
  '2026-12-15T09:00:00.000Z'
);

do $$
declare
  v_job public.document_scan_jobs;
begin
  select * into v_job
  from public.document_scan_jobs
  where document_version_id = 'dddd4444-4444-4444-8444-444444444444';

  if v_job.id is null then
    raise exception 'pending version did not enqueue a scan job';
  end if;

  if v_job.state <> 'queued' or v_job.attempt <> 0
     or v_job.lease_owner is not null or v_job.lease_expires_at is not null then
    raise exception 'new scan job is not in a clean queued state';
  end if;

  if exists (
    select 1 from public.document_scan_jobs
    where document_version_id = 'dddd5555-5555-4555-8555-555555555555'
  ) then
    raise exception 'clean version must not enqueue a scan job';
  end if;
end
$$;

-- RLS is deny-by-default: authenticated has no table privilege.
do $$
begin
  if has_table_privilege('authenticated', 'public.document_scan_jobs', 'SELECT') then
    raise exception 'authenticated must not read scan jobs';
  end if;

  if not has_function_privilege(
    'service_role',
    'public.document_scan_claim_job(text, integer)',
    'EXECUTE'
  ) then
    raise exception 'service_role must execute the claim RPC';
  end if;

  if has_function_privilege(
    'authenticated',
    'public.document_scan_claim_job(text, integer)',
    'EXECUTE'
  ) then
    raise exception 'authenticated must not execute the claim RPC';
  end if;
end
$$;

create table public.document_scan_jobs_test_claims (
  id integer generated always as identity primary key,
  payload jsonb
);

insert into public.document_scan_jobs_test_claims (payload)
values (public.document_scan_claim_job('worker-a', 60000));

do $$
declare
  v_claim jsonb;
  v_job public.document_scan_jobs;
begin
  select payload into v_claim
  from public.document_scan_jobs_test_claims
  where id = 1;

  if v_claim is null then
    raise exception 'first claim must return a job';
  end if;

  if v_claim ->> 'document_version_id' <> 'dddd4444-4444-4444-8444-444444444444'
     or v_claim ->> 'customer_id' <> 'dddd1111-1111-4111-8111-111111111111'
     or v_claim ->> 'source_bucket' <> 'customer-document-quarantine'
     or v_claim ->> 'source_path' <> 'dddd1111-1111-4111-8111-111111111111/passport.pdf'
     or v_claim ->> 'target_bucket' <> 'customer-document-vault'
     or v_claim ->> 'target_path' <>
       'dddd1111-1111-4111-8111-111111111111/clean/dddd4444-4444-4444-8444-444444444444.pdf' then
    raise exception 'claim payload is incomplete or exposes wrong paths';
  end if;

  select * into v_job
  from public.document_scan_jobs
  where id = (v_claim ->> 'job_id')::uuid;

  if v_job.state <> 'leased' or v_job.attempt <> 1
     or v_job.lease_owner <> 'worker-a' or v_job.lease_expires_at <= now() then
    raise exception 'claim did not lease the job';
  end if;

  if public.document_scan_claim_job('worker-b', 60000) is not null then
    raise exception 'a leased job must not be claimed twice';
  end if;
end
$$;

-- Completing the same job twice is idempotent.
select public.document_scan_complete_job(
  (select (payload ->> 'job_id')::uuid from public.document_scan_jobs_test_claims where id = 1),
  'worker-a',
  'completed'
);

select public.document_scan_complete_job(
  (select (payload ->> 'job_id')::uuid from public.document_scan_jobs_test_claims where id = 1),
  'worker-a',
  'completed'
);

do $$
declare
  v_job public.document_scan_jobs;
begin
  select * into v_job
  from public.document_scan_jobs
  where document_version_id = 'dddd4444-4444-4444-8444-444444444444';

  if v_job.state <> 'completed' or v_job.lease_owner is not null
     or v_job.lease_expires_at is not null then
    raise exception 'completed job kept its lease or wrong state';
  end if;

  if public.document_scan_claim_job('worker-b', 60000) is not null then
    raise exception 'completed jobs must not be claimable';
  end if;
end
$$;

-- A mismatched worker cannot complete another worker's lease.
insert into public.customer_document_versions (
  id, document_id, customer_id, version, sha256, mime_type, size_bytes,
  storage_bucket, storage_path
)
values (
  'dddd6666-6666-4666-8666-666666666666',
  'dddd3333-3333-4333-8333-333333333333',
  'dddd1111-1111-4111-8111-111111111111',
  2,
  repeat('f', 64),
  'application/pdf',
  4096,
  'customer-document-quarantine',
  'dddd1111-1111-4111-8111-111111111111/utility-2.pdf'
);

insert into public.document_scan_jobs_test_claims (payload)
values (public.document_scan_claim_job('worker-a', 60000));

do $$
declare
  v_job_id uuid;
begin
  select (payload ->> 'job_id')::uuid into v_job_id
  from public.document_scan_jobs_test_claims
  where payload ->> 'document_version_id' = 'dddd6666-6666-4666-8666-666666666666';

  if v_job_id is null then
    raise exception 'second pending version was not claimed';
  end if;

  begin
    perform public.document_scan_complete_job(v_job_id, 'worker-b', 'completed');
    raise exception 'foreign worker completion must fail';
  exception
    when others then
      if sqlerrm not like '%document_scan_job_lease_mismatch%' then
        raise;
      end if;
  end;
end
$$;

-- Retry requeues, then the next claim increments the attempt.
select public.document_scan_complete_job(
  (select (payload ->> 'job_id')::uuid from public.document_scan_jobs_test_claims
   where payload ->> 'document_version_id' = 'dddd6666-6666-4666-8666-666666666666'),
  'worker-a',
  'retry',
  0,
  'clamav_timeout'
);

do $$
declare
  v_job public.document_scan_jobs;
begin
  select * into v_job
  from public.document_scan_jobs
  where document_version_id = 'dddd6666-6666-4666-8666-666666666666';

  if v_job.state <> 'queued' or v_job.attempt <> 1
     or v_job.last_error_code <> 'clamav_timeout'
     or v_job.lease_owner is not null then
    raise exception 'retry did not requeue the job cleanly';
  end if;
end
$$;

insert into public.document_scan_jobs_test_claims (payload)
values (public.document_scan_claim_job('worker-a', 60000));

do $$
declare
  v_job public.document_scan_jobs;
begin
  select * into v_job
  from public.document_scan_jobs
  where document_version_id = 'dddd6666-6666-4666-8666-666666666666';

  if v_job.state <> 'leased' or v_job.attempt <> 2 then
    raise exception 'requeued job was not reclaimed with an incremented attempt';
  end if;
end
$$;

-- An expired lease can be stolen, but an exhausted job becomes failed.
update public.document_scan_jobs
set lease_expires_at = now() - interval '1 minute'
where document_version_id = 'dddd6666-6666-4666-8666-666666666666';

insert into public.document_scan_jobs_test_claims (payload)
values (public.document_scan_claim_job('worker-b', 60000));

do $$
declare
  v_job public.document_scan_jobs;
begin
  select * into v_job
  from public.document_scan_jobs
  where document_version_id = 'dddd6666-6666-4666-8666-666666666666';

  if v_job.lease_owner <> 'worker-b' or v_job.attempt <> 3 then
    raise exception 'expired lease was not stolen by the next worker';
  end if;
end
$$;

-- Drive the job to max_attempts and confirm retry is terminal at the limit.
do $$
declare
  v_job_id uuid;
  v_result jsonb;
begin
  select id into v_job_id
  from public.document_scan_jobs
  where document_version_id = 'dddd6666-6666-4666-8666-666666666666';

  loop
    v_result := public.document_scan_complete_job(v_job_id, 'worker-b', 'retry', 0, 'scan_failed');

    exit when v_result ->> 'state' = 'failed';

    update public.document_scan_jobs
    set next_attempt_at = now()
    where id = v_job_id;

    perform public.document_scan_claim_job('worker-b', 60000);
  end loop;

  if v_result ->> 'state' <> 'failed' then
    raise exception 'exhausted retries must fail the job';
  end if;
end
$$;

do $$
declare
  v_job public.document_scan_jobs;
begin
  select * into v_job
  from public.document_scan_jobs
  where document_version_id = 'dddd6666-6666-4666-8666-666666666666';

  if v_job.state <> 'failed' or v_job.lease_owner is not null then
    raise exception 'failed job kept a lease or wrong state';
  end if;

  if public.document_scan_claim_job('worker-c', 60000) is not null then
    raise exception 'failed jobs must not be claimable';
  end if;
end
$$;

-- Invalid inputs fail closed.
do $$
declare
  v_job_id uuid;
begin
  select id into v_job_id
  from public.document_scan_jobs
  limit 1;

  begin
    perform public.document_scan_claim_job('   ', 60000);
    raise exception 'blank worker id must fail';
  exception
    when others then
      if sqlerrm not like '%document_scan_worker_id_required%' then raise; end if;
  end;

  begin
    perform public.document_scan_claim_job('worker-a', 10);
    raise exception 'too-short lease must fail';
  exception
    when others then
      if sqlerrm not like '%document_scan_lease_invalid%' then raise; end if;
  end;

  begin
    perform public.document_scan_complete_job(v_job_id, 'worker-a', 'unknown');
    raise exception 'unknown outcome must fail';
  exception
    when others then
      if sqlerrm not like '%document_scan_outcome_invalid%' then raise; end if;
  end;
end
$$;

rollback;
