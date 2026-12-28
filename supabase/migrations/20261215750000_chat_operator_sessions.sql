-- Chat-style operator workspace: customer lookup, OTP verification and
-- 30-minute operator-customer sessions. OTP codes are stored only as HMAC
-- hashes; browser roles have no direct table access.

-- Allow connect_otp in email/SMS delivery outboxes.
alter table public.email_delivery_outbox
  drop constraint if exists email_delivery_outbox_purpose_check;
alter table public.email_delivery_outbox
  add constraint email_delivery_outbox_purpose_check
  check (
    purpose in (
      'staff_invitation', 'customer_invitation', 'email_verification', 'password_reset',
      'security_alert', 'consent_update', 'application_status', 'business_notification',
      'approval_otp', 'connect_otp'
    )
  );

alter table public.sms_delivery_outbox
  drop constraint if exists sms_delivery_outbox_purpose_check;
alter table public.sms_delivery_outbox
  add constraint sms_delivery_outbox_purpose_check
  check (
    purpose in (
      'approval_otp', 'security_alert', 'consent_update', 'application_status',
      'business_notification', 'connect_otp'
    )
  );

create table public.chat_connect_challenges (
  id uuid primary key,
  organization_id uuid not null
    references public.organizations (id) on delete cascade,
  operator_member_id uuid not null
    references public.organization_members (id) on delete cascade,
  customer_id uuid not null
    references public.customer_identities (id) on delete cascade,
  channel text not null check (channel in ('email', 'sms')),
  destination_masked text not null check (length(btrim(destination_masked)) between 3 and 120),
  code_hash text not null check (code_hash ~ '^[0-9a-f]{64}$'),
  status text not null default 'active'
    check (status in ('active', 'verified', 'expired', 'locked', 'cancelled')),
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 5 check (max_attempts between 1 and 10),
  expires_at timestamptz not null,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  constraint chat_connect_challenges_attempts_bound check (attempts <= max_attempts),
  constraint chat_connect_challenges_expiry_order check (expires_at > created_at),
  constraint chat_connect_challenges_verified_shape
    check (status <> 'verified' or verified_at is not null)
);

create index chat_connect_challenges_operator_idx
  on public.chat_connect_challenges (organization_id, operator_member_id, created_at desc);
create index chat_connect_challenges_customer_idx
  on public.chat_connect_challenges (customer_id, created_at desc);

create table public.operator_customer_sessions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations (id) on delete cascade,
  operator_member_id uuid not null
    references public.organization_members (id) on delete cascade,
  customer_id uuid not null
    references public.customer_identities (id) on delete cascade,
  source text not null default 'chat_otp' check (source in ('chat_otp')),
  status text not null default 'active'
    check (status in ('active', 'expired', 'revoked')),
  started_at timestamptz not null default now(),
  expires_at timestamptz not null,
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  constraint operator_customer_sessions_expiry_order check (expires_at > started_at)
);

create index operator_customer_sessions_operator_idx
  on public.operator_customer_sessions (organization_id, operator_member_id, expires_at desc);

alter table public.chat_connect_challenges enable row level security;
alter table public.operator_customer_sessions enable row level security;
revoke all on table public.chat_connect_challenges from public;
revoke all on table public.operator_customer_sessions from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on table public.chat_connect_challenges from anon;
    revoke all on table public.operator_customer_sessions from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on table public.chat_connect_challenges from authenticated;
    revoke all on table public.operator_customer_sessions from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select on table public.chat_connect_challenges to service_role;
    grant select on table public.operator_customer_sessions to service_role;
  end if;
end
$$;

-- Staff lookup by email or phone (used by the chat "connect customer" flow).
create or replace function public.staff_chat_find_customer(p_query text)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_member uuid := app.current_staff_member_id();
  v_org uuid := app.current_staff_organization_id();
  v_role text := app.current_staff_role();
  v_query text := lower(nullif(btrim(coalesce(p_query, '')), ''));
  v_digits text;
  v_tail text;
  v_result jsonb := '[]'::jsonb;
