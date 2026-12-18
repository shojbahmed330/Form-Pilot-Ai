-- Step 7 (local-safe): submission evidence retention (U-23).
-- Default retention is 180 days from attempt creation. Evidence is already
-- hash/reference-only; after retention expires a trusted service-role RPC
-- clears evidence hashes and receipt reference while retaining immutable
-- status/audit metadata. No raw evidence or PII columns are introduced.

alter table public.submission_attempts
  add column if not exists evidence_retention_until timestamptz not null
    default (now() + interval '180 days'),
  add column if not exists evidence_purged_at timestamptz;

comment on column public.submission_attempts.evidence_retention_until is
  'Retention deadline for hash/reference-only evidence; default 180 days per U-23 engineering decision.';
comment on column public.submission_attempts.evidence_purged_at is
  'Set when the trusted retention purge cleared evidence hashes/receipt reference.';

create index if not exists submission_attempts_evidence_retention_idx
  on public.submission_attempts (evidence_retention_until)
  where evidence_purged_at is null;

create or replace function public.submission_attempts_guard_mutation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_purge boolean := coalesce(current_setting('app.evidence_retention_purge', true), '') = 'on';
begin
  if tg_op = 'DELETE' then
    raise exception 'submission_attempt_immutable';
  end if;

  if v_purge then
    if old.evidence_purged_at is not null or new.evidence_purged_at is null then
      raise exception 'submission_attempt_immutable';
    end if;

    if new.evidence_hashes <> '{}'::jsonb or new.receipt_reference is not null then
      raise exception 'submission_attempt_immutable';
    end if;

    if new.id is distinct from old.id
       or new.tenant_id is distinct from old.tenant_id
       or new.customer_id is distinct from old.customer_id
       or new.application_id is distinct from old.application_id
       or new.job_id is distinct from old.job_id
       or new.snapshot_id is distinct from old.snapshot_id
       or new.snapshot_hash is distinct from old.snapshot_hash
       or new.integration_id is distinct from old.integration_id
       or new.integration_revision_id is distinct from old.integration_revision_id
       or new.approval_id is distinct from old.approval_id
       or new.idempotency_key is distinct from old.idempotency_key
       or new.status is distinct from old.status
       or new.error_code is distinct from old.error_code
       or new.authorized_at is distinct from old.authorized_at
       or new.external_started_at is distinct from old.external_started_at
       or new.finished_at is distinct from old.finished_at
       or new.evidence_retention_until is distinct from old.evidence_retention_until
       or new.created_at is distinct from old.created_at then
      raise exception 'submission_attempt_immutable';
    end if;

    return new;
  end if;

  if old.status in ('submitted', 'failed', 'cancelled') then
    raise exception 'submission_attempt_immutable';
  end if;

  if new.id is distinct from old.id
     or new.tenant_id is distinct from old.tenant_id
     or new.customer_id is distinct from old.customer_id
     or new.application_id is distinct from old.application_id
     or new.job_id is distinct from old.job_id
     or new.snapshot_id is distinct from old.snapshot_id
     or new.snapshot_hash is distinct from old.snapshot_hash
     or new.integration_id is distinct from old.integration_id
     or new.integration_revision_id is distinct from old.integration_revision_id
     or new.approval_id is distinct from old.approval_id
     or new.idempotency_key is distinct from old.idempotency_key
     or new.authorized_at is distinct from old.authorized_at
     or new.evidence_retention_until is distinct from old.evidence_retention_until
     or new.evidence_purged_at is distinct from old.evidence_purged_at
     or new.created_at is distinct from old.created_at then
    raise exception 'submission_attempt_immutable';
  end if;

  if new.status is distinct from old.status and not (
    (old.status = 'pending_authorization' and new.status in ('authorized', 'failed', 'cancelled'))
    or (old.status = 'authorized' and new.status in ('external_started', 'failed', 'cancelled'))
    or (old.status = 'external_started' and new.status in ('submitted', 'failed', 'needs_review'))
    or (old.status = 'needs_review' and new.status in ('submitted', 'failed'))
  ) then
    raise exception 'submission_attempt_invalid_transition';
  end if;

  if new.status = 'submitted' and new.receipt_reference is null then
    raise exception 'submission_receipt_required';
  end if;

  return new;
