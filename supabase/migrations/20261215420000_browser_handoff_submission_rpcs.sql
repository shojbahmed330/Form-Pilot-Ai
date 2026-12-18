-- Step 6 (local-safe): trusted submission authorization, handoff, and
-- result-recording RPCs. No credentials/OTPs/session secrets are accepted or
-- stored; production browser runtime/tooling approval remains pending.

create or replace function public.browser_validate_submission_evidence(p_evidence jsonb)
returns void
language plpgsql
immutable
set search_path = pg_catalog, public
as $$
declare
  v_item jsonb;
  v_value text;
begin
  if p_evidence is null or jsonb_typeof(p_evidence) <> 'object' then
    raise exception 'submission_evidence_invalid';
  end if;

  if (
    p_evidence
      - 'receiptHash'
      - 'screenshotHashes'
      - 'pageUrlHash'
      - 'confirmationTextHash'
      - 'errorCode'
  ) <> '{}'::jsonb then
    raise exception 'submission_evidence_invalid';
  end if;

  foreach v_value in array array['receiptHash', 'pageUrlHash', 'confirmationTextHash'] loop
    if p_evidence ? v_value then
      if jsonb_typeof(p_evidence -> v_value) <> 'string'
         or (p_evidence ->> v_value) !~ '^[0-9a-f]{64}$' then
        raise exception 'submission_evidence_invalid';
      end if;
    end if;
  end loop;

  if p_evidence ? 'screenshotHashes' then
    if jsonb_typeof(p_evidence -> 'screenshotHashes') <> 'array'
       or jsonb_array_length(p_evidence -> 'screenshotHashes') > 10 then
      raise exception 'submission_evidence_invalid';
    end if;

    for v_item in select value from jsonb_array_elements(p_evidence -> 'screenshotHashes') loop
      if jsonb_typeof(v_item) <> 'string'
         or (v_item #>> '{}') !~ '^[0-9a-f]{64}$' then
        raise exception 'submission_evidence_invalid';
      end if;
    end loop;
  end if;

  if p_evidence ? 'errorCode' then
    if jsonb_typeof(p_evidence -> 'errorCode') <> 'string'
       or (p_evidence ->> 'errorCode') !~ '^[a-z][a-z0-9_]{0,63}$' then
      raise exception 'submission_evidence_invalid';
    end if;
  end if;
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
declare
  v_key text := nullif(btrim(p_idempotency_key), '');
  v_snapshot record;
  v_snapshot_hash text;
  v_gate jsonb;
  v_consent jsonb;
  v_existing_key public.submission_attempts;
  v_active public.submission_attempts;
  v_attempt_id uuid;
begin
  if v_key is null or v_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,119}$' then
    return jsonb_build_object('allowed', false, 'reason', 'invalid_idempotency_key');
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

  if coalesce((v_gate ->> 'requires_approval')::boolean, false) then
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
          'snapshot_hash', v_existing_key.snapshot_hash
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
    'snapshot_hash', v_snapshot_hash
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

  update public.submission_attempts
  set status = 'external_started',
      external_started_at = now()
  where id = p_attempt_id
  returning * into v_attempt;

  return to_jsonb(v_attempt);
end;
$$;

