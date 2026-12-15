-- Durable, retryable queue for customer document vault virus scans.
--
-- A version inserted in `pending` state gets exactly one job. Workers claim
-- jobs through a service-role-only RPC with a lease, run ClamAV out of band,
-- then report completed/retry/failed. Claiming increments the attempt so a
-- crashing worker cannot retry forever.

create table public.document_scan_jobs (
  id uuid primary key default gen_random_uuid(),
  document_version_id uuid not null unique
    references public.customer_document_versions (id) on delete cascade,
  customer_id uuid not null,
  state text not null default 'queued'
    check (state in ('queued', 'leased', 'completed', 'failed', 'cancelled')),
  attempt integer not null default 0 check (attempt >= 0),
  max_attempts integer not null default 5 check (max_attempts between 1 and 20),
  next_attempt_at timestamptz not null default now(),
  lease_owner text,
  lease_expires_at timestamptz,
  last_error_code text
    check (last_error_code is null or last_error_code ~ '^[a-z0-9._:-]{1,120}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint document_scan_jobs_lease_pair
    check ((lease_owner is null) = (lease_expires_at is null))
);

comment on table public.document_scan_jobs is
  'One durable scan job per document version. Leases prevent concurrent ClamAV execution and attempts bound crash loops.';

create index document_scan_jobs_ready_idx
  on public.document_scan_jobs (next_attempt_at)
  where state = 'queued' and lease_expires_at is null;

create index document_scan_jobs_customer_idx
  on public.document_scan_jobs (customer_id, created_at desc);

create or replace function public.document_scan_jobs_enqueue_version()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if new.scan_status = 'pending' then
    insert into public.document_scan_jobs (document_version_id, customer_id)
    values (new.id, new.customer_id)
    on conflict (document_version_id) do nothing;
  end if;

  return new;
end;
$$;

create trigger document_scan_jobs_enqueue_version
after insert on public.customer_document_versions
for each row execute function public.document_scan_jobs_enqueue_version();

-- Enqueue jobs for any versions that were uploaded before this migration.
insert into public.document_scan_jobs (document_version_id, customer_id)
select v.id, v.customer_id
from public.customer_document_versions v
where v.scan_status = 'pending'
on conflict (document_version_id) do nothing;

alter table public.document_scan_jobs enable row level security;

revoke all on table public.document_scan_jobs from public;
revoke all on function public.document_scan_jobs_enqueue_version() from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on table public.document_scan_jobs from authenticated;
    revoke all on function public.document_scan_jobs_enqueue_version() from authenticated;
  end if;

  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on table public.document_scan_jobs from anon;
    revoke all on function public.document_scan_jobs_enqueue_version() from anon;
  end if;
end
$$;

create or replace function public.document_scan_claim_job(
  p_worker_id text,
  p_lease_ms integer default 90000
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_job public.document_scan_jobs;
  v_version public.customer_document_versions;
begin
  if p_worker_id is null or length(btrim(p_worker_id)) = 0 then
    raise exception 'document_scan_worker_id_required';
  end if;

  if p_lease_ms is null or p_lease_ms < 1000 or p_lease_ms > 3600000 then
    raise exception 'document_scan_lease_invalid';
  end if;

  -- A worker that died on its final attempt leaves a stale lease; fail it
  -- instead of leaving the job leased forever.
  update public.document_scan_jobs j
  set state = 'failed',
      lease_owner = null,
      lease_expires_at = null,
      last_error_code = coalesce(j.last_error_code, 'lease_expired_max_attempts'),
      updated_at = now()
  where j.state = 'leased'
    and j.lease_expires_at <= now()
    and j.attempt >= j.max_attempts;

  update public.document_scan_jobs j
  set state = 'leased',
      attempt = j.attempt + 1,
      lease_owner = btrim(p_worker_id),
      lease_expires_at = now() + make_interval(secs => p_lease_ms::double precision / 1000.0),
      updated_at = now()
  where j.id = (
    select candidate.id
    from public.document_scan_jobs candidate
    join public.customer_document_versions v on v.id = candidate.document_version_id
    where (
        candidate.state = 'queued'
        or (candidate.state = 'leased' and candidate.lease_expires_at <= now())
      )
      and candidate.next_attempt_at <= now()
      and candidate.attempt < candidate.max_attempts
      and (candidate.lease_expires_at is null or candidate.lease_expires_at <= now())
      and v.scan_status in ('pending', 'error')
    order by candidate.next_attempt_at, candidate.created_at
    for update of candidate skip locked
    limit 1
  )
  returning j.* into v_job;

  if v_job.id is null then
    return null;
  end if;

  select * into v_version
  from public.customer_document_versions
  where id = v_job.document_version_id;

  return jsonb_build_object(
    'job_id', v_job.id,
    'document_version_id', v_job.document_version_id,
    'customer_id', v_version.customer_id,
    'attempt', v_job.attempt,
    'max_attempts', v_job.max_attempts,
    'lease_expires_at', v_job.lease_expires_at,
    'source_bucket', v_version.storage_bucket,
    'source_path', v_version.storage_path,
    'target_bucket', 'customer-document-vault',
    'target_path',
      v_version.customer_id || '/clean/' || v_version.id::text || '.' ||
      case v_version.mime_type
        when 'application/pdf' then 'pdf'
        when 'image/jpeg' then 'jpg'
        when 'image/png' then 'png'
      end
  );
end;
$$;

create or replace function public.document_scan_complete_job(
  p_job_id uuid,
  p_worker_id text,
  p_outcome text,
  p_retry_after_ms integer default 0,
  p_error_code text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_job public.document_scan_jobs;
  v_error_code text;
begin
  if p_worker_id is null or length(btrim(p_worker_id)) = 0 then
    raise exception 'document_scan_worker_id_required';
  end if;

  if p_outcome not in ('completed', 'retry', 'failed') then
    raise exception 'document_scan_outcome_invalid';
  end if;

  if p_retry_after_ms is null or p_retry_after_ms < 0 or p_retry_after_ms > 3600000 then
    raise exception 'document_scan_retry_after_invalid';
  end if;

  if p_error_code is not null then
    v_error_code := btrim(p_error_code);

    if v_error_code = '' then
      v_error_code := null;
    elsif v_error_code !~ '^[a-z0-9._:-]{1,120}$' then
      raise exception 'document_scan_error_code_invalid';
    end if;
  end if;

  select * into v_job
  from public.document_scan_jobs
  where id = p_job_id
  for update;

  if v_job.id is null then
    raise exception 'document_scan_job_not_found';
  end if;

  -- Repeated completion by the same worker is a no-op.
  if v_job.state = 'completed' and p_outcome = 'completed' then
    return jsonb_build_object(
      'job_id', v_job.id,
      'state', v_job.state,
      'attempt', v_job.attempt,
      'next_attempt_at', v_job.next_attempt_at
    );
  end if;

  if v_job.state <> 'leased' then
    raise exception 'document_scan_job_not_leased';
  end if;

  if v_job.lease_owner is distinct from btrim(p_worker_id) then
    raise exception 'document_scan_job_lease_mismatch';
  end if;

  if p_outcome = 'completed' then
    update public.document_scan_jobs
    set state = 'completed',
        lease_owner = null,
        lease_expires_at = null,
        last_error_code = null,
        updated_at = now()
    where id = v_job.id
    returning * into v_job;
  elsif p_outcome = 'failed' or v_job.attempt >= v_job.max_attempts then
    update public.document_scan_jobs
    set state = 'failed',
        lease_owner = null,
        lease_expires_at = null,
        last_error_code = coalesce(v_error_code, 'scan_attempts_exhausted'),
        updated_at = now()
    where id = v_job.id
    returning * into v_job;
  else
    update public.document_scan_jobs
    set state = 'queued',
        lease_owner = null,
        lease_expires_at = null,
        next_attempt_at = now()
          + make_interval(secs => p_retry_after_ms::double precision / 1000.0),
        last_error_code = v_error_code,
        updated_at = now()
    where id = v_job.id
    returning * into v_job;
  end if;

  return jsonb_build_object(
    'job_id', v_job.id,
    'state', v_job.state,
    'attempt', v_job.attempt,
    'next_attempt_at', v_job.next_attempt_at
  );
end;
$$;

comment on function public.document_scan_claim_job(text, integer) is
  'Service-role only. Leases the next pending/error vault scan job and returns quarantine and clean object coordinates derived from the immutable version row.';

comment on function public.document_scan_complete_job(uuid, text, text, integer, text) is
  'Service-role only. Completes, requeues, or fails a leased scan job; retry becomes failed at max_attempts.';

revoke all on function public.document_scan_claim_job(text, integer) from public;
revoke all on function public.document_scan_complete_job(uuid, text, text, integer, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on function public.document_scan_claim_job(text, integer) from authenticated;
    revoke all on function public.document_scan_complete_job(uuid, text, text, integer, text)
      from authenticated;
  end if;

  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function public.document_scan_claim_job(text, integer) from anon;
    revoke all on function public.document_scan_complete_job(uuid, text, text, integer, text)
      from anon;
  end if;
end
$$;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.document_scan_claim_job(text, integer) to service_role;
    grant execute on function public.document_scan_complete_job(uuid, text, text, integer, text)
      to service_role;
  end if;
end
$$;
