-- Step 7 (local-safe): standing customer submission authorization (OD-01).
-- Default live submission remains exact-snapshot approval-gated. A customer
-- may grant a scoped standing authorization for standard-risk sites; it is
-- bounded by tenant/customer/application/site/policy version/expiry and can be
-- revoked. High-risk sites always require exact-snapshot approval.

create table public.application_submit_authorizations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null
    references public.organizations (id) on delete restrict,
  customer_id uuid not null
    references public.customer_identities (id) on delete restrict,
  application_id uuid not null,
  integration_id uuid not null
    references public.site_integrations (id) on delete restrict,
  policy_mode text not null default 'standing_authorization'
    check (policy_mode in ('standing_authorization', 'full_autopilot')),
  policy_version text not null
    check (length(btrim(policy_version)) between 1 and 120),
  status text not null default 'active'
    check (status in ('active', 'revoked', 'expired')),
  granted_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint application_submit_authorizations_application_fk
    foreign key (customer_id, application_id)
    references public.applications (customer_id, id)
    on delete restrict,
  constraint application_submit_authorizations_expiry_order
    check (expires_at > granted_at),
  constraint application_submit_authorizations_revoked_shape
    check (
      (status = 'revoked' and revoked_at is not null)
      or (status <> 'revoked' and revoked_at is null)
    )
);

comment on table public.application_submit_authorizations is
  'Customer-granted standing submission authorizations for standard-risk sites. Never allows high-risk unattended submission; revocable and time-bound.';

create unique index application_submit_authorizations_one_active_idx
  on public.application_submit_authorizations (application_id, integration_id)
  where status = 'active';

create index application_submit_authorizations_customer_idx
  on public.application_submit_authorizations (customer_id, status, expires_at);

create trigger application_submit_authorizations_set_updated_at
before update on public.application_submit_authorizations
for each row execute function public.set_updated_at();

create or replace function public.application_submit_authorizations_guard_mutation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'submit_authorization_immutable';
  end if;

  if old.status <> 'active' then
    raise exception 'submit_authorization_immutable';
  end if;

  if new.id is distinct from old.id
     or new.tenant_id is distinct from old.tenant_id
     or new.customer_id is distinct from old.customer_id
     or new.application_id is distinct from old.application_id
     or new.integration_id is distinct from old.integration_id
     or new.policy_mode is distinct from old.policy_mode
     or new.policy_version is distinct from old.policy_version
     or new.granted_at is distinct from old.granted_at
     or new.expires_at is distinct from old.expires_at
     or new.created_at is distinct from old.created_at then
    raise exception 'submit_authorization_immutable';
  end if;

  if new.status is distinct from old.status
     and new.status not in ('revoked', 'expired') then
    raise exception 'submit_authorization_invalid_transition';
  end if;

  if new.status = 'revoked' and new.revoked_at is null then
    raise exception 'submit_authorization_revoked_at_required';
  end if;

  return new;
end;
$$;

create trigger application_submit_authorizations_guard
before update or delete on public.application_submit_authorizations
for each row execute function public.application_submit_authorizations_guard_mutation();

create or replace function public.application_submit_authorizations_audit_trigger()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_action text;
  v_metadata jsonb;
  v_actor_member uuid := app.current_staff_member_id();
  v_actor_type text := case
    when app.current_staff_member_id() is not null then 'staff'
    when app.current_customer_id() is not null then 'customer'
    else 'system'
  end;
begin
  if tg_op = 'INSERT' then
    v_action := 'submit_authorization.granted';
  elsif old.status is not distinct from new.status then
    return new;
  else
    v_action := 'submit_authorization.' || new.status;
  end if;

  v_metadata := jsonb_build_object(
    'application_id', new.application_id,
    'customer_id', new.customer_id,
    'integration_id', new.integration_id,
    'policy_mode', new.policy_mode,
    'policy_version', new.policy_version,
    'status', new.status,
    'expires_at', new.expires_at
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
    'submit_authorization',
    new.id::text,
    v_metadata
  );

  return new;
end;
$$;

create trigger application_submit_authorizations_audit
after insert or update on public.application_submit_authorizations
for each row execute function public.application_submit_authorizations_audit_trigger();