create or replace function public.submission_attempt_record_result(
  p_attempt_id uuid,
  p_status text,
  p_receipt_reference text default null,
  p_evidence_hashes jsonb default '{}'::jsonb,
  p_error_code text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_attempt public.submission_attempts;
  v_receipt text := nullif(btrim(p_receipt_reference), '');
  v_error text := nullif(btrim(p_error_code), '');
  v_evidence jsonb := coalesce(p_evidence_hashes, '{}'::jsonb);
begin
  if p_status is null
     or p_status not in ('submitted', 'failed', 'cancelled', 'needs_review') then
    raise exception 'submission_result_invalid';
  end if;

  perform public.browser_validate_submission_evidence(v_evidence);

  if v_receipt is not null and length(v_receipt) > 500 then
    raise exception 'submission_result_invalid';
  end if;

  if v_error is not null and v_error !~ '^[a-z][a-z0-9_]{0,63}$' then
    raise exception 'submission_result_invalid';
  end if;

  select * into v_attempt
  from public.submission_attempts
  where id = p_attempt_id
  for update;

  if v_attempt.id is null then
    raise exception 'submission_attempt_not_found';
  end if;

  if p_status = 'submitted' then
    if v_attempt.status not in ('external_started', 'needs_review') then
      raise exception 'submission_attempt_invalid_transition';
    end if;
    if v_receipt is null then
      raise exception 'submission_receipt_required';
    end if;
  elsif p_status = 'needs_review' then
    if v_attempt.status <> 'external_started' then
      raise exception 'submission_attempt_invalid_transition';
    end if;
  elsif p_status = 'failed' then
    if v_attempt.status not in ('authorized', 'external_started', 'needs_review') then
      raise exception 'submission_attempt_invalid_transition';
    end if;
  elsif p_status = 'cancelled' then
    if v_attempt.status <> 'authorized' then
      raise exception 'submission_attempt_invalid_transition';
    end if;
  end if;

  update public.submission_attempts
  set status = p_status,
      receipt_reference = coalesce(v_receipt, receipt_reference),
      evidence_hashes = v_evidence,
      error_code = coalesce(v_error, error_code),
      finished_at = case
        when p_status in ('submitted', 'failed', 'cancelled') then now()
        else finished_at
      end
  where id = p_attempt_id
  returning * into v_attempt;

  return to_jsonb(v_attempt);
end;
$$;

create or replace function public.human_handoff_create(
  p_tenant_id uuid,
  p_customer_id uuid,
  p_application_id uuid,
  p_job_id uuid,
  p_handoff_type text,
  p_reason text,
  p_mode text default 'assisted_kiosk',
  p_instructions text default null,
  p_expires_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_reason text := nullif(btrim(p_reason), '');
  v_instructions text := nullif(btrim(p_instructions), '');
  v_expires_at timestamptz := coalesce(p_expires_at, now() + interval '15 minutes');
  v_handoff_id uuid;
  v_handoff public.human_handoff_sessions;
begin
  if p_handoff_type is null or p_handoff_type not in (
    'captcha', 'otp_mfa', 'login_required', 'account_creation', 'payment',
    'identity_verification', 'terms_acceptance', 'selector_drift',
    'unexpected_field', 'manual_fallback'
  ) then
    raise exception 'human_handoff_type_invalid';
  end if;

  if p_mode is null or p_mode not in ('assisted_kiosk', 'remote_handoff') then
    raise exception 'human_handoff_mode_invalid';
  end if;

  if v_reason is null or length(v_reason) > 500 then
    raise exception 'human_handoff_reason_invalid';
  end if;

  if v_instructions is not null and length(v_instructions) > 500 then
    raise exception 'human_handoff_instructions_invalid';
  end if;

  if v_expires_at <= now() or v_expires_at > now() + interval '24 hours' then
    raise exception 'human_handoff_expiry_invalid';
  end if;

  if not exists (
    select 1
    from public.automation_jobs j
    where j.id = p_job_id
      and j.tenant_id = p_tenant_id
      and j.customer_id = p_customer_id
      and j.application_id = p_application_id
      and j.status not in ('submitted', 'cancelled')
  ) then
    raise exception 'human_handoff_job_invalid';
  end if;

  insert into public.human_handoff_sessions (
    tenant_id,
    customer_id,
    application_id,
    job_id,
    handoff_type,
    mode,
    status,
    reason,
    instructions,
    expires_at
  )
  values (
    p_tenant_id,
    p_customer_id,
    p_application_id,
    p_job_id,
    p_handoff_type,
    p_mode,
    'pending',
    v_reason,
    v_instructions,
    v_expires_at
  )
  returning * into v_handoff;

  return to_jsonb(v_handoff);
end;
$$;

create or replace function public.human_handoff_complete(
  p_handoff_id uuid,
  p_completion_type text default 'system',
  p_actor_member_id uuid default null,
  p_customer_user_id uuid default null,
  p_evidence_hash text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_handoff public.human_handoff_sessions;
  v_evidence text := lower(nullif(btrim(p_evidence_hash), ''));
begin
  if p_completion_type is null
     or p_completion_type not in ('customer', 'staff', 'system') then
    raise exception 'human_handoff_completion_invalid';
  end if;

  if v_evidence is not null and v_evidence !~ '^[0-9a-f]{64}$' then
    raise exception 'human_handoff_completion_invalid';
  end if;

  select * into v_handoff
  from public.human_handoff_sessions
  where id = p_handoff_id
  for update;

  if v_handoff.id is null then
    raise exception 'human_handoff_not_found';
  end if;

  if v_handoff.status not in ('pending', 'in_progress') then
    raise exception 'human_handoff_not_active';
  end if;

  if v_handoff.expires_at <= now() then
    raise exception 'human_handoff_expired';
  end if;

  update public.human_handoff_sessions
  set status = 'completed',
      completed_at = now(),
      completed_by_type = p_completion_type,
      completed_by_member_id = p_actor_member_id,
      completed_by_customer_user_id = p_customer_user_id,
      evidence_hash = v_evidence
  where id = p_handoff_id
  returning * into v_handoff;

  return to_jsonb(v_handoff);
end;
$$;

create or replace function public.human_handoff_cancel(p_handoff_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_handoff public.human_handoff_sessions;
begin
  select * into v_handoff
  from public.human_handoff_sessions
  where id = p_handoff_id
  for update;

  if v_handoff.id is null then
    raise exception 'human_handoff_not_found';
  end if;

  if v_handoff.status not in ('pending', 'in_progress') then
    raise exception 'human_handoff_not_active';
  end if;

  update public.human_handoff_sessions
  set status = 'cancelled'
  where id = p_handoff_id
  returning * into v_handoff;

  return to_jsonb(v_handoff);
end;
$$;

create or replace function public.human_handoff_expire_due(p_now timestamptz default now())
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_count integer;
begin
  update public.human_handoff_sessions
  set status = 'expired'
  where status in ('pending', 'in_progress')
    and expires_at <= coalesce(p_now, now());

  get diagnostics v_count = row_count;

  return jsonb_build_object('ok', true, 'expired', v_count);
end;
$$;

create or replace function public.customer_human_handoff_view(p_handoff_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_customer_id uuid := app.current_customer_id();
  v_handoff public.human_handoff_sessions;
begin
  if v_customer_id is null or app.current_role() <> 'customer' then
    return jsonb_build_object('ok', false, 'reason', 'unauthenticated');
  end if;

  if public.customer_deletion_is_pending(v_customer_id) then
    return jsonb_build_object('ok', false, 'reason', 'deletion_pending');
  end if;

  select * into v_handoff
  from public.human_handoff_sessions
  where id = p_handoff_id
    and customer_id = v_customer_id;

  if v_handoff.id is null then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;

  return jsonb_build_object(
    'ok', true,
    'handoff_id', v_handoff.id,
    'handoff_type', v_handoff.handoff_type,
    'mode', v_handoff.mode,
    'status', v_handoff.status,
    'reason', v_handoff.reason,
    'instructions', v_handoff.instructions,
    'expires_at', v_handoff.expires_at,
    'completed_at', v_handoff.completed_at
  );
end;
$$;

revoke all on function public.browser_validate_submission_evidence(jsonb)
  from public, anon, authenticated;
revoke all on function public.submission_attempt_authorize(
  uuid, uuid, uuid, uuid, uuid, text, uuid, uuid, text, uuid
) from public, anon, authenticated;
revoke all on function public.submission_attempt_mark_external_started(uuid)
  from public, anon, authenticated;
revoke all on function public.submission_attempt_record_result(uuid, text, text, jsonb, text)
  from public, anon, authenticated;
revoke all on function public.human_handoff_create(uuid, uuid, uuid, uuid, text, text, text, text, timestamptz)
  from public, anon, authenticated;
revoke all on function public.human_handoff_complete(uuid, text, uuid, uuid, text)
  from public, anon, authenticated;
revoke all on function public.human_handoff_cancel(uuid)
  from public, anon, authenticated;
revoke all on function public.human_handoff_expire_due(timestamptz)
  from public, anon, authenticated;
revoke all on function public.customer_human_handoff_view(uuid)
  from public, anon;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.customer_human_handoff_view(uuid) to authenticated;
  end if;

  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.submission_attempt_authorize(
      uuid, uuid, uuid, uuid, uuid, text, uuid, uuid, text, uuid
    ) to service_role;
    grant execute on function public.submission_attempt_mark_external_started(uuid)
      to service_role;
    grant execute on function public.submission_attempt_record_result(uuid, text, text, jsonb, text)
      to service_role;
    grant execute on function public.human_handoff_create(uuid, uuid, uuid, uuid, text, text, text, text, timestamptz)
      to service_role;
    grant execute on function public.human_handoff_complete(uuid, text, uuid, uuid, text)
      to service_role;
    grant execute on function public.human_handoff_cancel(uuid)
      to service_role;
    grant execute on function public.human_handoff_expire_due(timestamptz)
      to service_role;
  end if;
end
$$;
