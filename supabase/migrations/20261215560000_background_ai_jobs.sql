-- Decision #8: PostgreSQL-authoritative background AI job queue.
-- Long-running OCR/extraction/mapping runs in a dedicated background worker that
-- claims jobs through the API-mediated worker boundary. Postgres remains the
-- single source of truth for job state, leases, retries and idempotency.

alter table public.automation_jobs
  drop constraint if exists automation_jobs_status_check;
alter table public.automation_jobs
  add constraint automation_jobs_status_check check (
    status in (
      'instruction_received', 'planning', 'awaiting_clarification', 'site_discovery',
      'requirements_discovered', 'gap_analysis', 'awaiting_documents', 'documents_uploading',
      'documents_validating', 'documents_scan_pending', 'documents_ready', 'filling',
      'ai_processing', 'awaiting_human_handoff', 'ready_for_submission', 'awaiting_approval',
      'submitting', 'submitted', 'needs_review', 'failed', 'paused', 'cancelled'
    )
  );

alter table public.automation_jobs
  drop constraint if exists automation_jobs_resume_status_check;
alter table public.automation_jobs
  add constraint automation_jobs_resume_status_check check (
    resume_status is null
    or resume_status in (
      'instruction_received', 'planning', 'awaiting_clarification', 'site_discovery',
      'requirements_discovered', 'gap_analysis', 'awaiting_documents', 'documents_uploading',
      'documents_validating', 'documents_scan_pending', 'documents_ready', 'filling',
      'ai_processing', 'awaiting_human_handoff', 'ready_for_submission', 'awaiting_approval'
    )
  );

create or replace function public.automation_job_transition_allowed(
  p_from text,
  p_to text
)
returns boolean
language sql
immutable
set search_path = pg_catalog, public
as $$
  select case
    when p_from = 'instruction_received' then p_to in ('planning', 'awaiting_clarification', 'paused', 'failed', 'cancelled')
    when p_from = 'planning' then p_to in ('site_discovery', 'awaiting_clarification', 'paused', 'failed', 'cancelled')
    when p_from = 'awaiting_clarification' then p_to in ('planning', 'paused', 'failed', 'cancelled')
    when p_from = 'site_discovery' then p_to in ('requirements_discovered', 'awaiting_human_handoff', 'paused', 'failed', 'cancelled')
    when p_from = 'requirements_discovered' then p_to in ('gap_analysis', 'paused', 'failed', 'cancelled')
    when p_from = 'gap_analysis' then p_to in ('awaiting_documents', 'documents_ready', 'filling', 'awaiting_clarification', 'paused', 'failed', 'cancelled')
    when p_from = 'awaiting_documents' then p_to in ('documents_uploading', 'documents_ready', 'paused', 'failed', 'cancelled')
    when p_from = 'documents_uploading' then p_to in ('documents_validating', 'paused', 'failed', 'cancelled')
    when p_from = 'documents_validating' then p_to in ('documents_scan_pending', 'documents_ready', 'paused', 'failed', 'cancelled')
    when p_from = 'documents_scan_pending' then p_to in ('documents_ready', 'paused', 'failed', 'cancelled')
    when p_from = 'documents_ready' then p_to in ('gap_analysis', 'filling', 'paused', 'failed', 'cancelled')
    when p_from = 'filling' then p_to in ('ai_processing', 'ready_for_submission', 'awaiting_clarification', 'awaiting_human_handoff', 'paused', 'failed', 'cancelled')
    when p_from = 'ai_processing' then p_to in ('ready_for_submission', 'awaiting_clarification', 'filling', 'paused', 'failed', 'cancelled')
    when p_from = 'awaiting_human_handoff' then p_to in ('filling', 'ready_for_submission', 'paused', 'failed', 'cancelled')
    when p_from = 'ready_for_submission' then p_to in ('awaiting_approval', 'submitting', 'needs_review', 'paused', 'failed', 'cancelled')
    when p_from = 'awaiting_approval' then p_to in ('submitting', 'ready_for_submission', 'failed', 'cancelled')
    when p_from = 'submitting' then p_to in ('submitted', 'needs_review', 'failed')
    when p_from = 'submitted' then false
    when p_from = 'needs_review' then p_to in ('planning', 'submitting', 'cancelled', 'failed')
    when p_from = 'failed' then p_to in ('planning', 'cancelled')
    when p_from = 'paused' then p_to in (
      'instruction_received', 'planning', 'awaiting_clarification', 'site_discovery',
      'requirements_discovered', 'gap_analysis', 'awaiting_documents', 'documents_uploading',
      'documents_validating', 'documents_scan_pending', 'documents_ready', 'filling',
      'ai_processing', 'awaiting_human_handoff', 'ready_for_submission', 'awaiting_approval'
    )
    when p_from = 'cancelled' then false
    else false
  end;
