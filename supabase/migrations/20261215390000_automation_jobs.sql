-- Step 5 (local-safe): durable autopilot job, stage, event, lease, budget,
-- and resume foundation. Hosted apply requires owner approval.

create table public.automation_jobs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null
    references public.organizations (id) on delete restrict,
  customer_id uuid not null
    references public.customer_identities (id) on delete restrict,
  application_id uuid not null,
  operator_member_id uuid
    references public.organization_members (id) on delete set null,
  status text not null default 'instruction_received'
    check (
      status in (
        'instruction_received',
        'planning',
        'awaiting_clarification',
        'site_discovery',
        'requirements_discovered',
        'gap_analysis',
        'awaiting_documents',
        'documents_uploading',
        'documents_validating',
        'documents_scan_pending',
        'documents_ready',
        'filling',
        'awaiting_human_handoff',
        'ready_for_submission',
        'awaiting_approval',
        'submitting',
        'submitted',
        'needs_review',
        'failed',
        'paused',
        'cancelled'
      )
    ),
  instruction_text text not null
    check (length(btrim(instruction_text)) between 1 and 2000),
  instruction_hash text not null check (instruction_hash ~ '^[0-9a-f]{64}$'),
  idempotency_key text not null
    check (idempotency_key ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,119}$'),
  plan_json jsonb
    check (
      plan_json is null
      or (
        jsonb_typeof(plan_json) = 'object'
        and (
          plan_json
            - 'instructionText'
            - 'customerName'
            - 'institutionName'
            - 'programName'
            - 'deadline'
            - 'siteUrl'
            - 'customerId'
            - 'integrationId'
            - 'integrationRevisionId'
            - 'clarificationQuestions'
            - 'readyForPlanning'
            - 'requiresApproval'
        ) = '{}'::jsonb
      )
    ),
  integration_id uuid
    references public.site_integrations (id) on delete set null,
  integration_revision_id uuid
    references public.site_integration_revisions (id) on delete set null,
  requirement_set_id uuid
    references public.requirement_sets (id) on delete set null,
  gap_report_id uuid
    references public.gap_reports (id) on delete set null,
  document_request_id uuid
    references public.document_requests (id) on delete set null,
  snapshot_id uuid
    references public.application_snapshots (id) on delete set null,
  snapshot_hash text
    check (snapshot_hash is null or snapshot_hash ~ '^[0-9a-f]{64}$'),
  receipt_reference text
    check (receipt_reference is null or length(btrim(receipt_reference)) between 1 and 500),
  attempt integer not null default 0 check (attempt >= 0),
  max_attempts integer not null default 5 check (max_attempts between 1 and 20),
  cost_budget_cents integer not null default 500 check (cost_budget_cents >= 0),
  cost_spent_cents integer not null default 0
    check (cost_spent_cents >= 0 and cost_spent_cents <= cost_budget_cents),
  lease_id uuid,
  lease_owner text
    check (lease_owner is null or length(btrim(lease_owner)) between 1 and 120),
  lease_expires_at timestamptz,
  next_run_at timestamptz not null default now(),
  cancel_requested_at timestamptz,
  pause_reason text
    check (pause_reason is null or length(btrim(pause_reason)) between 1 and 500),
  resume_status text
    check (
      resume_status is null
      or resume_status in (
        'instruction_received',
        'planning',
        'awaiting_clarification',
        'site_discovery',
        'requirements_discovered',
        'gap_analysis',
        'awaiting_documents',
        'documents_uploading',
        'documents_validating',
        'documents_scan_pending',
        'documents_ready',
        'filling',
        'awaiting_human_handoff',
        'ready_for_submission',
        'awaiting_approval'
      )
    ),
  error_code text
    check (error_code is null or error_code ~ '^[a-z][a-z0-9_]{0,63}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  constraint automation_jobs_application_fk
    foreign key (customer_id, application_id)
    references public.applications (customer_id, id)
    on delete restrict,
  constraint automation_jobs_tenant_idempotency_key
    unique (tenant_id, idempotency_key),
  constraint automation_jobs_lease_shape
    check (
      (lease_id is null and lease_owner is null and lease_expires_at is null)
      or (lease_id is not null and lease_owner is not null and lease_expires_at is not null)
    ),
  constraint automation_jobs_paused_resume_status
    check (status <> 'paused' or resume_status is not null)
);

comment on table public.automation_jobs is
  'Durable AI Application Autopilot job state, instruction, plan refs, leases, bounded attempts/budgets, and terminal evidence refs. Writes occur only through trusted RPCs.';
comment on column public.automation_jobs.instruction_text is
  'Operator instruction text (may contain customer PII; never copied into logs or audit metadata).';

create index automation_jobs_tenant_created_idx
  on public.automation_jobs (tenant_id, created_at desc);
create index automation_jobs_claim_idx
  on public.automation_jobs (next_run_at, created_at)
  where lease_expires_at is null;
create index automation_jobs_document_request_idx
  on public.automation_jobs (document_request_id)
  where document_request_id is not null;