begin
  if v_member is null or v_org is null then
    raise exception 'staff_auth_required';
  end if;
  if v_role is null or v_role not in ('owner', 'admin', 'operator') then
    raise exception 'staff_role_not_permitted';
  end if;
  if v_query is null or char_length(v_query) > 320 or char_length(v_query) < 3 then
    raise exception 'customer_lookup_invalid';
  end if;

  if position('@' in v_query) > 1 then
    with matched as (
      select distinct ci.id as customer_id
      from auth.users u
      join public.customer_auth_identities ca on ca.auth_user_id = u.id
      join public.customer_identities ci on ci.id = ca.customer_id
      where lower(u.email) = v_query
        and ci.status = 'active'
        and not public.customer_deletion_is_pending(ci.id)
    )
    select coalesce(jsonb_agg(
      jsonb_build_object(
        'customer_id', m.customer_id,
        'display_name', coalesce(
          (
            select nullif(btrim(f.field_value), '')
            from public.customer_profile_fields f
            where f.customer_id = m.customer_id
              and f.field_name in ('full_name', 'legal_name', 'display_name')
              and f.status not in ('rejected', 'superseded')
            order by f.created_at desc
            limit 1
          ),
          'Customer'
        ),
        'email', (
          select lower(u2.email)
          from public.customer_auth_identities ca2
          join auth.users u2 on u2.id = ca2.auth_user_id
          where ca2.customer_id = m.customer_id
          limit 1
        ),
        'phone', (
          select nullif(btrim(f.field_value), '')
          from public.customer_profile_fields f
          where f.customer_id = m.customer_id
            and f.field_name = 'phone'
            and f.status not in ('rejected', 'superseded')
          order by f.created_at desc
          limit 1
        )
      )
    ), '[]'::jsonb)
    into v_result
    from matched m;
    return v_result;
  end if;

  v_digits := regexp_replace(v_query, '\D', '', 'g');
  if char_length(v_digits) < 10 then
    raise exception 'customer_lookup_invalid';
  end if;
  v_tail := right(v_digits, 10);

  with matched as (
    select distinct f.customer_id
    from public.customer_profile_fields f
    join public.customer_identities ci on ci.id = f.customer_id
    where f.field_name = 'phone'
      and f.status not in ('rejected', 'superseded')
      and right(regexp_replace(f.field_value, '\D', '', 'g'), 10) = v_tail
      and ci.status = 'active'
      and not public.customer_deletion_is_pending(ci.id)
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'customer_id', m.customer_id,
      'display_name', coalesce(
        (
          select nullif(btrim(f.field_value), '')
          from public.customer_profile_fields f
          where f.customer_id = m.customer_id
            and f.field_name in ('full_name', 'legal_name', 'display_name')
            and f.status not in ('rejected', 'superseded')
          order by f.created_at desc
          limit 1
        ),
        'Customer'
      ),
      'email', (
        select lower(u2.email)
        from public.customer_auth_identities ca2
        join auth.users u2 on u2.id = ca2.auth_user_id
        where ca2.customer_id = m.customer_id
        limit 1
      ),
      'phone', (
        select nullif(btrim(f.field_value), '')
        from public.customer_profile_fields f
        where f.customer_id = m.customer_id
          and f.field_name = 'phone'
          and f.status not in ('rejected', 'superseded')
        order by f.created_at desc
        limit 1
      )
    )
  ), '[]'::jsonb)
  into v_result
  from matched m;

  return v_result;
end;
$$;

revoke all on function public.staff_chat_find_customer(text) from public, anon;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.staff_chat_find_customer(text) to authenticated;
  end if;
end
$$;

