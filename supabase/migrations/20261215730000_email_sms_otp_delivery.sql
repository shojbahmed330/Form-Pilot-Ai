-- Email + SMS notification delivery and one-time approval codes.
--
-- Adds:
--   * approval_otp purpose for email delivery outbox
--   * SMS delivery outbox/events (hash + last4 only; no raw phone numbers)
--   * otp_challenges (HMAC hash only; never raw codes) with service-role RPCs
--   * customer_otp approval method bound to one immutable snapshot
--   * service-role helper to resolve linked customer invitation recipient
--
-- No raw OTP codes, raw phone numbers, or secrets are stored in these tables.

-- 1. Extend email workflow purposes with approval_otp.
alter table public.email_delivery_outbox
  drop constraint if exists email_delivery_outbox_purpose_check;

alter table public.email_delivery_outbox
  add constraint email_delivery_outbox_purpose_check
  check (
    purpose in (
      'staff_invitation',
      'customer_invitation',
      'email_verification',
      'password_reset',
      'security_alert',
      'consent_update',
      'application_status',
      'business_notification',
      'approval_otp'
    )
  );

-- 2. SMS delivery outbox + events (mirrors email outbox; no raw destination).
create table public.sms_delivery_outbox (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid
    references public.organizations (id) on delete set null,
  purpose text not null
    check (
      purpose in (
        'approval_otp',
        'security_alert',
        'consent_update',
        'application_status',
        'business_notification'
      )
    ),
  template_key text not null
    check (template_key ~ '^[a-z][a-z0-9_]{1,63}$'),
  recipient_phone_hash text not null
    check (recipient_phone_hash ~ '^[0-9a-f]{64}$'),
  recipient_last4 text not null
    check (recipient_last4 ~ '^[0-9]{4}$'),
  status text not null
    check (status in ('queued', 'sent', 'failed', 'cancelled')),
  provider text
    check (provider is null or length(btrim(provider)) between 1 and 64),
  provider_message_id text
    check (provider_message_id is null or length(btrim(provider_message_id)) between 1 and 255),
  attempt_count integer not null default 0 check (attempt_count between 0 and 20),
  last_error_code text
    check (last_error_code is null or last_error_code ~ '^[a-z][a-z0-9_]{0,63}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sent_at timestamptz
);

create index sms_delivery_outbox_org_created_idx
  on public.sms_delivery_outbox (organization_id, created_at desc);
create index sms_delivery_outbox_purpose_idx
  on public.sms_delivery_outbox (purpose, status);

create trigger sms_delivery_outbox_set_updated_at
before update on public.sms_delivery_outbox
for each row execute function public.set_updated_at();

create table public.sms_delivery_events (
  id uuid primary key default gen_random_uuid(),
  outbox_id uuid not null
    references public.sms_delivery_outbox (id) on delete cascade,
  event text not null
    check (event ~ '^[a-z][a-z0-9_]{1,63}$'),
  metadata jsonb not null default '{}'::jsonb
    check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now()
);

create index sms_delivery_events_outbox_idx
  on public.sms_delivery_events (outbox_id, created_at asc);

-- 3. OTP challenges for customer verification (application approval).
create table public.otp_challenges (
  id uuid primary key,
  purpose text not null
    check (purpose in ('application_approval')),
  organization_id uuid not null
    references public.organizations (id) on delete cascade,
  customer_id uuid not null
    references public.customer_identities (id) on delete cascade,
  application_id uuid not null,
  snapshot_id uuid not null,
  code_hash text not null
    check (code_hash ~ '^[0-9a-f]{64}$'),
  status text not null default 'active'
    check (status in ('active', 'verified', 'expired', 'locked', 'cancelled')),
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 5 check (max_attempts between 1 and 10),
  channels jsonb not null default '[]'::jsonb
    check (jsonb_typeof(channels) = 'array' and jsonb_array_length(channels) <= 3),
  expires_at timestamptz not null,
  verified_at timestamptz,
  created_by_member_id uuid
    references public.organization_members (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint otp_challenges_attempts_bound check (attempts <= max_attempts),
  constraint otp_challenges_expiry_order check (expires_at > created_at),
  constraint otp_challenges_verified_shape
    check (status <> 'verified' or verified_at is not null),
  constraint otp_challenges_application_fk
    foreign key (customer_id, application_id)
    references public.applications (customer_id, id)
    on delete cascade,
  constraint otp_challenges_snapshot_fk
    foreign key (snapshot_id, application_id)
    references public.application_snapshots (id, application_id)
    on delete restrict
);

create index otp_challenges_application_idx
  on public.otp_challenges (application_id, created_at desc);
create index otp_challenges_customer_created_idx
  on public.otp_challenges (customer_id, created_at desc);
create index otp_challenges_active_expiry_idx
  on public.otp_challenges (expires_at)
  where status = 'active';

alter table public.sms_delivery_outbox enable row level security;
alter table public.sms_delivery_events enable row level security;
alter table public.otp_challenges enable row level security;

revoke all on table public.sms_delivery_outbox from public;
revoke all on table public.sms_delivery_events from public;
revoke all on table public.otp_challenges from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on table public.sms_delivery_outbox from anon;
    revoke all on table public.sms_delivery_events from anon;
    revoke all on table public.otp_challenges from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on table public.sms_delivery_outbox from authenticated;
    revoke all on table public.sms_delivery_events from authenticated;
    revoke all on table public.otp_challenges from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all privileges on table public.sms_delivery_outbox to service_role;
    grant all privileges on table public.sms_delivery_events to service_role;
    grant select on table public.otp_challenges to service_role;
  end if;
end
$$;

-- 4. Customer approval bound to an OTP challenge.
alter table public.application_customer_approvals
  add column if not exists otp_challenge_id uuid
    references public.otp_challenges (id) on delete set null;

create unique index if not exists application_customer_approvals_otp_challenge_idx
  on public.application_customer_approvals (otp_challenge_id)
  where otp_challenge_id is not null;

alter table public.application_customer_approvals
  drop constraint if exists application_customer_approvals_approval_method_check;

alter table public.application_customer_approvals
  add constraint application_customer_approvals_approval_method_check
  check (approval_method in ('customer_portal', 'operator_attested', 'customer_otp'));

alter table public.application_customer_approvals
  drop constraint if exists application_customer_approvals_method_shape;

alter table public.application_customer_approvals
  add constraint application_customer_approvals_method_shape
  check (
    (
      approval_method = 'customer_portal'
      and recorded_by_member_id is null
      and otp_challenge_id is null
    )
    or (
      approval_method = 'operator_attested'
      and recorded_by_member_id is not null
      and decision = 'approved'
      and otp_challenge_id is null
    )
    or (
      approval_method = 'customer_otp'
      and decision = 'approved'
      and otp_challenge_id is not null
    )
  );

comment on column public.application_customer_approvals.otp_challenge_id is
  'OTP challenge that verified the customer contact for approval_method=customer_otp.';

-- 5. OTP RPCs (service_role only; SECURITY DEFINER).
create or replace function public.application_approval_otp_register(
  p_challenge_id uuid,
  p_organization_id uuid,
  p_customer_id uuid,
  p_application_id uuid,
  p_code_hash text,
  p_expires_at timestamptz,
  p_max_attempts integer default 5,
  p_created_by_member_id uuid default null,
  p_channels jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_hash text := lower(nullif(btrim(coalesce(p_code_hash, '')), ''));
  v_app public.applications;
  v_snapshot_id uuid;
  v_snapshot public.application_snapshots;
  v_recent integer;
  v_hourly integer;
begin
  if p_challenge_id is null then
    raise exception 'otp_challenge_id_required';
  end if;
  if v_hash is null or v_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'otp_code_hash_invalid';
  end if;
  if p_expires_at is null
     or p_expires_at <= now()
     or p_expires_at > now() + interval '30 minutes' then
    raise exception 'otp_expiry_invalid';
  end if;
  if p_max_attempts is null or p_max_attempts < 1 or p_max_attempts > 10 then
    raise exception 'otp_max_attempts_invalid';
  end if;
  if p_channels is null
     or jsonb_typeof(p_channels) <> 'array'
     or jsonb_array_length(p_channels) > 3 then
    raise exception 'otp_channels_invalid';
  end if;
  if p_created_by_member_id is not null and not exists (
    select 1 from public.organization_members m
    where m.id = p_created_by_member_id
      and m.organization_id = p_organization_id
      and m.status = 'active'
  ) then
    raise exception 'otp_creator_invalid';
  end if;

  select * into v_app
  from public.applications
  where id = p_application_id
    and customer_id = p_customer_id
    and tenant_id = p_organization_id
  for update;

  if v_app.id is null then
    raise exception 'application_not_found';
  end if;
  if public.customer_deletion_is_pending(v_app.customer_id) then
    raise exception 'customer_deletion_pending';
  end if;
  if v_app.status <> 'awaiting_customer_approval' then
    raise exception 'application_not_awaiting_customer_approval';
  end if;

  select s.id into v_snapshot_id
  from public.application_snapshots s
  where s.application_id = v_app.id
    and s.customer_id = v_app.customer_id
  order by s.snapshot_number desc
  limit 1;

  if v_snapshot_id is null then
    raise exception 'application_snapshot_required';
  end if;

  select count(*) into v_recent
  from public.otp_challenges
  where application_id = v_app.id
    and created_at > now() - interval '45 seconds';

  if v_recent > 0 then
    raise exception 'otp_resend_too_soon';
  end if;

  select count(*) into v_hourly
  from public.otp_challenges
  where customer_id = v_app.customer_id
    and created_at > now() - interval '1 hour';

  if v_hourly >= 10 then
    raise exception 'otp_rate_limited';
  end if;

  update public.otp_challenges
  set status = 'cancelled'
  where application_id = v_app.id
    and status = 'active';

  insert into public.otp_challenges (
    id, purpose, organization_id, customer_id, application_id, snapshot_id,
    code_hash, max_attempts, channels, expires_at, created_by_member_id
  )
  values (
    p_challenge_id, 'application_approval', p_organization_id, p_customer_id,
    p_application_id, v_snapshot_id, v_hash, p_max_attempts, p_channels,
    p_expires_at, p_created_by_member_id
  );

  select * into v_snapshot
  from public.application_snapshots
  where id = v_snapshot_id;

  return jsonb_build_object(
    'challenge_id', p_challenge_id,
    'application_id', v_app.id,
    'snapshot_id', v_snapshot_id,
    'expires_at', p_expires_at
  );
end;
$$;

create or replace function public.application_approval_otp_record_delivery(
  p_challenge_id uuid,
  p_channels jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_ch public.otp_challenges;
begin
  if p_challenge_id is null
     or p_channels is null
     or jsonb_typeof(p_channels) <> 'array'
     or jsonb_array_length(p_channels) > 3 then
    raise exception 'otp_channels_invalid';
  end if;

  update public.otp_challenges
  set channels = p_channels
  where id = p_challenge_id
    and status = 'active'
  returning * into v_ch;

  if v_ch.id is null then
    raise exception 'otp_challenge_not_found';
  end if;

  return jsonb_build_object('challenge_id', v_ch.id, 'status', v_ch.status);
end;
$$;

create or replace function public.application_approval_otp_cancel(
  p_challenge_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_ch public.otp_challenges;
begin
  if p_challenge_id is null then
    raise exception 'otp_challenge_not_found';
  end if;

  select * into v_ch
  from public.otp_challenges
  where id = p_challenge_id
  for update;

  if v_ch.id is null then
    raise exception 'otp_challenge_not_found';
  end if;

  if v_ch.status = 'active' then
    update public.otp_challenges
    set status = 'cancelled'
    where id = v_ch.id
    returning * into v_ch;
  end if;

  return jsonb_build_object('challenge_id', v_ch.id, 'status', v_ch.status);
end;
$$;

create or replace function public.application_approval_otp_verify(
  p_challenge_id uuid,
  p_application_id uuid,
  p_code_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_hash text := lower(nullif(btrim(coalesce(p_code_hash, '')), ''));
  v_ch public.otp_challenges;
  v_app public.applications;
  v_snapshot_id uuid;
  v_approval_id uuid;
  v_now timestamptz := now();
  v_fail integer;
  v_actor_type text;
begin
  -- Expected verification failures are returned as JSON after persisting state
  -- (attempt count, lockout, expiry, cancellation), because raising an
  -- exception would roll back those updates with the statement.
  if p_challenge_id is null or p_application_id is null then
    return jsonb_build_object('ok', false, 'error', 'otp_invalid');
  end if;
  if v_hash is null or v_hash !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok', false, 'error', 'otp_invalid');
  end if;

  select * into v_ch
  from public.otp_challenges
  where id = p_challenge_id
    and application_id = p_application_id
  for update;

  if v_ch.id is null then
    return jsonb_build_object('ok', false, 'error', 'otp_invalid');
  end if;
  if v_ch.status = 'verified' then
    return jsonb_build_object('ok', false, 'error', 'otp_already_used');
  end if;
  if v_ch.status = 'locked' then
    return jsonb_build_object('ok', false, 'error', 'otp_locked');
  end if;
  if v_ch.expires_at <= v_now then
    update public.otp_challenges
    set status = 'expired'
    where id = v_ch.id
      and status = 'active';
    return jsonb_build_object('ok', false, 'error', 'otp_expired');
  end if;
  if v_ch.status <> 'active' then
    return jsonb_build_object('ok', false, 'error', 'otp_invalid');
  end if;

  if v_ch.code_hash is distinct from v_hash then
    v_fail := v_ch.attempts + 1;
    update public.otp_challenges
    set attempts = v_fail,
        status = case when v_fail >= v_ch.max_attempts then 'locked' else 'active' end
    where id = v_ch.id;

    return jsonb_build_object(
      'ok', false,
      'error', case when v_fail >= v_ch.max_attempts then 'otp_locked' else 'otp_invalid' end
    );
  end if;

  select * into v_app
  from public.applications
  where id = v_ch.application_id
    and customer_id = v_ch.customer_id
  for update;

  if v_app.id is null then
    return jsonb_build_object('ok', false, 'error', 'application_not_found');
  end if;

  if public.customer_deletion_is_pending(v_app.customer_id) then
    update public.otp_challenges
    set status = 'cancelled'
    where id = v_ch.id;
    return jsonb_build_object('ok', false, 'error', 'customer_deletion_pending');
  end if;

  if v_app.status <> 'awaiting_customer_approval' then
    update public.otp_challenges
    set status = 'cancelled'
    where id = v_ch.id;
    return jsonb_build_object('ok', false, 'error', 'application_not_awaiting_customer_approval');
  end if;

  select s.id into v_snapshot_id
  from public.application_snapshots s
  where s.application_id = v_app.id
    and s.customer_id = v_app.customer_id
  order by s.snapshot_number desc
  limit 1;

  if v_snapshot_id is null then
    return jsonb_build_object('ok', false, 'error', 'application_snapshot_required');
  end if;

  if v_snapshot_id <> v_ch.snapshot_id then
    update public.otp_challenges
    set status = 'cancelled'
    where id = v_ch.id;
    return jsonb_build_object('ok', false, 'error', 'approval_snapshot_changed');
  end if;

  update public.otp_challenges
  set status = 'verified',
      verified_at = v_now
  where id = v_ch.id;

  insert into public.application_customer_approvals (
    application_id,
    customer_id,
    decision,
    note,
    snapshot_id,
    approval_method,
    recorded_by_member_id,
    otp_challenge_id
  )
  values (
    v_app.id,
    v_app.customer_id,
    'approved',
    'Customer approved (one-time code verified)',
    v_ch.snapshot_id,
    'customer_otp',
    v_ch.created_by_member_id,
    v_ch.id
  )
  returning id into v_approval_id;

  update public.applications
  set status = 'approved'
  where id = v_app.id;

  insert into public.application_status_history (
    application_id,
    customer_id,
    from_status,
    to_status,
    note,
    actor_type
  )
  values (
    v_app.id,
    v_app.customer_id,
    v_app.status,
    'approved',
    'Customer approved (one-time code verified)',
    'customer'
  );

  v_actor_type := case when v_ch.created_by_member_id is null then 'system' else 'staff' end;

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
    v_ch.organization_id,
    v_ch.created_by_member_id,
    v_actor_type,
    'application.customer_approved_otp',
    'application',
    v_app.id::text,
    jsonb_build_object(
      'approval_id', v_approval_id,
      'approval_method', 'customer_otp',
      'snapshot_id', v_ch.snapshot_id,
      'otp_challenge_id', v_ch.id,
      'channels', coalesce(
        (
          select jsonb_agg(
            jsonb_build_object(
              'channel', elem ->> 'channel',
              'sent', coalesce((elem ->> 'sent')::boolean, false)
            )
          )
          from jsonb_array_elements(v_ch.channels) elem
        ),
        '[]'::jsonb
      )
    )
  );

  return jsonb_build_object(
    'ok', true,
    'approval_id', v_approval_id,
    'application_id', v_app.id,
    'status', 'approved',
    'snapshot_id', v_ch.snapshot_id,
    'approval_method', 'customer_otp'
  );
end;
$$;

revoke all on function public.application_approval_otp_register(uuid, uuid, uuid, uuid, text, timestamptz, integer, uuid, jsonb)
  from public, anon, authenticated;
revoke all on function public.application_approval_otp_record_delivery(uuid, jsonb)
  from public, anon, authenticated;
revoke all on function public.application_approval_otp_cancel(uuid)
  from public, anon, authenticated;
revoke all on function public.application_approval_otp_verify(uuid, uuid, text)
  from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.application_approval_otp_register(uuid, uuid, uuid, uuid, text, timestamptz, integer, uuid, jsonb)
      to service_role;
    grant execute on function public.application_approval_otp_record_delivery(uuid, jsonb)
      to service_role;
    grant execute on function public.application_approval_otp_cancel(uuid)
      to service_role;
    grant execute on function public.application_approval_otp_verify(uuid, uuid, text)
      to service_role;
  end if;
end
$$;

-- 6. Service-role helper for customer invitation emails (magic link target).
create or replace function public.service_customer_invitation_recipient(
  p_organization_id uuid,
  p_actor_member_id uuid,
  p_email text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_email text := lower(nullif(btrim(coalesce(p_email, '')), ''));
  v_member record;
  v_auth_id uuid;
  v_meta jsonb;
  v_customer_id uuid;
  v_customer_status text;
  v_display text;
begin
  if v_email is null
     or char_length(v_email) > 320
     or position('@' in v_email) <= 1
     or v_email ~ '\s' then
    raise exception 'customer_email_invalid';
  end if;

  if p_organization_id is null or p_actor_member_id is null then
    raise exception 'staff_auth_required';
  end if;

  select
    m.id,
    m.display_name as member_name,
    o.name as org_name
  into v_member
  from public.organization_members m
  join public.organizations o on o.id = m.organization_id
  where m.id = p_actor_member_id
    and m.organization_id = p_organization_id
    and m.status = 'active'
    and m.role in ('owner', 'admin');

  if v_member.id is null then
    raise exception 'staff_admin_required';
  end if;

  select u.id, u.raw_user_meta_data
  into v_auth_id, v_meta
  from auth.users u
  where lower(u.email) = v_email
  limit 1;

  if v_auth_id is null then
    raise exception 'customer_not_found';
  end if;

  select ci.id, ci.status
  into v_customer_id, v_customer_status
  from public.customer_auth_identities ca
  join public.customer_identities ci on ci.id = ca.customer_id
  where ca.auth_user_id = v_auth_id
  limit 1;

  if v_customer_id is null then
    raise exception 'customer_not_found';
  end if;
  if v_customer_status <> 'active' or public.customer_deletion_is_pending(v_customer_id) then
    raise exception 'customer_not_active';
  end if;

  if not exists (
    select 1
    from public.shop_customer_links l
    join public.shop_access_grants g
      on g.tenant_id = l.tenant_id
     and g.shop_id = l.shop_id
     and g.customer_id = l.customer_id
    where l.tenant_id = p_organization_id
      and l.customer_id = v_customer_id
      and l.status = 'active'
      and g.status = 'active'
      and (g.expires_at is null or g.expires_at > now())
      and 'profile.read' = any(g.purposes)
  ) then
    raise exception 'customer_not_linked';
  end if;

  select f.field_value into v_display
  from public.customer_profile_fields f
  join public.customer_profile_versions pv
    on pv.id = f.profile_version_id
   and pv.customer_id = f.customer_id
  where f.customer_id = v_customer_id
    and f.field_name in ('full_name', 'legal_name', 'display_name')
    and f.status not in ('rejected', 'superseded')
  order by pv.version desc, f.created_at desc
  limit 1;

  v_display := coalesce(
    nullif(btrim(v_display), ''),
    nullif(btrim(coalesce(v_meta ->> 'full_name', '')), ''),
    nullif(btrim(coalesce(v_meta ->> 'name', '')), ''),
    'Customer'
  );

  return jsonb_build_object(
    'customer_id', v_customer_id,
    'auth_user_id', v_auth_id,
    'display_name', v_display,
    'organization_name', v_member.org_name,
    'inviter_name', coalesce(nullif(btrim(v_member.member_name), ''), 'Business Owner'),
    'email', v_email
  );
end;
$$;

revoke all on function public.service_customer_invitation_recipient(uuid, uuid, text)
  from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.service_customer_invitation_recipient(uuid, uuid, text)
      to service_role;
  end if;
end
$$;