end;
$$;

create or replace function public.browser_automation_audit_trigger()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_action text;
  v_target_type text;
  v_metadata jsonb;
  v_actor_member uuid := app.current_staff_member_id();
  v_actor_type text := case when app.current_staff_member_id() is not null then 'staff' else 'system' end;
begin
  if tg_table_name = 'submission_attempts' then
    v_target_type := 'submission_attempt';
    if tg_op = 'INSERT' then
      v_action := 'submission.attempt_authorized';
    elsif old.evidence_purged_at is null and new.evidence_purged_at is not null then
      v_action := 'submission.evidence_purged';
    else
      if old.status is not distinct from new.status then
        return new;
      end if;
      v_action := 'submission.attempt_' || new.status;
    end if;

    v_metadata := jsonb_build_object(
      'application_id', new.application_id,
      'customer_id', new.customer_id,
      'job_id', new.job_id,
      'snapshot_id', new.snapshot_id,
      'integration_id', new.integration_id,
      'status', new.status,
      'previous_status', case when tg_op = 'UPDATE' then old.status else null end,
      'error_code', new.error_code,
      'evidence_purged_at', new.evidence_purged_at
    );
  else
    v_target_type := 'human_handoff';
    if tg_op = 'INSERT' then
      v_action := 'handoff.created';
    else
      if old.status is not distinct from new.status then
        return new;
      end if;
      v_action := 'handoff.' || new.status;
    end if;

    v_metadata := jsonb_build_object(
      'application_id', new.application_id,
      'customer_id', new.customer_id,
      'job_id', new.job_id,
      'handoff_type', new.handoff_type,
      'mode', new.mode,
      'status', new.status,
      'previous_status', case when tg_op = 'UPDATE' then old.status else null end
    );
  end if;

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
    v_target_type,
    new.id::text,
    v_metadata
  );

  return new;
end;
$$;

create or replace function public.submission_evidence_purge_due(
  p_limit integer default 100,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_ids uuid[];
  v_count integer := 0;
  v_at timestamptz := coalesce(p_now, now());
begin
  if p_limit is null or p_limit < 1 or p_limit > 1000 then
    raise exception 'retention_purge_limit_invalid';
  end if;

  select coalesce(array_agg(due.id), '{}'::uuid[])
  into v_ids
  from (
    select id
    from public.submission_attempts
    where evidence_purged_at is null
      and evidence_retention_until <= v_at
      and (evidence_hashes <> '{}'::jsonb or receipt_reference is not null)
    order by evidence_retention_until asc
    limit p_limit
    for update skip locked
  ) as due;

  if array_length(v_ids, 1) is null then
    return jsonb_build_object('ok', true, 'purged', 0);
  end if;

  perform set_config('app.evidence_retention_purge', 'on', true);

  update public.submission_attempts
  set evidence_hashes = '{}'::jsonb,
      receipt_reference = null,
      evidence_purged_at = v_at
  where id = any(v_ids);

  get diagnostics v_count = row_count;
  perform set_config('app.evidence_retention_purge', 'off', true);

  return jsonb_build_object('ok', true, 'purged', v_count);
end;
$$;

revoke all on function public.submission_attempts_guard_mutation() from public, anon, authenticated;
revoke all on function public.browser_automation_audit_trigger() from public, anon, authenticated;
revoke all on function public.submission_evidence_purge_due(integer, timestamptz)
  from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.submission_evidence_purge_due(integer, timestamptz)
      to service_role;
  end if;
end
$$;
