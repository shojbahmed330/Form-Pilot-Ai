-- Step 6 (local-safe): browser human-handoff sessions and submission
-- authorization/idempotency/evidence tables. No credential or OTP storage is
-- introduced; production Playwright/browser runtime remains deferred.
-- Hosted apply requires owner approval.

create or replace function public.application_snapshot_canonical_hash(p_snapshot_id uuid)
returns text
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select encode(
    sha256(
      convert_to(
        jsonb_build_object(
          'id', s.id,
          'application_id', s.application_id,
          'customer_id', s.customer_id,
          'snapshot_number', s.snapshot_number,
          'title', s.title,
          'destination_name', s.destination_name,
          'fields', s.fields
        )::text,
        'UTF8'
      )
    ),
    'hex'
  )
  from public.application_snapshots s
  where s.id = p_snapshot_id;
$$;

create table public.submission_attempts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null
    references public.organizations (id) on delete restrict,
  customer_id uuid not null
    references public.customer_identities (id) on delete restrict,
  application_id uuid not null,
  job_id uuid not null
    references public.automation_jobs (id) on delete restrict,
  snapshot_id uuid not null
    references public.application_snapshots (id) on delete restrict,
  snapshot_hash text not null check (snapshot_hash ~ '^[0-9a-f]{64}$'),
  integration_id uuid not null
    references public.site_integrations (id) on delete restrict,
  integration_revision_id uuid not null,
  approval_id uuid
    references public.application_customer_approvals (id) on delete restrict,
  idempotency_key text not null
    check (idempotency_key ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,119}$'),
  status text not null default 'authorized'
    check (
      status in (
        'pending_authorization',
        'authorized',
        'external_started',
        'submitted',
        'failed',
        'cancelled',
        'needs_review'
      )
    ),
  receipt_reference text
    check (receipt_reference is null or length(btrim(receipt_reference)) between 1 and 500),
  evidence_hashes jsonb not null default '{}'::jsonb
    check (
      jsonb_typeof(evidence_hashes) = 'object'
      and (
        evidence_hashes
          - 'receiptHash'
          - 'screenshotHashes'
          - 'pageUrlHash'
          - 'confirmationTextHash'
          - 'errorCode'
      ) = '{}'::jsonb
    ),
  error_code text
    check (error_code is null or error_code ~ '^[a-z][a-z0-9_]{0,63}$'),
  authorized_at timestamptz not null default now(),
  external_started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint submission_attempts_application_fk
    foreign key (customer_id, application_id)
    references public.applications (customer_id, id)
    on delete restrict,
  constraint submission_attempts_revision_fk
    foreign key (integration_revision_id, integration_id)
    references public.site_integration_revisions (id, integration_id)
    on delete restrict,
  constraint submission_attempts_tenant_idempotency_key
    unique (tenant_id, idempotency_key)
);

comment on table public.submission_attempts is
  'Submission authorization/idempotency/evidence records. Evidence is hashes/refs only; never raw screenshots, document content, credentials, or OTPs.';

create unique index submission_attempts_one_active_per_snapshot_idx
  on public.submission_attempts (application_id, snapshot_id, integration_id)
  where status in ('pending_authorization', 'authorized', 'external_started', 'submitted', 'needs_review');

create index submission_attempts_job_idx
  on public.submission_attempts (job_id, created_at desc);

create table public.human_handoff_sessions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null
    references public.organizations (id) on delete restrict,
  customer_id uuid not null
    references public.customer_identities (id) on delete restrict,
  application_id uuid not null,
  job_id uuid not null
    references public.automation_jobs (id) on delete restrict,
  handoff_type text not null
    check (
      handoff_type in (
        'captcha',
        'otp_mfa',
        'login_required',
        'account_creation',
        'payment',
        'identity_verification',
        'terms_acceptance',
        'selector_drift',
        'unexpected_field',
        'manual_fallback'
      )
    ),
  mode text not null default 'assisted_kiosk'
    check (mode in ('assisted_kiosk', 'remote_handoff')),
  status text not null default 'pending'
    check (status in ('pending', 'in_progress', 'completed', 'cancelled', 'expired')),
  reason text not null check (length(btrim(reason)) between 1 and 500),
  instructions text
    check (instructions is null or length(btrim(instructions)) between 1 and 500),
  expires_at timestamptz not null,
  completed_at timestamptz,
  completed_by_type text
    check (completed_by_type is null or completed_by_type in ('customer', 'staff', 'system')),
  completed_by_member_id uuid
    references public.organization_members (id) on delete set null,
  completed_by_customer_user_id uuid,
  evidence_hash text
    check (evidence_hash is null or evidence_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint human_handoff_sessions_application_fk
    foreign key (customer_id, application_id)
    references public.applications (customer_id, id)
    on delete restrict,
  constraint human_handoff_sessions_expiry_order
    check (expires_at > created_at),
  constraint human_handoff_sessions_completed_shape
    check (
      (status = 'completed' and completed_at is not null)
      or (status <> 'completed' and completed_at is null)
    )
);