create table public.automation_job_stages (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null
    references public.automation_jobs (id) on delete cascade,
  tenant_id uuid not null
    references public.organizations (id) on delete restrict,
  stage text not null
    check (
      stage in (
        'instruction',
        'planning',
        'site_discovery',
        'requirements',
        'gap_analysis',
        'document_request',
        'documents',
        'filling',
        'human_handoff',
        'snapshot',
        'approval',
        'submission',
        'evidence'
      )
    ),
  status text not null default 'succeeded'
    check (status in ('pending', 'running', 'succeeded', 'failed', 'waiting', 'skipped')),
  attempt integer not null default 1 check (attempt > 0),
  input_refs jsonb not null default '{}'::jsonb
    check (jsonb_typeof(input_refs) = 'object'),
  output_refs jsonb not null default '{}'::jsonb
    check (jsonb_typeof(output_refs) = 'object'),
  error_code text
    check (error_code is null or error_code ~ '^[a-z][a-z0-9_]{0,63}$'),
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now()
);

comment on table public.automation_job_stages is
  'Append-only stage evidence for autopilot jobs. Outputs contain references/hashes, never raw secrets or document content.';

create index automation_job_stages_job_idx
  on public.automation_job_stages (job_id, created_at asc);

create table public.automation_job_events (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null
    references public.automation_jobs (id) on delete cascade,
  tenant_id uuid not null
    references public.organizations (id) on delete restrict,
  stage text,
  event text not null check (length(btrim(event)) between 1 and 120),
  actor_type text not null default 'system'
    check (actor_type in ('staff', 'customer', 'system', 'worker')),
  actor_member_id uuid
    references public.organization_members (id) on delete set null,
  metadata jsonb not null default '{}'::jsonb
    check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now()
);

comment on table public.automation_job_events is
  'Append-only autopilot job event timeline. Never store instruction text, secrets, or raw customer data in metadata.';

create index automation_job_events_job_idx
  on public.automation_job_events (job_id, created_at asc);

create trigger automation_jobs_set_updated_at
before update on public.automation_jobs
for each row execute function public.set_updated_at();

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
    when p_from = 'filling' then p_to in ('ready_for_submission', 'awaiting_clarification', 'awaiting_human_handoff', 'paused', 'failed', 'cancelled')
    when p_from = 'awaiting_human_handoff' then p_to in ('filling', 'ready_for_submission', 'paused', 'failed', 'cancelled')
    when p_from = 'ready_for_submission' then p_to in ('awaiting_approval', 'submitting', 'needs_review', 'paused', 'failed', 'cancelled')
    when p_from = 'awaiting_approval' then p_to in ('submitting', 'ready_for_submission', 'failed', 'cancelled')
    when p_from = 'submitting' then p_to in ('submitted', 'needs_review', 'failed')
    when p_from = 'submitted' then false
    when p_from = 'needs_review' then p_to in ('planning', 'submitting', 'cancelled', 'failed')
    when p_from = 'failed' then p_to in ('planning', 'cancelled')
    when p_from = 'paused' then p_to in (
      'instruction_received',
      'planning',
      'awaiting_clarification',
      'site_discovery',
      'requirements_discovered',
      'gap_analysis',
      'awaiting_documents',
      'documents_uploading',
      'documents_validating',
      'documents_scan_pending',
      'documents_ready',
      'filling',
      'awaiting_human_handoff',
      'ready_for_submission',
      'awaiting_approval'
    )
    when p_from = 'cancelled' then false
    else false
  end;
$$;

create or replace function public.automation_job_is_claimable_status(p_status text)
returns boolean
language sql
immutable
set search_path = pg_catalog, public
as $$
  select p_status in (
    'instruction_received',
    'planning',
    'site_discovery',
    'requirements_discovered',
    'gap_analysis',
    'documents_uploading',
    'documents_validating',
    'documents_scan_pending',
    'documents_ready',
    'filling',
    'ready_for_submission',
    'submitting'
  );
$$;

create or replace function public.automation_jobs_guard_transition()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if old.status in ('submitted', 'cancelled') then
    raise exception 'automation_job_terminal_immutable';
  end if;

  if new.status is distinct from old.status then
    if not public.automation_job_transition_allowed(old.status, new.status) then
      raise exception 'automation_job_invalid_transition';
    end if;
  end if;

  if new.status in ('submitted', 'failed', 'cancelled') and new.finished_at is null then
    new.finished_at := now();
  end if;

  if new.status = 'paused' and new.resume_status is null then
    raise exception 'automation_job_resume_status_required';
  end if;

  return new;
end;
$$;

create trigger automation_jobs_guard_transition
before update on public.automation_jobs
for each row execute function public.automation_jobs_guard_transition();

create or replace function public.automation_jobs_audit_trigger()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_actor_member uuid;
  v_actor_type text := 'system';
  v_action text;
  v_event text;
  v_metadata jsonb;