create or replace function public.customer_grant_submit_authorization(
  p_application_id uuid,
  p_integration_id uuid,
  p_policy_version text,
  p_expires_at timestamptz,
  p_policy_mode text default 'standing_authorization'
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_customer_id uuid := app.current_customer_id();
  v_version text := nullif(btrim(p_policy_version), '');
  v_tenant_id uuid;
  v_risk text;
  v_consent jsonb;
  v_row public.application_submit_authorizations;
begin
  if v_customer_id is null or app.current_role() <> 'customer' then
    raise exception 'customer_auth_required';
  end if;

  if public.customer_deletion_is_pending(v_customer_id) then
    raise exception 'customer_deletion_pending';
  end if;

  if p_policy_mode is null or p_policy_mode <> 'standing_authorization' then
    raise exception 'submit_authorization_mode_invalid';
  end if;

  if v_version is null or length(v_version) > 120 then
    raise exception 'submit_authorization_policy_invalid';
  end if;

  if p_expires_at is null
     or p_expires_at <= now()
     or p_expires_at > now() + interval '365 days' then
    raise exception 'submit_authorization_expiry_invalid';
  end if;

  select a.tenant_id into v_tenant_id
  from public.applications a
  where a.id = p_application_id
    and a.customer_id = v_customer_id;

  if v_tenant_id is null then
    raise exception 'submit_authorization_application_invalid';
  end if;

  select si.risk_tier into v_risk
  from public.site_integrations si
  where si.id = p_integration_id;

  if v_risk is null then
    raise exception 'submit_authorization_integration_invalid';
  end if;

  if v_risk = 'high' then
    raise exception 'high_risk_requires_exact_approval';
  end if;

  v_consent := public.consent_check(
    v_tenant_id,
    v_customer_id,
    'external_submission',
    null,
    now()
  );

  if not coalesce((v_consent ->> 'allowed')::boolean, false) then
    raise exception 'external_submission_consent_required';
  end if;

  update public.application_submit_authorizations
  set status = 'revoked',
      revoked_at = now()
  where application_id = p_application_id
    and integration_id = p_integration_id
    and status = 'active';

  insert into public.application_submit_authorizations (
    tenant_id,
    customer_id,
    application_id,
    integration_id,
    policy_mode,
    policy_version,
    status,
    granted_at,
    expires_at
  )
  values (
    v_tenant_id,
    v_customer_id,
    p_application_id,
    p_integration_id,
    'standing_authorization',
    v_version,
    'active',
    now(),
    p_expires_at
  )
  returning * into v_row;

  return to_jsonb(v_row);
end;
$$;

create or replace function public.customer_revoke_submit_authorization(
  p_authorization_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_customer_id uuid := app.current_customer_id();
  v_row public.application_submit_authorizations;
begin
  if v_customer_id is null or app.current_role() <> 'customer' then
    raise exception 'customer_auth_required';
  end if;

  if public.customer_deletion_is_pending(v_customer_id) then
    raise exception 'customer_deletion_pending';
  end if;

  select * into v_row
  from public.application_submit_authorizations
  where id = p_authorization_id
    and customer_id = v_customer_id
  for update;

  if v_row.id is null then
    raise exception 'submit_authorization_not_found';
  end if;

  if v_row.status <> 'active' then
    raise exception 'submit_authorization_not_active';
  end if;

  update public.application_submit_authorizations
  set status = 'revoked',
      revoked_at = now()
  where id = v_row.id
  returning * into v_row;

  return to_jsonb(v_row);
end;
$$;

create or replace function public.submit_authorization_expire_due(
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_count integer;
begin
  update public.application_submit_authorizations
  set status = 'expired'
  where status = 'active'
    and expires_at <= coalesce(p_now, now());

  get diagnostics v_count = row_count;
  return jsonb_build_object('ok', true, 'expired', v_count);
end;
$$;

alter table public.application_submit_authorizations enable row level security;

create policy application_submit_authorizations_customer_select
on public.application_submit_authorizations
for select
to authenticated
using (
  app.current_role() = 'customer'
  and customer_id = app.current_customer_id()
  and not public.customer_deletion_is_pending(customer_id)
);

create policy application_submit_authorizations_staff_select
on public.application_submit_authorizations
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
        and ca.customer_id = application_submit_authorizations.customer_id
        and ca.member_id = app.current_staff_member_id()
    )
  )
  and public.staff_has_customer_grant(application_submit_authorizations.customer_id, 'applications.manage')
);

-- Link submission attempts to standing authorization when used.
alter table public.submission_attempts
  add column if not exists authorization_id uuid;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'submission_attempts_authorization_fk'
      and conrelid = 'public.submission_attempts'::regclass
  ) then
    alter table public.submission_attempts
      add constraint submission_attempts_authorization_fk
      foreign key (authorization_id)
      references public.application_submit_authorizations (id)
      on delete restrict;
  end if;