comment on table public.human_handoff_sessions is
  'Human handoff pauses for CAPTCHA/OTP/MFA/login/payment/identity/terms/drift. Never stores passwords, OTPs, or session secrets.';

create index human_handoff_sessions_job_idx
  on public.human_handoff_sessions (job_id, created_at desc);
create index human_handoff_sessions_customer_idx
  on public.human_handoff_sessions (customer_id, status, expires_at);

create trigger submission_attempts_set_updated_at
before update on public.submission_attempts
for each row execute function public.set_updated_at();

create trigger human_handoff_sessions_set_updated_at
before update on public.human_handoff_sessions
for each row execute function public.set_updated_at();

create or replace function public.submission_attempts_guard_mutation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'submission_attempt_immutable';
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

create trigger submission_attempts_guard
before update or delete on public.submission_attempts
for each row execute function public.submission_attempts_guard_mutation();

create or replace function public.human_handoff_sessions_guard_mutation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'human_handoff_immutable';
  end if;

  if old.status in ('completed', 'cancelled', 'expired') then
    raise exception 'human_handoff_immutable';
  end if;

  if new.id is distinct from old.id
     or new.tenant_id is distinct from old.tenant_id
     or new.customer_id is distinct from old.customer_id
     or new.application_id is distinct from old.application_id
     or new.job_id is distinct from old.job_id
     or new.handoff_type is distinct from old.handoff_type
     or new.mode is distinct from old.mode
     or new.reason is distinct from old.reason
     or new.instructions is distinct from old.instructions
     or new.expires_at is distinct from old.expires_at
     or new.created_at is distinct from old.created_at then
    raise exception 'human_handoff_immutable';
  end if;

  if new.status is distinct from old.status and not (
    (old.status = 'pending' and new.status in ('in_progress', 'completed', 'cancelled', 'expired'))
    or (old.status = 'in_progress' and new.status in ('completed', 'cancelled', 'expired'))
  ) then
    raise exception 'human_handoff_invalid_transition';
  end if;

  if new.status = 'completed' and new.completed_at is null then
    raise exception 'human_handoff_completed_at_required';
  end if;

  return new;
end;
$$;

create trigger human_handoff_sessions_guard
before update or delete on public.human_handoff_sessions
for each row execute function public.human_handoff_sessions_guard_mutation();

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
      'error_code', new.error_code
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

create trigger submission_attempts_audit
after insert or update on public.submission_attempts
for each row execute function public.browser_automation_audit_trigger();

create trigger human_handoff_sessions_audit
after insert or update on public.human_handoff_sessions
for each row execute function public.browser_automation_audit_trigger();

revoke all on function public.application_snapshot_canonical_hash(uuid)
  from public, anon, authenticated;
revoke all on function public.submission_attempts_guard_mutation()
  from public, anon, authenticated;
revoke all on function public.human_handoff_sessions_guard_mutation()
  from public, anon, authenticated;
revoke all on function public.browser_automation_audit_trigger()
  from public, anon, authenticated;

alter table public.submission_attempts enable row level security;
alter table public.human_handoff_sessions enable row level security;

create policy submission_attempts_staff_select
on public.submission_attempts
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
        and ca.customer_id = submission_attempts.customer_id
        and ca.member_id = app.current_staff_member_id()
    )
  )
  and public.staff_has_customer_grant(submission_attempts.customer_id, 'applications.manage')
);

create policy human_handoff_sessions_staff_select
on public.human_handoff_sessions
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
        and ca.customer_id = human_handoff_sessions.customer_id
        and ca.member_id = app.current_staff_member_id()
    )
  )
  and public.staff_has_customer_grant(human_handoff_sessions.customer_id, 'applications.manage')
);

create policy human_handoff_sessions_customer_select
on public.human_handoff_sessions
for select
to authenticated
using (
  app.current_role() = 'customer'
  and customer_id = app.current_customer_id()
  and not public.customer_deletion_is_pending(customer_id)
);

revoke all on public.submission_attempts from public, anon, authenticated;
revoke all on public.human_handoff_sessions from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant select on public.submission_attempts to authenticated;
    grant select on public.human_handoff_sessions to authenticated;
  end if;

  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all privileges on public.submission_attempts to service_role;
    grant all privileges on public.human_handoff_sessions to service_role;
    grant execute on function public.application_snapshot_canonical_hash(uuid) to service_role;
  end if;
end
$$;
