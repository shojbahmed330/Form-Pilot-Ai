-- Step 5/7 follow-up: add exact-snapshot approval fields used by the API
-- orchestrator engine and operator console. These were present in the local
-- domain model but missing from the durable automation_jobs table.

alter table public.automation_jobs
  add column if not exists approval_required boolean not null default false,
  add column if not exists approval_granted_at timestamptz,
  add column if not exists approval_granted_by_member_id uuid
    references public.organization_members (id) on delete set null;

comment on column public.automation_jobs.approval_required is
  'Whether exact-snapshot/manual approval is required before this job may submit.';
comment on column public.automation_jobs.approval_granted_at is
  'When an authorized operator/reviewer granted the exact-snapshot approval gate.';
comment on column public.automation_jobs.approval_granted_by_member_id is
  'Staff member who granted the approval gate (approval bound to snapshot_id/snapshot_hash).';

-- Service-role RPC used by the API runtime to create an Automation job without
-- needing to duplicate the staff intake authorization logic in SQL. The API
-- must authorize the staff principal/customer before calling this RPC.
create or replace function public.automation_job_create_service(
  p_tenant_id uuid,
  p_customer_id uuid,
  p_application_id uuid,
  p_operator_member_id uuid,
  p_status text,
  p_instruction_text text,
  p_instruction_hash text,
  p_idempotency_key text,
  p_plan_json jsonb,
  p_pause_reason text,
  p_max_attempts integer default 5,
  p_cost_budget_cents integer default 500
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_existing public.automation_jobs;
  v_job public.automation_jobs;
begin
  if p_tenant_id is null or p_customer_id is null or p_application_id is null then
    raise exception 'automation_job_links_required';
  end if;

  if p_status not in ('instruction_received', 'awaiting_clarification') then
    raise exception 'automation_job_status_invalid';
  end if;

  if p_instruction_text is null
     or length(btrim(p_instruction_text)) not between 1 and 2000
     or p_instruction_hash is null
     or p_instruction_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'automation_instruction_invalid';
  end if;

  if p_idempotency_key is null
     or p_idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,119}$' then
    raise exception 'automation_idempotency_key_invalid';
  end if;

  if p_plan_json is null
     or jsonb_typeof(p_plan_json) <> 'object'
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
     ) <> '{}'::jsonb then
    raise exception 'automation_plan_invalid';
  end if;

  if p_max_attempts is null or p_max_attempts not between 1 and 20 then
    raise exception 'automation_attempts_invalid';
  end if;

  if p_cost_budget_cents is null or p_cost_budget_cents < 0 then
    raise exception 'automation_budget_invalid';
  end if;

  if not exists (
    select 1
    from public.applications a
    where a.id = p_application_id
      and a.customer_id = p_customer_id
      and a.tenant_id = p_tenant_id
  ) then
    raise exception 'application_not_found';
  end if;

  if p_operator_member_id is not null and not exists (
    select 1
    from public.organization_members m
    where m.id = p_operator_member_id
      and m.organization_id = p_tenant_id
      and m.status = 'active'
  ) then
    raise exception 'automation_operator_invalid';
  end if;

  select * into v_existing
  from public.automation_jobs
  where tenant_id = p_tenant_id
    and idempotency_key = p_idempotency_key;

  if v_existing.id is not null then
    if v_existing.customer_id = p_customer_id
       and v_existing.instruction_hash = p_instruction_hash
       and v_existing.application_id = p_application_id then
      return to_jsonb(v_existing) || jsonb_build_object('created', false);
    end if;
    raise exception 'automation_idempotency_conflict';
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
    pause_reason,
    max_attempts,
    cost_budget_cents
  )
  values (
    p_tenant_id,
    p_customer_id,
    p_application_id,
    p_operator_member_id,
    p_status,
    btrim(p_instruction_text),
    lower(p_instruction_hash),
    p_idempotency_key,
    p_plan_json,
    nullif(btrim(p_pause_reason), ''),
    p_max_attempts,
    p_cost_budget_cents
  )
  returning * into v_job;

  return to_jsonb(v_job) || jsonb_build_object('created', true);
end;
$$;

revoke all on function public.automation_job_create_service(
  uuid, uuid, uuid, uuid, text, text, text, text, jsonb, text, integer, integer
) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.automation_job_create_service(
      uuid, uuid, uuid, uuid, text, text, text, text, jsonb, text, integer, integer
    ) to service_role;
  end if;
end
$$;