$$;

create or replace function public.automation_job_transition(
  p_job_id uuid,
  p_expected_status text,
  p_next_status text,
  p_stage text default null,
  p_patch jsonb default '{}'::jsonb,
  p_metadata jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_job public.automation_jobs;
  v_patch jsonb := coalesce(p_patch, '{}'::jsonb);
  v_metadata jsonb := coalesce(p_metadata, '{}'::jsonb);
  v_cost_delta integer := 0;
  v_input_refs jsonb;
  v_output_refs jsonb;
  v_allowed_statuses text[] := array[
    'instruction_received', 'planning', 'awaiting_clarification', 'site_discovery',
    'requirements_discovered', 'gap_analysis', 'awaiting_documents', 'documents_uploading',
    'documents_validating', 'documents_scan_pending', 'documents_ready', 'filling',
    'ai_processing', 'awaiting_human_handoff', 'ready_for_submission', 'awaiting_approval',
    'submitting', 'submitted', 'needs_review', 'failed', 'paused', 'cancelled'
  ];
begin
  if p_job_id is null
     or p_expected_status is null
     or p_next_status is null
     or not (p_expected_status = any(v_allowed_statuses))
     or not (p_next_status = any(v_allowed_statuses)) then
    raise exception 'automation_job_transition_invalid';
  end if;

  if jsonb_typeof(v_patch) <> 'object'
     or (
       v_patch
         - 'plan_json'
         - 'integration_id'
         - 'integration_revision_id'
         - 'requirement_set_id'
         - 'gap_report_id'
         - 'document_request_id'
         - 'snapshot_id'
         - 'snapshot_hash'
         - 'receipt_reference'
         - 'error_code'
         - 'pause_reason'
         - 'next_run_at'
         - 'cost_delta_cents'
         - 'resume_status'
         - 'attempt'
     ) <> '{}'::jsonb then
    raise exception 'automation_job_patch_invalid';
  end if;

  if jsonb_typeof(v_metadata) <> 'object' then
    raise exception 'automation_job_patch_invalid';
  end if;

  select * into v_job
  from public.automation_jobs
  where id = p_job_id
  for update;

  if v_job.id is null then
    raise exception 'automation_job_not_found';
  end if;

  if v_job.status <> p_expected_status then
    raise exception 'automation_job_status_conflict';
  end if;

  if not public.automation_job_transition_allowed(p_expected_status, p_next_status) then
    raise exception 'automation_job_invalid_transition';
  end if;

  if v_patch ? 'cost_delta_cents' then
    v_cost_delta := coalesce((v_patch ->> 'cost_delta_cents')::integer, 0);

    if v_cost_delta < 0 or v_job.cost_spent_cents + v_cost_delta > v_job.cost_budget_cents then
      raise exception 'automation_job_budget_exceeded';
    end if;
  end if;

  if v_patch ? 'plan_json' and v_patch -> 'plan_json' <> 'null'::jsonb then
    if jsonb_typeof(v_patch -> 'plan_json') <> 'object' then
      raise exception 'automation_job_patch_invalid';
    end if;
  end if;

  update public.automation_jobs
  set status = p_next_status,
      plan_json = case when v_patch ? 'plan_json' then v_patch -> 'plan_json' else plan_json end,
      integration_id = case when v_patch ? 'integration_id' then nullif(v_patch ->> 'integration_id', '')::uuid else integration_id end,
      integration_revision_id = case when v_patch ? 'integration_revision_id' then nullif(v_patch ->> 'integration_revision_id', '')::uuid else integration_revision_id end,
      requirement_set_id = case when v_patch ? 'requirement_set_id' then nullif(v_patch ->> 'requirement_set_id', '')::uuid else requirement_set_id end,
      gap_report_id = case when v_patch ? 'gap_report_id' then nullif(v_patch ->> 'gap_report_id', '')::uuid else gap_report_id end,
      document_request_id = case when v_patch ? 'document_request_id' then nullif(v_patch ->> 'document_request_id', '')::uuid else document_request_id end,
      snapshot_id = case when v_patch ? 'snapshot_id' then nullif(v_patch ->> 'snapshot_id', '')::uuid else snapshot_id end,
      snapshot_hash = case when v_patch ? 'snapshot_hash' then nullif(v_patch ->> 'snapshot_hash', '') else snapshot_hash end,
      receipt_reference = case when v_patch ? 'receipt_reference' then nullif(v_patch ->> 'receipt_reference', '') else receipt_reference end,
      error_code = case when v_patch ? 'error_code' then nullif(v_patch ->> 'error_code', '') else error_code end,
      pause_reason = case when v_patch ? 'pause_reason' then nullif(v_patch ->> 'pause_reason', '') else pause_reason end,
      next_run_at = case when v_patch ? 'next_run_at' then (v_patch ->> 'next_run_at')::timestamptz else next_run_at end,
      cost_spent_cents = v_job.cost_spent_cents + v_cost_delta,
      resume_status = case when v_patch ? 'resume_status' then nullif(v_patch ->> 'resume_status', '') else resume_status end,
      attempt = case when v_patch ? 'attempt' then (v_patch ->> 'attempt')::integer else attempt end
  where id = p_job_id
  returning * into v_job;

  if p_stage is not null then
    if v_metadata ? 'input_refs' and jsonb_typeof(v_metadata -> 'input_refs') <> 'object' then
      raise exception 'automation_job_patch_invalid';
    end if;

    if v_metadata ? 'output_refs' and jsonb_typeof(v_metadata -> 'output_refs') <> 'object' then
      raise exception 'automation_job_patch_invalid';
    end if;

    v_input_refs := case when jsonb_typeof(v_metadata -> 'input_refs') = 'object' then v_metadata -> 'input_refs' else '{}'::jsonb end;
    v_output_refs := case when jsonb_typeof(v_metadata -> 'output_refs') = 'object' then v_metadata -> 'output_refs' else '{}'::jsonb end;

    insert into public.automation_job_stages (
      job_id, tenant_id, stage, status, attempt, input_refs, output_refs, error_code,
      started_at, finished_at
    )
    values (
      v_job.id, v_job.tenant_id, p_stage,
      coalesce(nullif(v_metadata ->> 'stage_status', ''), 'succeeded'),
      greatest(1, v_job.attempt), v_input_refs, v_output_refs,
      nullif(v_metadata ->> 'error_code', ''),
      coalesce((v_metadata ->> 'started_at')::timestamptz, now()),
      coalesce((v_metadata ->> 'finished_at')::timestamptz, now())
    );
  end if;

  return to_jsonb(v_job);
end;
$$;

-- Durable background AI job queue.
create table public.ai_worker_jobs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null
    references public.organizations (id) on delete restrict,
  customer_id uuid not null
    references public.customer_identities (id) on delete restrict,
  application_id uuid not null,
  automation_job_id uuid
    references public.automation_jobs (id) on delete set null,
  job_type text not null
    check (job_type in ('ai_extract', 'ai_map')),
  status text not null default 'queued'
    check (status in ('queued', 'leased', 'succeeded', 'failed', 'cancelled')),
  idempotency_key text not null
    check (idempotency_key ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,119}$'),
  input_refs jsonb not null default '{}'::jsonb
    check (jsonb_typeof(input_refs) = 'object' and pg_column_size(input_refs) <= 262144),
  output_refs jsonb not null default '{}'::jsonb
    check (jsonb_typeof(output_refs) = 'object' and pg_column_size(output_refs) <= 262144),
  attempt integer not null default 0 check (attempt between 0 and 20),
  max_attempts integer not null default 3 check (max_attempts between 1 and 20),
  authorization_version integer not null default 1 check (authorization_version >= 1),
  next_run_at timestamptz not null default now(),
  lease_id uuid,
  lease_owner text
    check (lease_owner is null or length(btrim(lease_owner)) between 1 and 120),
  lease_expires_at timestamptz,
  error_code text
    check (error_code is null or error_code ~ '^[a-z][a-z0-9_]{0,63}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  constraint ai_worker_jobs_application_fk
    foreign key (customer_id, application_id)
    references public.applications (customer_id, id)
    on delete restrict,
  constraint ai_worker_jobs_tenant_idempotency_key
    unique (tenant_id, idempotency_key),
  constraint ai_worker_jobs_lease_shape
    check (
      (lease_id is null and lease_owner is null and lease_expires_at is null)
      or (lease_id is not null and lease_owner is not null and lease_expires_at is not null)
    )
);

comment on table public.ai_worker_jobs is
  'PostgreSQL-authoritative background AI job queue with leases, bounded attempts, idempotency and recovery. Writes occur only through service-role RPCs.';

create index ai_worker_jobs_claim_idx
  on public.ai_worker_jobs (next_run_at, created_at)
  where status in ('queued', 'leased');
create index ai_worker_jobs_tenant_idx
  on public.ai_worker_jobs (tenant_id, created_at desc);
create index ai_worker_jobs_automation_job_idx
  on public.ai_worker_jobs (automation_job_id)
  where automation_job_id is not null;

create trigger ai_worker_jobs_set_updated_at
before update on public.ai_worker_jobs
for each row execute function public.set_updated_at();

alter table public.ai_worker_jobs enable row level security;
revoke all on table public.ai_worker_jobs from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on table public.ai_worker_jobs from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on table public.ai_worker_jobs from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all privileges on table public.ai_worker_jobs to service_role;
  end if;
end
$$;

create or replace function public.ai_worker_job_enqueue(
  p_tenant_id uuid,
  p_customer_id uuid,
  p_application_id uuid,
  p_automation_job_id uuid,
  p_job_type text,
  p_idempotency_key text,
  p_input_refs jsonb,
  p_max_attempts integer default 3
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_key text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
  v_input jsonb := coalesce(p_input_refs, '{}'::jsonb);
  v_existing public.ai_worker_jobs;
  v_row public.ai_worker_jobs;
begin
  if p_tenant_id is null or p_customer_id is null or p_application_id is null then
    raise exception 'ai_job_arguments_invalid';
  end if;
  if p_job_type is null or p_job_type not in ('ai_extract', 'ai_map') then
    raise exception 'ai_job_type_invalid';
  end if;
  if v_key is null or v_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,119}$' then
    raise exception 'ai_job_idempotency_key_invalid';
  end if;
  if jsonb_typeof(v_input) <> 'object' or pg_column_size(v_input) > 262144 then
    raise exception 'ai_job_input_invalid';
  end if;
  if p_max_attempts is null or p_max_attempts < 1 or p_max_attempts > 20 then
    raise exception 'ai_job_max_attempts_invalid';
  end if;

  if not exists (
    select 1 from public.applications a
    where a.id = p_application_id
      and a.customer_id = p_customer_id
      and a.tenant_id = p_tenant_id
  ) then
    raise exception 'ai_job_application_not_found';
  end if;

  if p_automation_job_id is not null and not exists (
    select 1 from public.automation_jobs j
    where j.id = p_automation_job_id
      and j.tenant_id = p_tenant_id
      and j.customer_id = p_customer_id
      and j.application_id = p_application_id
  ) then
    raise exception 'ai_job_automation_job_not_found';
  end if;

  select * into v_existing
  from public.ai_worker_jobs
  where tenant_id = p_tenant_id
    and idempotency_key = v_key
  for update;

  if v_existing.id is not null then
    if v_existing.job_type = p_job_type
       and v_existing.application_id = p_application_id
       and v_existing.customer_id = p_customer_id then
      return to_jsonb(v_existing) || jsonb_build_object('created', false);
    end if;
    raise exception 'ai_job_idempotency_conflict';
  end if;

  insert into public.ai_worker_jobs (
    tenant_id, customer_id, application_id, automation_job_id, job_type,
    idempotency_key, input_refs, max_attempts
  )
  values (
    p_tenant_id, p_customer_id, p_application_id, p_automation_job_id, p_job_type,
    v_key, v_input, p_max_attempts
  )
  returning * into v_row;

  if p_automation_job_id is not null then
    insert into public.automation_job_events (
      job_id, tenant_id, stage, event, actor_type, metadata
    )
    values (
      p_automation_job_id, p_tenant_id, 'filling', 'ai_job_enqueued', 'system',
      jsonb_build_object('ai_job_id', v_row.id, 'job_type', p_job_type)
    );
  end if;

  return to_jsonb(v_row) || jsonb_build_object('created', true);
end;
$$;

create or replace function public.ai_worker_job_claim(
  p_worker_id text,
  p_lease_ms integer default 120000,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_worker text := nullif(btrim(coalesce(p_worker_id, '')), '');
  v_now timestamptz := coalesce(p_now, now());
  v_row public.ai_worker_jobs;
begin
  if v_worker is null or length(v_worker) > 120 then
    raise exception 'ai_job_worker_invalid';
  end if;
  if p_lease_ms is null or p_lease_ms < 1000 or p_lease_ms > 3600000 then
    raise exception 'ai_job_lease_duration_invalid';
  end if;

  -- Fail jobs whose expired lease already consumed all attempts.
  update public.ai_worker_jobs
  set status = 'failed',
      error_code = coalesce(error_code, 'lease_expired'),
      lease_id = null,
      lease_owner = null,
      lease_expires_at = null,
      finished_at = v_now
  where status = 'leased'
    and lease_expires_at <= v_now
    and attempt >= max_attempts;

  select * into v_row
  from public.ai_worker_jobs
  where (status = 'queued' and next_run_at <= v_now)
     or (status = 'leased' and lease_expires_at <= v_now and attempt < max_attempts)
  order by next_run_at asc, created_at asc
  for update skip locked
  limit 1;

  if v_row.id is null then
    return null;
  end if;

  update public.ai_worker_jobs
  set status = 'leased',
      attempt = v_row.attempt + 1,
      lease_id = gen_random_uuid(),
      lease_owner = v_worker,
      lease_expires_at = v_now + make_interval(secs => p_lease_ms / 1000.0),
      started_at = coalesce(v_row.started_at, v_now),
      error_code = null
  where id = v_row.id
  returning * into v_row;

  if v_row.automation_job_id is not null then
    insert into public.automation_job_events (
      job_id, tenant_id, stage, event, actor_type, metadata
    )
    values (
      v_row.automation_job_id, v_row.tenant_id, 'filling', 'ai_job_claimed', 'worker',
      jsonb_build_object('ai_job_id', v_row.id, 'attempt', v_row.attempt)
    );
  end if;

  return to_jsonb(v_row);
end;
$$;

create or replace function public.ai_worker_job_heartbeat(
  p_job_id uuid,
  p_lease_id uuid,
  p_worker_id text,
  p_lease_ms integer default 120000,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_row public.ai_worker_jobs;
begin
  if p_lease_ms is null or p_lease_ms < 1000 or p_lease_ms > 3600000 then
    raise exception 'ai_job_lease_duration_invalid';
  end if;

  update public.ai_worker_jobs
  set lease_expires_at = v_now + make_interval(secs => p_lease_ms / 1000.0)
  where id = p_job_id
    and lease_id = p_lease_id
    and lease_owner = nullif(btrim(coalesce(p_worker_id, '')), '')
    and status = 'leased'
    and lease_expires_at > v_now
  returning * into v_row;

  if v_row.id is null then
    raise exception 'ai_job_lease_invalid';
  end if;
  return to_jsonb(v_row);
end;
$$;

create or replace function public.ai_worker_job_record_result(
  p_job_id uuid,
  p_lease_id uuid,
  p_worker_id text,
  p_output_refs jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_output jsonb := coalesce(p_output_refs, '{}'::jsonb);
  v_row public.ai_worker_jobs;
begin
  if jsonb_typeof(v_output) <> 'object' or pg_column_size(v_output) > 262144 then
    raise exception 'ai_job_output_invalid';
  end if;

  update public.ai_worker_jobs
  set output_refs = v_output
  where id = p_job_id
    and lease_id = p_lease_id
    and lease_owner = nullif(btrim(coalesce(p_worker_id, '')), '')
    and status = 'leased'
    and lease_expires_at > now()
  returning * into v_row;

  if v_row.id is null then
    raise exception 'ai_job_lease_invalid';
  end if;
  return to_jsonb(v_row);
end;
$$;

create or replace function public.ai_worker_job_complete(
  p_job_id uuid,
  p_lease_id uuid,
  p_worker_id text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_row public.ai_worker_jobs;
  v_now timestamptz := now();
begin
  update public.ai_worker_jobs
  set status = 'succeeded',
      lease_id = null,
      lease_owner = null,
      lease_expires_at = null,
      finished_at = v_now
  where id = p_job_id
    and lease_id = p_lease_id
    and lease_owner = nullif(btrim(coalesce(p_worker_id, '')), '')
    and status = 'leased'
    and lease_expires_at > v_now
  returning * into v_row;

  if v_row.id is null then
    raise exception 'ai_job_lease_invalid';
  end if;

  if v_row.automation_job_id is not null then
    insert into public.automation_job_events (
      job_id, tenant_id, stage, event, actor_type, metadata
    )
    values (
      v_row.automation_job_id, v_row.tenant_id, 'filling', 'ai_job_succeeded', 'worker',
      jsonb_build_object('ai_job_id', v_row.id, 'attempt', v_row.attempt)
    );
  end if;
  return to_jsonb(v_row);
end;
$$;

create or replace function public.ai_worker_job_retry(
  p_job_id uuid,
  p_lease_id uuid,
  p_worker_id text,
  p_error_code text,
  p_delay_ms integer default 1000
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_row public.ai_worker_jobs;
  v_now timestamptz := now();
  v_code text := case
    when coalesce(p_error_code, '') ~ '^[a-z][a-z0-9_]{0,63}$' then p_error_code
    else 'ai_job_failed'
  end;
  v_delay integer := least(greatest(coalesce(p_delay_ms, 1000), 0), 3600000);
begin
  select * into v_row
  from public.ai_worker_jobs
  where id = p_job_id
    and lease_id = p_lease_id
    and lease_owner = nullif(btrim(coalesce(p_worker_id, '')), '')
    and status = 'leased'
    and lease_expires_at > v_now
  for update;

  if v_row.id is null then
    raise exception 'ai_job_lease_invalid';
  end if;

  if v_row.attempt >= v_row.max_attempts then
    update public.ai_worker_jobs
    set status = 'failed',
        error_code = v_code,
        lease_id = null,
        lease_owner = null,
        lease_expires_at = null,
        finished_at = v_now
    where id = v_row.id
    returning * into v_row;

    if v_row.automation_job_id is not null then
      insert into public.automation_job_events (
        job_id, tenant_id, stage, event, actor_type, metadata
      )
      values (
        v_row.automation_job_id, v_row.tenant_id, 'filling', 'ai_job_failed', 'worker',
        jsonb_build_object('ai_job_id', v_row.id, 'attempt', v_row.attempt, 'error_code', v_code)
      );
    end if;
    return to_jsonb(v_row);
  end if;

  update public.ai_worker_jobs
  set status = 'queued',
      error_code = v_code,
      next_run_at = v_now + make_interval(secs => v_delay / 1000.0),
      lease_id = null,
      lease_owner = null,
      lease_expires_at = null
  where id = v_row.id
  returning * into v_row;

  if v_row.automation_job_id is not null then
    insert into public.automation_job_events (
      job_id, tenant_id, stage, event, actor_type, metadata
    )
    values (
      v_row.automation_job_id, v_row.tenant_id, 'filling', 'ai_job_retry', 'worker',
      jsonb_build_object(
        'ai_job_id', v_row.id, 'attempt', v_row.attempt,
        'retry_after_ms', v_delay, 'error_code', v_code
      )
    );
  end if;
  return to_jsonb(v_row);
end;
$$;

create or replace function public.ai_worker_job_fail(
  p_job_id uuid,
  p_lease_id uuid,
  p_worker_id text,
  p_error_code text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_row public.ai_worker_jobs;
  v_code text := case
    when coalesce(p_error_code, '') ~ '^[a-z][a-z0-9_]{0,63}$' then p_error_code
    else 'ai_job_failed'
  end;
begin
  update public.ai_worker_jobs
  set status = 'failed',
      error_code = v_code,
      lease_id = null,
      lease_owner = null,
      lease_expires_at = null,
      finished_at = now()
  where id = p_job_id
    and lease_id = p_lease_id
    and lease_owner = nullif(btrim(coalesce(p_worker_id, '')), '')
    and status = 'leased'
  returning * into v_row;

  if v_row.id is null then
    raise exception 'ai_job_lease_invalid';
  end if;

  if v_row.automation_job_id is not null then
    insert into public.automation_job_events (
      job_id, tenant_id, stage, event, actor_type, metadata
    )
    values (
      v_row.automation_job_id, v_row.tenant_id, 'filling', 'ai_job_failed', 'worker',
      jsonb_build_object('ai_job_id', v_row.id, 'attempt', v_row.attempt, 'error_code', v_code)
    );
  end if;
  return to_jsonb(v_row);
end;
$$;

create or replace function public.ai_worker_job_cancel(
  p_job_id uuid,
  p_reason text default 'cancelled',
  p_lease_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_row public.ai_worker_jobs;
  v_code text := case
    when coalesce(p_reason, '') ~ '^[a-z][a-z0-9_]{0,63}$' then p_reason
    else 'cancelled'
  end;
begin
  update public.ai_worker_jobs
  set status = 'cancelled',
      error_code = v_code,
      lease_id = null,
      lease_owner = null,
      lease_expires_at = null,
      finished_at = now()
  where id = p_job_id
    and status in ('queued', 'leased')
    and (p_lease_id is null or lease_id = p_lease_id)
  returning * into v_row;

  if v_row.id is null then
    raise exception 'ai_job_not_cancellable';
  end if;
  return to_jsonb(v_row);
end;
$$;

create or replace function public.ai_worker_job_authorization_revoke(
  p_job_id uuid,
  p_reason text default 'revoked'
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_row public.ai_worker_jobs;
begin
  update public.ai_worker_jobs
  set authorization_version = authorization_version + 1,
      status = case when status in ('queued', 'leased') then 'cancelled' else status end,
      error_code = case when status in ('queued', 'leased') then 'authorization_revoked' else error_code end,
      lease_id = case when status in ('queued', 'leased') then null else lease_id end,
      lease_owner = case when status in ('queued', 'leased') then null else lease_owner end,
      lease_expires_at = case when status in ('queued', 'leased') then null else lease_expires_at end,
      finished_at = case when status in ('queued', 'leased') then now() else finished_at end
  where id = p_job_id
  returning * into v_row;

  if v_row.id is null then
    raise exception 'ai_job_not_found';
  end if;
  return to_jsonb(v_row);
end;
$$;

revoke all on function public.ai_worker_job_enqueue(uuid, uuid, uuid, uuid, text, text, jsonb, integer) from public, anon, authenticated;
revoke all on function public.ai_worker_job_claim(text, integer, timestamptz) from public, anon, authenticated;
revoke all on function public.ai_worker_job_heartbeat(uuid, uuid, text, integer, timestamptz) from public, anon, authenticated;
revoke all on function public.ai_worker_job_record_result(uuid, uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.ai_worker_job_complete(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.ai_worker_job_retry(uuid, uuid, text, text, integer) from public, anon, authenticated;
revoke all on function public.ai_worker_job_fail(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.ai_worker_job_cancel(uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.ai_worker_job_authorization_revoke(uuid, text) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.ai_worker_job_enqueue(uuid, uuid, uuid, uuid, text, text, jsonb, integer) to service_role;
    grant execute on function public.ai_worker_job_claim(text, integer, timestamptz) to service_role;
    grant execute on function public.ai_worker_job_heartbeat(uuid, uuid, text, integer, timestamptz) to service_role;
    grant execute on function public.ai_worker_job_record_result(uuid, uuid, text, jsonb) to service_role;
    grant execute on function public.ai_worker_job_complete(uuid, uuid, text) to service_role;
    grant execute on function public.ai_worker_job_retry(uuid, uuid, text, text, integer) to service_role;
    grant execute on function public.ai_worker_job_fail(uuid, uuid, text, text) to service_role;
    grant execute on function public.ai_worker_job_cancel(uuid, text, uuid) to service_role;
    grant execute on function public.ai_worker_job_authorization_revoke(uuid, text) to service_role;
  end if;
end
$$;