end
$$;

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
       or new.authorization_id is distinct from old.authorization_id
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
     or new.authorization_id is distinct from old.authorization_id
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

create or replace function public.submission_attempt_authorize_impl(
  p_tenant_id uuid,
  p_customer_id uuid,
  p_application_id uuid,
  p_job_id uuid,
  p_snapshot_id uuid,
  p_snapshot_hash text,
  p_integration_id uuid,
  p_integration_revision_id uuid,
  p_idempotency_key text,
  p_approval_id uuid,
  p_policy_mode text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_key text := nullif(btrim(p_idempotency_key), '');
  v_snapshot record;
  v_snapshot_hash text;
  v_gate jsonb;
  v_consent jsonb;
  v_existing_key public.submission_attempts;
  v_active public.submission_attempts;
  v_attempt_id uuid;
  v_risk text;
  v_auth public.application_submit_authorizations;
  v_auth_id uuid;
  v_mode text := coalesce(nullif(btrim(p_policy_mode), ''), 'exact_snapshot_approval');
begin
  if v_key is null or v_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,119}$' then
    return jsonb_build_object('allowed', false, 'reason', 'invalid_idempotency_key');
  end if;

  if v_mode not in ('exact_snapshot_approval', 'standing_authorization', 'full_autopilot') then
    return jsonb_build_object('allowed', false, 'reason', 'approval_required');
  end if;

  if p_tenant_id is null
     or p_customer_id is null
     or p_application_id is null
     or p_job_id is null
     or p_snapshot_id is null
     or p_integration_id is null
     or p_integration_revision_id is null then
    return jsonb_build_object('allowed', false, 'reason', 'snapshot_not_found');
  end if;

  select s.id, a.tenant_id
  into v_snapshot
  from public.application_snapshots s
  join public.applications a
    on a.id = s.application_id
   and a.customer_id = s.customer_id
  where s.id = p_snapshot_id
    and s.application_id = p_application_id
    and s.customer_id = p_customer_id
    and a.tenant_id = p_tenant_id;

  if v_snapshot.id is null then
    return jsonb_build_object('allowed', false, 'reason', 'snapshot_not_found');
  end if;

  v_snapshot_hash := public.application_snapshot_canonical_hash(p_snapshot_id);
  if p_snapshot_hash is null or lower(btrim(p_snapshot_hash)) <> v_snapshot_hash then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'snapshot_hash_mismatch',
      'expected_snapshot_hash', v_snapshot_hash
    );
  end if;

  if not exists (
    select 1 from public.automation_jobs j
    where j.id = p_job_id
      and j.tenant_id = p_tenant_id
      and j.customer_id = p_customer_id
      and j.application_id = p_application_id
  ) then
    return jsonb_build_object('allowed', false, 'reason', 'job_not_found');
  end if;

  v_gate := public.site_integration_authorize_execution(
    p_integration_id,
    p_tenant_id,
    p_integration_revision_id
  );

  if not coalesce((v_gate ->> 'allowed')::boolean, false) then
    return v_gate || jsonb_build_object('allowed', false);
  end if;

  v_consent := public.consent_check(
    p_tenant_id,
    p_customer_id,
    'external_submission',
    null,
    now()
  );

  if not coalesce((v_consent ->> 'allowed')::boolean, false) then
    return jsonb_build_object('allowed', false, 'reason', 'external_submission_consent_required');
  end if;

  select si.risk_tier into v_risk
  from public.site_integrations si
  where si.id = p_integration_id;

  if coalesce((v_gate ->> 'requires_approval')::boolean, false) then
    if v_mode = 'standing_authorization' then
      if coalesce(v_risk, 'standard') = 'high' then
        return jsonb_build_object('allowed', false, 'reason', 'approval_required');
      end if;

      select * into v_auth
      from public.application_submit_authorizations a
      where a.tenant_id = p_tenant_id
        and a.customer_id = p_customer_id
        and a.application_id = p_application_id
        and a.integration_id = p_integration_id
        and a.policy_mode = 'standing_authorization'
        and a.status = 'active'
        and a.revoked_at is null
        and a.expires_at > now()
      order by a.granted_at desc
      limit 1;

      if v_auth.id is null then
        return jsonb_build_object('allowed', false, 'reason', 'approval_required');
      end if;

      v_auth_id := v_auth.id;
    else
      if p_approval_id is null or not exists (
        select 1
        from public.application_customer_approvals ca
        where ca.id = p_approval_id
          and ca.application_id = p_application_id
          and ca.customer_id = p_customer_id
          and ca.snapshot_id = p_snapshot_id
          and ca.decision = 'approved'
      ) then
        return jsonb_build_object('allowed', false, 'reason', 'approval_required');
      end if;
    end if;
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(
      p_application_id::text || ':' || p_snapshot_id::text || ':' || p_integration_id::text,
      0
    )
  );

  select * into v_existing_key
  from public.submission_attempts
  where tenant_id = p_tenant_id
    and idempotency_key = v_key
  for update;

  if v_existing_key.id is not null then
    if v_existing_key.customer_id = p_customer_id
       and v_existing_key.application_id = p_application_id
       and v_existing_key.job_id = p_job_id
       and v_existing_key.snapshot_id = p_snapshot_id
       and v_existing_key.integration_id = p_integration_id
       and v_existing_key.integration_revision_id = p_integration_revision_id then
      if v_existing_key.status = 'authorized' then
        return jsonb_build_object(
          'allowed', true,
          'reason', 'allowed',
          'resume', true,
          'attempt_id', v_existing_key.id,
          'status', v_existing_key.status,
          'snapshot_hash', v_existing_key.snapshot_hash,
          'authorization_id', v_existing_key.authorization_id
        );
      end if;

      return jsonb_build_object(
        'allowed', false,
        'reason', 'duplicate_submission',
        'attempt_id', v_existing_key.id,
        'attempt_status', v_existing_key.status
      );
    end if;

    return jsonb_build_object('allowed', false, 'reason', 'idempotency_conflict');
  end if;

  select * into v_active
  from public.submission_attempts
  where application_id = p_application_id
    and snapshot_id = p_snapshot_id
    and integration_id = p_integration_id
    and status in (
      'pending_authorization',
      'authorized',
      'external_started',
      'submitted',
      'needs_review'
    )
  order by created_at desc
  limit 1
  for update;

  if v_active.id is not null then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'duplicate_submission',
      'attempt_id', v_active.id,
      'attempt_status', v_active.status
    );
  end if;

  insert into public.submission_attempts (
    tenant_id,
    customer_id,
    application_id,
    job_id,
    snapshot_id,
    snapshot_hash,
    integration_id,
    integration_revision_id,
    approval_id,
    authorization_id,
    idempotency_key,
    status,
    authorized_at
  )
  values (
    p_tenant_id,
    p_customer_id,
    p_application_id,
    p_job_id,
    p_snapshot_id,
    v_snapshot_hash,
    p_integration_id,
    p_integration_revision_id,
    p_approval_id,
    v_auth_id,
    v_key,
    'authorized',
    now()
  )
  returning id into v_attempt_id;

  return jsonb_build_object(
    'allowed', true,
    'reason', 'allowed',
    'resume', false,
    'attempt_id', v_attempt_id,
    'status', 'authorized',
    'snapshot_hash', v_snapshot_hash,
    'authorization_id', v_auth_id
  );