begin
  v_actor_member := coalesce(app.current_staff_member_id(), new.operator_member_id);

  if tg_op = 'INSERT' then
    v_action := 'automation.job_created';
    v_event := 'job_created';
    if v_actor_member is not null then
      v_actor_type := 'staff';
    end if;
  else
    if old.status is not distinct from new.status then
      return new;
    end if;
    v_action := 'automation.status_changed';
    v_event := 'status_changed';
    if app.current_staff_member_id() is not null then
      v_actor_type := 'staff';
      v_actor_member := app.current_staff_member_id();
    end if;
  end if;

  v_metadata := jsonb_build_object(
    'application_id', new.application_id,
    'customer_id', new.customer_id,
    'status', new.status,
    'previous_status', case when tg_op = 'UPDATE' then old.status else null end,
    'error_code', new.error_code,
    'pause_reason', new.pause_reason
  );

  insert into public.organization_audit_events (
    organization_id,
    actor_member_id,
    actor_type,
    action,
    target_type,
    target_id,
    metadata
  )
  values (
    new.tenant_id,
    v_actor_member,
    v_actor_type,
    v_action,
    'automation_job',
    new.id::text,
    v_metadata
  );

  insert into public.automation_job_events (
    job_id,
    tenant_id,
    stage,
    event,
    actor_type,
    actor_member_id,
    metadata
  )
  values (
    new.id,
    new.tenant_id,
    null,
    v_event,
    v_actor_type,
    v_actor_member,
    v_metadata
  );

  return new;
end;
$$;

create trigger automation_jobs_audit
after insert or update on public.automation_jobs
for each row execute function public.automation_jobs_audit_trigger();

create or replace function public.automation_job_stages_reject_mutation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  raise exception 'automation_job_stage_immutable';
end;
$$;

create trigger automation_job_stages_immutable
before update or delete on public.automation_job_stages
for each row execute function public.automation_job_stages_reject_mutation();

create or replace function public.automation_job_events_reject_mutation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  raise exception 'automation_job_event_immutable';
end;
$$;

create trigger automation_job_events_immutable
before update or delete on public.automation_job_events
for each row execute function public.automation_job_events_reject_mutation();

-- When a linked document request becomes ready, resume waiting jobs into the
-- resumable documents_ready state so the orchestrator can continue.
create or replace function public.automation_resume_jobs_for_ready_request()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  update public.automation_jobs
  set status = 'documents_ready',
      next_run_at = now(),
      lease_id = null,
      lease_owner = null,
      lease_expires_at = null,
      pause_reason = null
  where document_request_id = new.id
    and status = 'awaiting_documents';

  return new;
end;
$$;

create trigger document_requests_resume_automation_jobs
after update of status on public.document_requests
for each row
when (new.status = 'ready' and old.status is distinct from 'ready')
execute function public.automation_resume_jobs_for_ready_request();

revoke all on function public.automation_job_transition_allowed(text, text)
  from public, anon, authenticated;
revoke all on function public.automation_job_is_claimable_status(text)
  from public, anon, authenticated;
revoke all on function public.automation_jobs_guard_transition()
  from public, anon, authenticated;
revoke all on function public.automation_jobs_audit_trigger()
  from public, anon, authenticated;
revoke all on function public.automation_job_stages_reject_mutation()
  from public, anon, authenticated;
revoke all on function public.automation_job_events_reject_mutation()
  from public, anon, authenticated;
revoke all on function public.automation_resume_jobs_for_ready_request()
  from public, anon, authenticated;

alter table public.automation_jobs enable row level security;
alter table public.automation_job_stages enable row level security;
alter table public.automation_job_events enable row level security;

create policy automation_jobs_staff_select
on public.automation_jobs
for select
to authenticated
using (
  app.current_staff_member_id() is not null
  and tenant_id = app.current_staff_organization_id()
  and not public.customer_deletion_is_pending(customer_id)
  and (
    app.current_staff_role() in ('owner', 'admin')
    or exists (
      select 1
      from public.customer_assignments ca
      where ca.organization_id = app.current_staff_organization_id()
        and ca.customer_id = automation_jobs.customer_id
        and ca.member_id = app.current_staff_member_id()
    )
  )
  and public.staff_has_customer_grant(automation_jobs.customer_id, 'applications.manage')
);

create policy automation_job_stages_staff_select
on public.automation_job_stages
for select
to authenticated
using (
  exists (
    select 1
    from public.automation_jobs job
    where job.id = automation_job_stages.job_id
  )
);

create policy automation_job_events_staff_select
on public.automation_job_events
for select
to authenticated
using (
  exists (
    select 1
    from public.automation_jobs job
    where job.id = automation_job_events.job_id
  )
);

revoke all on public.automation_jobs from public, anon, authenticated;
revoke all on public.automation_job_stages from public, anon, authenticated;
revoke all on public.automation_job_events from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant select on public.automation_jobs to authenticated;
    grant select on public.automation_job_stages to authenticated;
    grant select on public.automation_job_events to authenticated;
  end if;

  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all privileges on public.automation_jobs to service_role;
    grant all privileges on public.automation_job_stages to service_role;
    grant all privileges on public.automation_job_events to service_role;
  end if;
end
$$;
