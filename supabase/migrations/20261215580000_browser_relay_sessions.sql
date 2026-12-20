-- Decision #5: remote browser relay sessions (CDP Screencast + WSS).
-- Only the specifically authorized customer for the handoff can receive a
-- single-use short-lived WebSocket ticket for their own session. Sessions have
-- a hard 15-minute TTL, auto-expire/revoke on handoff completion or cancellation,
-- and store only hashes (never raw tickets or screen content).

create table public.browser_relay_sessions (
  id uuid primary key default gen_random_uuid(),
  handoff_id uuid not null
    references public.human_handoff_sessions (id) on delete restrict,
  tenant_id uuid not null
    references public.organizations (id) on delete restrict,
  customer_id uuid not null
    references public.customer_identities (id) on delete restrict,
  automation_job_id uuid not null
    references public.automation_jobs (id) on delete restrict,
  mode text not null
    check (mode in ('assisted_kiosk', 'remote_handoff')),
  status text not null default 'pending'
    check (status in ('pending', 'active', 'terminated', 'expired', 'revoked')),
  worker_id text not null
    check (length(btrim(worker_id)) between 1 and 120),
  expires_at timestamptz not null,
  started_at timestamptz,
  ended_at timestamptz,
  end_reason text
    check (end_reason is null or end_reason ~ '^[a-z][a-z0-9_]{0,63}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint browser_relay_sessions_expiry_order check (expires_at > created_at),
  constraint browser_relay_sessions_max_ttl check (expires_at <= created_at + interval '15 minutes'),
  constraint browser_relay_sessions_ended_shape
    check (status not in ('terminated', 'expired', 'revoked') or ended_at is not null)
);

create index browser_relay_sessions_handoff_idx
  on public.browser_relay_sessions (handoff_id, created_at desc);
create index browser_relay_sessions_active_idx
  on public.browser_relay_sessions (expires_at)
  where status in ('pending', 'active');
create index browser_relay_sessions_tenant_idx
  on public.browser_relay_sessions (tenant_id, created_at desc);

create trigger browser_relay_sessions_set_updated_at
before update on public.browser_relay_sessions
for each row execute function public.set_updated_at();

create table public.browser_relay_tickets (
  id uuid primary key default gen_random_uuid(),
  relay_session_id uuid not null
    references public.browser_relay_sessions (id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  customer_auth_user_id uuid not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint browser_relay_tickets_expiry_order check (expires_at > created_at)
);

create index browser_relay_tickets_session_idx
  on public.browser_relay_tickets (relay_session_id, created_at desc);

alter table public.browser_relay_sessions enable row level security;
alter table public.browser_relay_tickets enable row level security;

revoke all on table public.browser_relay_sessions from public;
revoke all on table public.browser_relay_tickets from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on table public.browser_relay_sessions from anon;
    revoke all on table public.browser_relay_tickets from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on table public.browser_relay_sessions from authenticated;
    revoke all on table public.browser_relay_tickets from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all privileges on table public.browser_relay_sessions to service_role;
    grant all privileges on table public.browser_relay_tickets to service_role;
  end if;
end
$$;

create or replace function public.browser_relay_session_create(
  p_handoff_id uuid,
  p_worker_id text,
  p_ttl_seconds integer default 900
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_handoff public.human_handoff_sessions;
  v_worker text := nullif(btrim(coalesce(p_worker_id, '')), '');
  v_ttl integer := coalesce(p_ttl_seconds, 900);
  v_now timestamptz := now();
  v_expires timestamptz;
  v_row public.browser_relay_sessions;
begin
  if p_handoff_id is null or v_worker is null or length(v_worker) > 120 then
    raise exception 'relay_session_arguments_invalid';
  end if;
  if v_ttl < 60 or v_ttl > 900 then
    raise exception 'relay_session_ttl_invalid';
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
  if v_handoff.expires_at <= v_now then
    raise exception 'human_handoff_expired';
  end if;

  v_expires := least(v_now + make_interval(secs => v_ttl), v_handoff.expires_at);

  -- Terminate any previous active relay session for this handoff.
  update public.browser_relay_sessions
  set status = 'revoked',
      ended_at = coalesce(ended_at, v_now),
      end_reason = 'replaced'
  where handoff_id = p_handoff_id
    and status in ('pending', 'active');

  insert into public.browser_relay_sessions (
    handoff_id, tenant_id, customer_id, automation_job_id, mode,
    status, worker_id, expires_at
  )
  values (
    v_handoff.id, v_handoff.tenant_id, v_handoff.customer_id, v_handoff.job_id,
    v_handoff.mode, 'pending', v_worker, v_expires
  )
  returning * into v_row;

  insert into public.organization_audit_events (
    organization_id, actor_member_id, actor_type, action, target_type, target_id, metadata
  )
  values (
    v_handoff.tenant_id, null, 'system', 'relay.session_created', 'human_handoff',
    v_handoff.id::text,
    jsonb_build_object(
      'relay_session_id', v_row.id,
      'mode', v_row.mode,
      'ttl_seconds', extract(epoch from (v_expires - v_now))::integer
    )
  );

  return to_jsonb(v_row);
end;
$$;

create or replace function public.browser_relay_session_issue_ticket(
  p_relay_session_id uuid,
  p_token_hash text,
  p_customer_auth_user_id uuid,
  p_ttl_seconds integer default 120
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_session public.browser_relay_sessions;
  v_handoff public.human_handoff_sessions;
  v_hash text := lower(nullif(btrim(coalesce(p_token_hash, '')), ''));
  v_ttl integer := coalesce(p_ttl_seconds, 120);
  v_now timestamptz := now();
  v_expires timestamptz;
  v_ticket public.browser_relay_tickets;
begin
  if p_relay_session_id is null
     or p_customer_auth_user_id is null
     or v_hash is null
     or v_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'relay_ticket_arguments_invalid';
  end if;
  if v_ttl < 30 or v_ttl > 300 then
    raise exception 'relay_ticket_ttl_invalid';
  end if;

  select * into v_session
  from public.browser_relay_sessions
  where id = p_relay_session_id
  for update;

  if v_session.id is null then
    raise exception 'relay_session_not_found';
  end if;
  if v_session.status not in ('pending', 'active') then
    raise exception 'relay_session_not_active';
  end if;
  if v_session.expires_at <= v_now then
    raise exception 'relay_session_expired';
  end if;

  if not exists (
    select 1 from public.customer_auth_identities a
    where a.customer_id = v_session.customer_id
      and a.auth_user_id = p_customer_auth_user_id
  ) then
    raise exception 'relay_customer_not_authorized';
  end if;

  select * into v_handoff
  from public.human_handoff_sessions
  where id = v_session.handoff_id;

  if v_handoff.id is null
     or v_handoff.customer_id <> v_session.customer_id
     or v_handoff.status not in ('pending', 'in_progress')
     or v_handoff.expires_at <= v_now then
    raise exception 'human_handoff_not_active';
  end if;

  v_expires := least(v_now + make_interval(secs => v_ttl), v_session.expires_at);

  insert into public.browser_relay_tickets (
    relay_session_id, token_hash, customer_auth_user_id, expires_at
  )
  values (v_session.id, v_hash, p_customer_auth_user_id, v_expires)
  returning * into v_ticket;

  insert into public.organization_audit_events (
    organization_id, actor_member_id, actor_type, action, target_type, target_id, metadata
  )
  values (
    v_session.tenant_id, null, 'system', 'relay.ticket_issued', 'human_handoff',
    v_session.handoff_id::text,
    jsonb_build_object('relay_session_id', v_session.id, 'ticket_id', v_ticket.id)
  );

  return jsonb_build_object(
    'ticket_id', v_ticket.id,
    'relay_session_id', v_session.id,
    'expires_at', v_ticket.expires_at,
    'mode', v_session.mode
  );
end;
$$;

create or replace function public.browser_relay_ticket_verify(
  p_ticket_hash text,
  p_relay_session_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_hash text := lower(nullif(btrim(coalesce(p_ticket_hash, '')), ''));
  v_ticket public.browser_relay_tickets;
  v_session public.browser_relay_sessions;
  v_handoff public.human_handoff_sessions;
  v_now timestamptz := now();
begin
  if v_hash is null or v_hash !~ '^[0-9a-f]{64}$' or p_relay_session_id is null then
    raise exception 'relay_ticket_invalid';
  end if;

  select * into v_ticket
  from public.browser_relay_tickets
  where token_hash = v_hash
    and relay_session_id = p_relay_session_id
  for update;

  if v_ticket.id is null or v_ticket.consumed_at is not null then
    raise exception 'relay_ticket_invalid';
  end if;
  if v_ticket.expires_at <= v_now then
    raise exception 'relay_ticket_expired';
  end if;

  select * into v_session
  from public.browser_relay_sessions
  where id = p_relay_session_id
  for update;

  if v_session.id is null then
    raise exception 'relay_session_not_found';
  end if;
  if v_session.status in ('revoked', 'terminated', 'expired') then
    raise exception 'relay_session_revoked';
  end if;
  if v_session.expires_at <= v_now then
    update public.browser_relay_sessions
    set status = 'expired', ended_at = coalesce(ended_at, v_now), end_reason = 'expired'
    where id = v_session.id;
    raise exception 'relay_session_expired';
  end if;

  select * into v_handoff
  from public.human_handoff_sessions
  where id = v_session.handoff_id;

  if v_handoff.id is null
     or v_handoff.status not in ('pending', 'in_progress')
     or v_handoff.expires_at <= v_now then
    raise exception 'relay_handoff_not_active';
  end if;

  update public.browser_relay_tickets
  set consumed_at = v_now
  where id = v_ticket.id;

  update public.browser_relay_sessions
  set status = 'active',
      started_at = coalesce(started_at, v_now)
  where id = v_session.id
  returning * into v_session;

  insert into public.organization_audit_events (
    organization_id, actor_member_id, actor_type, action, target_type, target_id, metadata
  )
  values (
    v_session.tenant_id, null, 'system', 'relay.session_connected', 'human_handoff',
    v_session.handoff_id::text,
    jsonb_build_object('relay_session_id', v_session.id, 'ticket_id', v_ticket.id)
  );

  return jsonb_build_object(
    'session_id', v_session.id,
    'handoff_id', v_session.handoff_id,
    'tenant_id', v_session.tenant_id,
    'customer_id', v_session.customer_id,
    'automation_job_id', v_session.automation_job_id,
    'mode', v_session.mode,
    'status', v_session.status,
    'expires_at', v_session.expires_at,
    'customer_auth_user_id', v_ticket.customer_auth_user_id,
    'ticket_id', v_ticket.id
  );
end;
$$;

create or replace function public.browser_relay_session_revoke(
  p_relay_session_id uuid,
  p_reason text default 'revoked'
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_row public.browser_relay_sessions;
  v_reason text := case
    when coalesce(p_reason, '') ~ '^[a-z][a-z0-9_]{0,63}$' then p_reason
    else 'revoked'
  end;
begin
  update public.browser_relay_sessions
  set status = case when status in ('pending', 'active') then 'revoked' else status end,
      ended_at = case when status in ('pending', 'active') then coalesce(ended_at, now()) else ended_at end,
      end_reason = case when status in ('pending', 'active') then v_reason else end_reason end
  where id = p_relay_session_id
  returning * into v_row;

  if v_row.id is null then
    raise exception 'relay_session_not_found';
  end if;

  insert into public.organization_audit_events (
    organization_id, actor_member_id, actor_type, action, target_type, target_id, metadata
  )
  values (
    v_row.tenant_id, null, 'system', 'relay.session_revoked', 'human_handoff',
    v_row.handoff_id::text,
    jsonb_build_object('relay_session_id', v_row.id, 'reason', v_reason)
  );
  return to_jsonb(v_row);
end;
$$;

create or replace function public.browser_relay_session_expire_due(
  p_now timestamptz default now()
)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_count integer := 0;
begin
  update public.browser_relay_sessions
  set status = 'expired',
      ended_at = coalesce(ended_at, v_now),
      end_reason = coalesce(end_reason, 'expired')
  where status in ('pending', 'active')
    and expires_at <= v_now;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Auto-revoke relay sessions when their human handoff leaves the active state.
create or replace function public.human_handoff_revoke_relay_sessions()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if new.status in ('completed', 'cancelled', 'expired')
     and old.status is distinct from new.status then
    update public.browser_relay_sessions
    set status = 'revoked',
        ended_at = coalesce(ended_at, now()),
        end_reason = ('handoff_' || new.status)::text
    where handoff_id = new.id
      and status in ('pending', 'active');
  end if;
  return new;
end;
$$;

create trigger human_handoff_revoke_relay_sessions_trigger
after update of status on public.human_handoff_sessions
for each row execute function public.human_handoff_revoke_relay_sessions();

revoke all on function public.browser_relay_session_create(uuid, text, integer) from public, anon, authenticated;
revoke all on function public.browser_relay_session_issue_ticket(uuid, text, uuid, integer) from public, anon, authenticated;
revoke all on function public.browser_relay_ticket_verify(text, uuid) from public, anon, authenticated;
revoke all on function public.browser_relay_session_revoke(uuid, text) from public, anon, authenticated;
revoke all on function public.browser_relay_session_expire_due(timestamptz) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.browser_relay_session_create(uuid, text, integer) to service_role;
    grant execute on function public.browser_relay_session_issue_ticket(uuid, text, uuid, integer) to service_role;
    grant execute on function public.browser_relay_ticket_verify(text, uuid) to service_role;
    grant execute on function public.browser_relay_session_revoke(uuid, text) to service_role;
    grant execute on function public.browser_relay_session_expire_due(timestamptz) to service_role;
  end if;
end
$$;