end;
$$;

create or replace function public.submission_attempt_authorize(
  p_tenant_id uuid,
  p_customer_id uuid,
  p_application_id uuid,
  p_job_id uuid,
  p_snapshot_id uuid,
  p_snapshot_hash text,
  p_integration_id uuid,
  p_integration_revision_id uuid,
  p_idempotency_key text,
  p_approval_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  return public.submission_attempt_authorize_impl(
    p_tenant_id,
    p_customer_id,
    p_application_id,
    p_job_id,
    p_snapshot_id,
    p_snapshot_hash,
    p_integration_id,
    p_integration_revision_id,
    p_idempotency_key,
    p_approval_id,
    'exact_snapshot_approval'
  );
end;
$$;

create or replace function public.submission_attempt_authorize_with_policy(
  p_tenant_id uuid,
  p_customer_id uuid,
  p_application_id uuid,
  p_job_id uuid,
  p_snapshot_id uuid,
  p_snapshot_hash text,
  p_integration_id uuid,
  p_integration_revision_id uuid,
  p_idempotency_key text,
  p_policy_mode text,
  p_approval_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  return public.submission_attempt_authorize_impl(
    p_tenant_id,
    p_customer_id,
    p_application_id,
    p_job_id,
    p_snapshot_id,
    p_snapshot_hash,
    p_integration_id,
    p_integration_revision_id,
    p_idempotency_key,
    p_approval_id,
    p_policy_mode
  );
end;
$$;

create or replace function public.submission_attempt_mark_external_started(p_attempt_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_attempt public.submission_attempts;
  v_gate jsonb;
  v_consent jsonb;
  v_auth public.application_submit_authorizations;
  v_risk text;
begin
  select * into v_attempt
  from public.submission_attempts
  where id = p_attempt_id
  for update;

  if v_attempt.id is null then
    raise exception 'submission_attempt_not_found';
  end if;

  if v_attempt.status <> 'authorized' then
    raise exception 'submission_attempt_invalid_transition';
  end if;

  -- Revalidate immediately before external dispatch (revocation/kill-switch race).
  v_consent := public.consent_check(
    v_attempt.tenant_id,
    v_attempt.customer_id,
    'external_submission',
    null,
    now()
  );

  if not coalesce((v_consent ->> 'allowed')::boolean, false) then
    raise exception 'external_submission_consent_required';
  end if;

  v_gate := public.site_integration_authorize_execution(
    v_attempt.integration_id,
    v_attempt.tenant_id,
    v_attempt.integration_revision_id
  );

  if not coalesce((v_gate ->> 'allowed')::boolean, false) then
    raise exception 'site_integration_authorization_failed';
  end if;

  if v_attempt.authorization_id is not null then
    select * into v_auth
    from public.application_submit_authorizations
    where id = v_attempt.authorization_id
    for share;

    if v_auth.id is null
       or v_auth.status <> 'active'
       or v_auth.revoked_at is not null
       or v_auth.expires_at <= now()
       or v_auth.customer_id <> v_attempt.customer_id
       or v_auth.application_id <> v_attempt.application_id
       or v_auth.integration_id <> v_attempt.integration_id then
      raise exception 'submit_authorization_revoked';
    end if;

    select si.risk_tier into v_risk
    from public.site_integrations si
    where si.id = v_attempt.integration_id;

    if coalesce(v_risk, 'standard') = 'high' then
      raise exception 'approval_required';
    end if;
  elsif coalesce((v_gate ->> 'requires_approval')::boolean, false) then
    if v_attempt.approval_id is null or not exists (
      select 1
      from public.application_customer_approvals ca
      where ca.id = v_attempt.approval_id
        and ca.application_id = v_attempt.application_id
        and ca.customer_id = v_attempt.customer_id
        and ca.snapshot_id = v_attempt.snapshot_id
        and ca.decision = 'approved'
    ) then
      raise exception 'approval_required';
    end if;
  end if;

  update public.submission_attempts
  set status = 'external_started',
      external_started_at = now()
  where id = p_attempt_id
  returning * into v_attempt;

  return to_jsonb(v_attempt);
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
      'approval_id', new.approval_id,
      'authorization_id', new.authorization_id,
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

revoke all on function public.application_submit_authorizations_guard_mutation()
  from public, anon, authenticated;
revoke all on function public.application_submit_authorizations_audit_trigger()
  from public, anon, authenticated;
revoke all on function public.submission_attempts_guard_mutation()
  from public, anon, authenticated;
revoke all on function public.browser_automation_audit_trigger()
  from public, anon, authenticated;
revoke all on function public.submission_attempt_mark_external_started(uuid)
  from public, anon, authenticated;
revoke all on function public.submission_attempt_authorize_impl(
  uuid, uuid, uuid, uuid, uuid, text, uuid, uuid, text, uuid, text
) from public, anon, authenticated, service_role;
revoke all on function public.submission_attempt_authorize(
  uuid, uuid, uuid, uuid, uuid, text, uuid, uuid, text, uuid
) from public, anon, authenticated;
revoke all on function public.submission_attempt_authorize_with_policy(
  uuid, uuid, uuid, uuid, uuid, text, uuid, uuid, text, text, uuid
) from public, anon, authenticated;
revoke all on function public.customer_grant_submit_authorization(
  uuid, uuid, text, timestamptz, text
) from public, anon, authenticated;
revoke all on function public.customer_revoke_submit_authorization(uuid)
  from public, anon, authenticated;
revoke all on function public.submit_authorization_expire_due(timestamptz)
  from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.customer_grant_submit_authorization(
      uuid, uuid, text, timestamptz, text
    ) to authenticated;
    grant execute on function public.customer_revoke_submit_authorization(uuid)
      to authenticated;
  end if;

  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.submission_attempt_mark_external_started(uuid)
      to service_role;
    grant execute on function public.submission_attempt_authorize(
      uuid, uuid, uuid, uuid, uuid, text, uuid, uuid, text, uuid
    ) to service_role;
    grant execute on function public.submission_attempt_authorize_with_policy(
      uuid, uuid, uuid, uuid, uuid, text, uuid, uuid, text, text, uuid
    ) to service_role;
    grant execute on function public.submit_authorization_expire_due(timestamptz)
      to service_role;
  end if;
end
$$;
