-- Step 5 (local-safe): trusted RPCs for durable autopilot job intake,
-- lifecycle actions, leases/attempts, transitions, and budgets.

create or replace function public.automation_staff_can_manage_customer(
  p_organization_id uuid,
  p_auth_user_id uuid,
  p_customer_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select exists (
    select 1
    from public.customer_identities ci
    join public.organization_members m
      on m.organization_id = p_organization_id
     and m.auth_user_id = p_auth_user_id
     and m.status = 'active'
     and m.role in ('owner', 'admin', 'operator')
    join public.organizations o
      on o.id = m.organization_id
     and o.status = 'active'
    where ci.id = p_customer_id
      and ci.status = 'active'
      and not public.customer_deletion_is_pending(p_customer_id)
      and exists (
        select 1
        from public.shop_access_grants g
        where g.customer_id = p_customer_id
          and g.tenant_id = p_organization_id
          and g.status = 'active'
          and (g.expires_at is null or g.expires_at > now())
          and 'applications.manage' = any(g.purposes)
      )
      and (
        m.role in ('owner', 'admin')
        or exists (
          select 1
          from public.customer_assignments ca
          where ca.organization_id = p_organization_id
            and ca.customer_id = p_customer_id
            and ca.member_id = m.id
        )
      )
  );
$$;

revoke all on function public.automation_staff_can_manage_customer(uuid, uuid, uuid)
  from public, anon, authenticated;

create or replace function public.staff_create_automation_job(
  p_customer_id uuid,
  p_instruction_text text,
  p_idempotency_key text,
  p_plan_json jsonb default null,
  p_application_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_member uuid := app.current_staff_member_id();
  v_auth uuid := nullif(app.claim_text('sub'), '')::uuid;
  v_org uuid := app.current_staff_organization_id();
  v_role text := app.current_staff_role();
  v_instruction text := nullif(btrim(p_instruction_text), '');
  v_key text := nullif(btrim(p_idempotency_key), '');
  v_hash text;
  v_existing public.automation_jobs;
  v_job public.automation_jobs;
  v_application_id uuid;
  v_destination text;
  v_title text;
  v_status text := 'instruction_received';
begin
  if v_member is null or v_auth is null then
    raise exception 'staff_auth_required';
  end if;

  if v_role not in ('owner', 'admin', 'operator') then
    raise exception 'staff_role_not_permitted';
  end if;

  if v_org is null or not exists (
    select 1 from public.organizations where id = v_org and status = 'active'
  ) then
    raise exception 'organization_not_active';
  end if;

  if p_customer_id is null
     or not public.automation_staff_can_manage_customer(v_org, v_auth, p_customer_id) then
    raise exception 'automation_customer_not_authorized';
  end if;

  if v_instruction is null or length(v_instruction) > 2000 then
    raise exception 'automation_instruction_invalid';
  end if;

  if v_key is null or v_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,119}$' then
    raise exception 'automation_idempotency_key_invalid';
  end if;

  if p_plan_json is not null and (
    jsonb_typeof(p_plan_json) <> 'object'
    or (
      p_plan_json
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
    ) <> '{}'::jsonb
  ) then
    raise exception 'automation_plan_invalid';
  end if;

  v_hash := encode(sha256(convert_to(v_instruction, 'UTF8')), 'hex');

  select * into v_existing
  from public.automation_jobs
  where tenant_id = v_org
    and idempotency_key = v_key;

  if v_existing.id is not null then
    if v_existing.customer_id = p_customer_id
       and v_existing.instruction_hash = v_hash
       and (p_application_id is null or v_existing.application_id = p_application_id) then
      return to_jsonb(v_existing) || jsonb_build_object('created', false);
    end if;

    raise exception 'automation_idempotency_conflict';
  end if;

  if p_application_id is not null then
    select a.id into v_application_id
    from public.applications a
    where a.id = p_application_id
      and a.customer_id = p_customer_id
      and a.tenant_id = v_org;

    if v_application_id is null then
      raise exception 'application_not_found';
    end if;
  else
    v_title := coalesce(
      nullif(btrim(p_plan_json ->> 'programName'), ''),
      'Autopilot application'
    ) || coalesce(
      ' - ' || nullif(btrim(p_plan_json ->> 'institutionName'), ''),
      ''
    );
    v_destination := coalesce(
      nullif(btrim(p_plan_json ->> 'institutionName'), ''),
      'Destination pending'
    );

    insert into public.applications (
      customer_id,
      tenant_id,
      title,
      destination_name,
      status
    )
    values (
      p_customer_id,
      v_org,
      left(v_title, 200),
      left(v_destination, 200),
      'draft'
    )
    returning id into v_application_id;
  end if;

  if p_plan_json is not null and p_plan_json ->> 'readyForPlanning' = 'false' then
    v_status := 'awaiting_clarification';
  end if;

  insert into public.automation_jobs (
    tenant_id,
    customer_id,
    application_id,
    operator_member_id,
    status,
    instruction_text,
    instruction_hash,
    idempotency_key,
    plan_json,
    pause_reason
  )
  values (
    v_org,
    p_customer_id,
    v_application_id,
    v_member,
    v_status,
    v_instruction,
    v_hash,
    v_key,
    p_plan_json,
    case when v_status = 'awaiting_clarification' then 'clarification_required' else null end
  )
  returning * into v_job;

  return to_jsonb(v_job) || jsonb_build_object('created', true);
end;
$$;

create or replace function public.staff_cancel_automation_job(
  p_job_id uuid,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_member uuid := app.current_staff_member_id();
  v_auth uuid := nullif(app.claim_text('sub'), '')::uuid;
  v_org uuid := app.current_staff_organization_id();
  v_role text := app.current_staff_role();
  v_job public.automation_jobs;
  v_reason text := nullif(btrim(p_reason), '');
begin
  if v_member is null or v_auth is null then
    raise exception 'staff_auth_required';
  end if;

  if v_role not in ('owner', 'admin', 'operator') then
    raise exception 'staff_role_not_permitted';
  end if;

  if v_reason is not null and length(v_reason) > 500 then
    raise exception 'automation_reason_invalid';
  end if;

  select * into v_job
  from public.automation_jobs
  where id = p_job_id
    and tenant_id = v_org
  for update;

  if v_job.id is null then
    raise exception 'automation_job_not_found';
  end if;

  if not public.automation_staff_can_manage_customer(v_org, v_auth, v_job.customer_id) then
    raise exception 'automation_customer_not_authorized';
  end if;

  if v_job.status in ('submitted', 'cancelled')
     or not public.automation_job_transition_allowed(v_job.status, 'cancelled') then
    raise exception 'automation_job_not_cancellable';
  end if;

  update public.automation_jobs
  set status = 'cancelled',
      cancel_requested_at = now(),
      pause_reason = v_reason,
      resume_status = null,
      lease_id = null,
      lease_owner = null,
      lease_expires_at = null
  where id = v_job.id
  returning * into v_job;

  return to_jsonb(v_job);
end;
$$;

create or replace function public.staff_pause_automation_job(
  p_job_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_member uuid := app.current_staff_member_id();
  v_auth uuid := nullif(app.claim_text('sub'), '')::uuid;
  v_org uuid := app.current_staff_organization_id();
  v_role text := app.current_staff_role();
  v_job public.automation_jobs;
  v_reason text := nullif(btrim(p_reason), '');
begin
  if v_member is null or v_auth is null then
    raise exception 'staff_auth_required';
  end if;

  if v_role not in ('owner', 'admin', 'operator') then
    raise exception 'staff_role_not_permitted';
  end if;

  if v_reason is null or length(v_reason) > 500 then
    raise exception 'automation_reason_invalid';
  end if;

  select * into v_job
  from public.automation_jobs
  where id = p_job_id
    and tenant_id = v_org
  for update;

  if v_job.id is null then
    raise exception 'automation_job_not_found';
  end if;

  if not public.automation_staff_can_manage_customer(v_org, v_auth, v_job.customer_id) then
    raise exception 'automation_customer_not_authorized';
  end if;

  if v_job.status = 'paused' then
    return to_jsonb(v_job);
  end if;

  if not public.automation_job_transition_allowed(v_job.status, 'paused') then
    raise exception 'automation_job_not_pausable';
  end if;

  update public.automation_jobs
  set status = 'paused',
      resume_status = v_job.status,
      pause_reason = v_reason,
      lease_id = null,
      lease_owner = null,
      lease_expires_at = null
  where id = v_job.id
  returning * into v_job;

  return to_jsonb(v_job);
end;
$$;

create or replace function public.staff_resume_automation_job(p_job_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_member uuid := app.current_staff_member_id();
  v_auth uuid := nullif(app.claim_text('sub'), '')::uuid;
  v_org uuid := app.current_staff_organization_id();
  v_role text := app.current_staff_role();
  v_job public.automation_jobs;
  v_next text;
begin
  if v_member is null or v_auth is null then
    raise exception 'staff_auth_required';
  end if;

  if v_role not in ('owner', 'admin', 'operator') then
    raise exception 'staff_role_not_permitted';
  end if;

  select * into v_job
  from public.automation_jobs
  where id = p_job_id
    and tenant_id = v_org
  for update;

  if v_job.id is null then
    raise exception 'automation_job_not_found';
  end if;

  if not public.automation_staff_can_manage_customer(v_org, v_auth, v_job.customer_id) then
    raise exception 'automation_customer_not_authorized';
  end if;

  if v_job.status = 'paused' then
    v_next := v_job.resume_status;
  elsif v_job.status = 'awaiting_human_handoff' then
    v_next := 'filling';
  else
    raise exception 'automation_job_not_paused';
  end if;

  if v_next is null or not public.automation_job_transition_allowed(v_job.status, v_next) then
    raise exception 'automation_job_not_resumable';
  end if;

  update public.automation_jobs
  set status = v_next,
      resume_status = null,
      pause_reason = null,
      next_run_at = now(),
      lease_id = null,
      lease_owner = null,
      lease_expires_at = null
  where id = v_job.id
  returning * into v_job;

  return to_jsonb(v_job);
end;
$$;

create or replace function public.staff_retry_automation_job(p_job_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_member uuid := app.current_staff_member_id();
  v_auth uuid := nullif(app.claim_text('sub'), '')::uuid;
  v_org uuid := app.current_staff_organization_id();
  v_role text := app.current_staff_role();
  v_job public.automation_jobs;
begin
  if v_member is null or v_auth is null then
    raise exception 'staff_auth_required';
  end if;

  if v_role not in ('owner', 'admin', 'operator') then
    raise exception 'staff_role_not_permitted';
  end if;

  select * into v_job
  from public.automation_jobs
  where id = p_job_id
    and tenant_id = v_org
  for update;

  if v_job.id is null then
    raise exception 'automation_job_not_found';
  end if;

  if not public.automation_staff_can_manage_customer(v_org, v_auth, v_job.customer_id) then
    raise exception 'automation_customer_not_authorized';
  end if;

  if v_job.status not in ('failed', 'needs_review') then
    raise exception 'automation_job_not_retryable';
  end if;

  update public.automation_jobs
  set status = 'planning',
      attempt = 0,
      error_code = null,
      pause_reason = null,
      resume_status = null,
      next_run_at = now(),
      lease_id = null,
      lease_owner = null,
      lease_expires_at = null,
      finished_at = null
  where id = v_job.id
  returning * into v_job;

  return to_jsonb(v_job);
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
begin
  if p_job_id is null
     or p_expected_status is null
     or p_next_status is null
     or p_expected_status not in (
       'instruction_received', 'planning', 'awaiting_clarification', 'site_discovery',
       'requirements_discovered', 'gap_analysis', 'awaiting_documents', 'documents_uploading',
       'documents_validating', 'documents_scan_pending', 'documents_ready', 'filling',
       'awaiting_human_handoff', 'ready_for_submission', 'awaiting_approval', 'submitting',
       'submitted', 'needs_review', 'failed', 'paused', 'cancelled'
     )
     or p_next_status not in (
       'instruction_received', 'planning', 'awaiting_clarification', 'site_discovery',
       'requirements_discovered', 'gap_analysis', 'awaiting_documents', 'documents_uploading',
       'documents_validating', 'documents_scan_pending', 'documents_ready', 'filling',
       'awaiting_human_handoff', 'ready_for_submission', 'awaiting_approval', 'submitting',
       'submitted', 'needs_review', 'failed', 'paused', 'cancelled'
     ) then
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
      job_id,
      tenant_id,
      stage,
      status,
      attempt,
      input_refs,
      output_refs,
      error_code,
      started_at,
      finished_at
    )
    values (
      v_job.id,
      v_job.tenant_id,
      p_stage,
      coalesce(nullif(v_metadata ->> 'stage_status', ''), 'succeeded'),
      greatest(1, v_job.attempt),
      v_input_refs,
      v_output_refs,
      nullif(v_metadata ->> 'error_code', ''),
      coalesce((v_metadata ->> 'started_at')::timestamptz, now()),
      coalesce((v_metadata ->> 'finished_at')::timestamptz, now())
    );
  end if;

  return to_jsonb(v_job);
end;
$$;

create or replace function public.automation_job_claim(
  p_worker_id text,
  p_lease_ms integer default 60000,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_job public.automation_jobs;
  v_now timestamptz := coalesce(p_now, now());
  v_worker text := nullif(btrim(p_worker_id), '');
  v_iteration integer;
begin
  if v_worker is null or length(v_worker) > 120 then
    raise exception 'automation_lease_worker_invalid';
  end if;

  if p_lease_ms is null or p_lease_ms < 1000 or p_lease_ms > 3600000 then
    raise exception 'automation_lease_duration_invalid';
  end if;

  for v_iteration in 1..10 loop
    select * into v_job
    from public.automation_jobs
    where public.automation_job_is_claimable_status(status)
      and next_run_at <= v_now
      and (lease_expires_at is null or lease_expires_at <= v_now)
    order by created_at
    for update skip locked
    limit 1;

    if v_job.id is null then
      return null;
    end if;

    if v_job.attempt >= v_job.max_attempts then
      update public.automation_jobs
      set status = 'failed',
          error_code = 'attempts_exhausted',
          lease_id = null,
          lease_owner = null,
          lease_expires_at = null,
          finished_at = v_now
      where id = v_job.id;
      continue;
    end if;

    update public.automation_jobs
    set attempt = attempt + 1,
        lease_id = gen_random_uuid(),
        lease_owner = v_worker,
        lease_expires_at = v_now + (p_lease_ms * interval '1 millisecond'),
        started_at = coalesce(started_at, v_now)
    where id = v_job.id
    returning * into v_job;

    return to_jsonb(v_job);
  end loop;

  return null;
end;
$$;

create or replace function public.automation_job_complete_attempt(
  p_job_id uuid,
  p_lease_id uuid,
  p_outcome text,
  p_error_code text default null,
  p_retry_after_ms integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_job public.automation_jobs;
  v_now timestamptz := now();
  v_error text := nullif(btrim(p_error_code), '');
begin
  if p_job_id is null or p_lease_id is null then
    raise exception 'automation_job_lease_mismatch';
  end if;

  if p_outcome is null or p_outcome not in ('completed', 'retry', 'failed') then
    raise exception 'automation_job_outcome_invalid';
  end if;

  if v_error is not null and v_error !~ '^[a-z][a-z0-9_]{0,63}$' then
    raise exception 'automation_job_outcome_invalid';
  end if;

  select * into v_job
  from public.automation_jobs
  where id = p_job_id
  for update;

  if v_job.id is null or v_job.lease_id is distinct from p_lease_id then
    raise exception 'automation_job_lease_mismatch';
  end if;

  if p_outcome = 'completed' then
    update public.automation_jobs
    set lease_id = null,
        lease_owner = null,
        lease_expires_at = null,
        next_run_at = v_now,
        error_code = coalesce(v_error, error_code)
    where id = p_job_id
    returning * into v_job;

    return to_jsonb(v_job);
  end if;

  if p_outcome = 'retry' then
    if p_retry_after_ms is null or p_retry_after_ms < 0 then
      raise exception 'automation_job_outcome_invalid';
    end if;

    if v_job.attempt >= v_job.max_attempts then
      update public.automation_jobs
      set status = 'failed',
          error_code = coalesce(v_error, 'attempts_exhausted'),
          lease_id = null,
          lease_owner = null,
          lease_expires_at = null,
          finished_at = v_now
      where id = p_job_id
      returning * into v_job;
    else
      update public.automation_jobs
      set lease_id = null,
          lease_owner = null,
          lease_expires_at = null,
          next_run_at = v_now + (p_retry_after_ms * interval '1 millisecond'),
          error_code = coalesce(v_error, 'stage_failed')
      where id = p_job_id
      returning * into v_job;
    end if;

    return to_jsonb(v_job);
  end if;

  update public.automation_jobs
  set status = 'failed',
      error_code = coalesce(v_error, 'stage_failed'),
      lease_id = null,
      lease_owner = null,
      lease_expires_at = null,
      finished_at = v_now
  where id = p_job_id
  returning * into v_job;

  return to_jsonb(v_job);
end;
$$;

revoke all on function public.staff_create_automation_job(uuid, text, text, jsonb, uuid)
  from public, anon;
revoke all on function public.staff_cancel_automation_job(uuid, text)
  from public, anon;
revoke all on function public.staff_pause_automation_job(uuid, text)
  from public, anon;
revoke all on function public.staff_resume_automation_job(uuid)
  from public, anon;
revoke all on function public.staff_retry_automation_job(uuid)
  from public, anon;
revoke all on function public.automation_job_transition(uuid, text, text, text, jsonb, jsonb)
  from public, anon, authenticated;
revoke all on function public.automation_job_claim(text, integer, timestamptz)
  from public, anon, authenticated;
revoke all on function public.automation_job_complete_attempt(uuid, uuid, text, text, integer)
  from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.staff_create_automation_job(uuid, text, text, jsonb, uuid)
      to authenticated;
    grant execute on function public.staff_cancel_automation_job(uuid, text)
      to authenticated;
    grant execute on function public.staff_pause_automation_job(uuid, text)
      to authenticated;
    grant execute on function public.staff_resume_automation_job(uuid)
      to authenticated;
    grant execute on function public.staff_retry_automation_job(uuid)
      to authenticated;
  end if;

  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.automation_job_transition(uuid, text, text, text, jsonb, jsonb)
      to service_role;
    grant execute on function public.automation_job_claim(text, integer, timestamptz)
      to service_role;
    grant execute on function public.automation_job_complete_attempt(uuid, uuid, text, text, integer)
      to service_role;
  end if;
end
$$;