create or replace function public.chat_connect_challenge_register(
  p_challenge_id uuid,
  p_organization_id uuid,
  p_operator_member_id uuid,
  p_customer_id uuid,
  p_channel text,
  p_destination_masked text,
  p_code_hash text,
  p_expires_at timestamptz,
  p_max_attempts integer default 5
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_hash text := lower(nullif(btrim(coalesce(p_code_hash, '')), ''));
  v_member record;
  v_customer record;
  v_recent integer;
  v_hourly integer;
begin
  if p_challenge_id is null then
    raise exception 'chat_challenge_id_required';
  end if;
  if v_hash is null or v_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'chat_code_hash_invalid';
  end if;
  if p_channel not in ('email', 'sms') then
    raise exception 'chat_channel_invalid';
  end if;
  if p_destination_masked is null or char_length(btrim(p_destination_masked)) not between 3 and 120 then
    raise exception 'chat_destination_invalid';
  end if;
  if p_expires_at is null or p_expires_at <= now() or p_expires_at > now() + interval '30 minutes' then
    raise exception 'chat_expiry_invalid';
  end if;
  if p_max_attempts is null or p_max_attempts < 1 or p_max_attempts > 10 then
    raise exception 'chat_max_attempts_invalid';
  end if;

  select m.id, m.role
  into v_member
  from public.organization_members m
  join public.organizations o on o.id = m.organization_id
  where m.id = p_operator_member_id
    and m.organization_id = p_organization_id
    and m.status = 'active'
    and o.status = 'active';

  if v_member.id is null or v_member.role not in ('owner', 'admin', 'operator') then
    raise exception 'chat_operator_not_permitted';
  end if;

  select ci.id, ci.status
  into v_customer
  from public.customer_identities ci
  where ci.id = p_customer_id;

  if v_customer.id is null then
    raise exception 'customer_not_found';
  end if;
  if v_customer.status <> 'active' or public.customer_deletion_is_pending(v_customer.id) then
    raise exception 'customer_not_active';
  end if;

  select count(*) into v_recent
  from public.chat_connect_challenges
  where operator_member_id = p_operator_member_id
    and customer_id = p_customer_id
    and created_at > now() - interval '30 seconds';
  if v_recent > 0 then
    raise exception 'otp_resend_too_soon';
  end if;

  select count(*) into v_hourly
  from public.chat_connect_challenges
  where organization_id = p_organization_id
    and operator_member_id = p_operator_member_id
    and created_at > now() - interval '1 hour';
  if v_hourly >= 20 then
    raise exception 'otp_rate_limited';
  end if;

  update public.chat_connect_challenges
  set status = 'cancelled'
  where organization_id = p_organization_id
    and operator_member_id = p_operator_member_id
    and customer_id = p_customer_id
    and status = 'active';

  insert into public.chat_connect_challenges (
    id, organization_id, operator_member_id, customer_id, channel,
    destination_masked, code_hash, max_attempts, expires_at
  )
  values (
    p_challenge_id, p_organization_id, p_operator_member_id, p_customer_id,
    p_channel, btrim(p_destination_masked), v_hash, p_max_attempts, p_expires_at
  );

  return jsonb_build_object(
    'challenge_id', p_challenge_id,
    'expires_at', p_expires_at,
    'channel', p_channel,
    'destination_masked', btrim(p_destination_masked)
  );
end;
$$;

create or replace function public.chat_connect_challenge_verify(
  p_challenge_id uuid,
  p_operator_member_id uuid,
  p_code_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_hash text := lower(nullif(btrim(coalesce(p_code_hash, '')), ''));
  v_ch public.chat_connect_challenges;
  v_now timestamptz := now();
  v_fail integer;
  v_session_id uuid;
  v_expires_at timestamptz;
  v_org uuid;
begin
  if p_challenge_id is null or p_operator_member_id is null then
    return jsonb_build_object('ok', false, 'error', 'otp_invalid');
  end if;
  if v_hash is null or v_hash !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok', false, 'error', 'otp_invalid');
  end if;

  select * into v_ch
  from public.chat_connect_challenges
  where id = p_challenge_id
    and operator_member_id = p_operator_member_id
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
    update public.chat_connect_challenges
    set status = 'expired'
    where id = v_ch.id and status = 'active';
    return jsonb_build_object('ok', false, 'error', 'otp_expired');
  end if;
  if v_ch.status <> 'active' then
    return jsonb_build_object('ok', false, 'error', 'otp_invalid');
  end if;

  if v_ch.code_hash is distinct from v_hash then
    v_fail := v_ch.attempts + 1;
    update public.chat_connect_challenges
    set attempts = v_fail,
        status = case when v_fail >= v_ch.max_attempts then 'locked' else 'active' end
    where id = v_ch.id;
    return jsonb_build_object(
      'ok', false,
      'error', case when v_fail >= v_ch.max_attempts then 'otp_locked' else 'otp_invalid' end
    );
  end if;

  update public.chat_connect_challenges
  set status = 'verified',
      verified_at = v_now
  where id = v_ch.id;

  update public.operator_customer_sessions
  set status = 'revoked',
      ended_at = v_now
  where organization_id = v_ch.organization_id
    and operator_member_id = v_ch.operator_member_id
    and status = 'active';

  v_session_id := gen_random_uuid();
  v_expires_at := v_now + interval '30 minutes';

  insert into public.operator_customer_sessions (
    id, organization_id, operator_member_id, customer_id, status, started_at, expires_at
  )
  values (
    v_session_id, v_ch.organization_id, v_ch.operator_member_id,
    v_ch.customer_id, 'active', v_now, v_expires_at
  );

  insert into public.organization_audit_events (
    organization_id, actor_member_id, actor_type, action, target_type, target_id, metadata
  )
  values (
    v_ch.organization_id,
    v_ch.operator_member_id,
    'staff',
    'customer.chat_connected',
    'customer',
    v_ch.customer_id::text,
    jsonb_build_object(
      'session_id', v_session_id,
      'channel', v_ch.channel,
      'expires_at', v_expires_at
    )
  );

  return jsonb_build_object(
    'ok', true,
    'session_id', v_session_id,
    'organization_id', v_ch.organization_id,
    'customer_id', v_ch.customer_id,
    'expires_at', v_expires_at
  );
end;
$$;

revoke all on function public.chat_connect_challenge_register(uuid, uuid, uuid, uuid, text, text, text, timestamptz, integer)
  from public, anon, authenticated;
revoke all on function public.chat_connect_challenge_verify(uuid, uuid, text)
  from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.chat_connect_challenge_register(uuid, uuid, uuid, uuid, text, text, text, timestamptz, integer)
      to service_role;
    grant execute on function public.chat_connect_challenge_verify(uuid, uuid, text)
      to service_role;
  end if;
end
$$;
