-- Step 6/7 follow-up: secure remote handoff tokens and completion flow.
-- Tokens are opaque 32-byte base64url values hashed with SHA-256 before
-- storage; raw tokens and OTP/password values are never stored or logged.

create table public.human_handoff_tokens (
  id uuid primary key default gen_random_uuid(),
  handoff_id uuid not null unique
    references public.human_handoff_sessions (id) on delete restrict,
  tenant_id uuid not null
    references public.organizations (id) on delete restrict,
  customer_id uuid not null
    references public.customer_identities (id) on delete restrict,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint human_handoff_tokens_expiry_order check (expires_at > created_at)
);

comment on table public.human_handoff_tokens is
  'Hash-only short-lived remote handoff tokens. One active token per handoff; raw tokens never stored.';

create index human_handoff_tokens_handoff_idx
  on public.human_handoff_tokens (handoff_id);
create index human_handoff_tokens_expiry_idx
  on public.human_handoff_tokens (expires_at)
  where consumed_at is null;

alter table public.human_handoff_tokens enable row level security;

create or replace function public.human_handoff_issue_remote_token(
  p_handoff_id uuid,
  p_token_hash text,
  p_expires_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_hash text := lower(nullif(btrim(p_token_hash), ''));
  v_handoff public.human_handoff_sessions;
  v_token_id uuid;
  v_expires_at timestamptz := p_expires_at;
begin
  if p_handoff_id is null
     or v_hash is null
     or v_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'human_handoff_token_invalid';
  end if;

  if v_expires_at is null or v_expires_at <= now() then
    raise exception 'human_handoff_token_expired';
  end if;

  select * into v_handoff
  from public.human_handoff_sessions
  where id = p_handoff_id
  for update;

  if v_handoff.id is null then
    raise exception 'human_handoff_not_found';
  end if;

  if v_handoff.mode <> 'remote_handoff' then
    raise exception 'human_handoff_mode_invalid';
  end if;

  if v_handoff.status not in ('pending', 'in_progress') then
    raise exception 'human_handoff_not_active';
  end if;

  if v_handoff.expires_at <= now() then
    raise exception 'human_handoff_expired';
  end if;

  if v_expires_at > v_handoff.expires_at then
    raise exception 'human_handoff_token_expiry_invalid';
  end if;

  insert into public.human_handoff_tokens (
    handoff_id,
    tenant_id,
    customer_id,
    token_hash,
    expires_at
  )
  values (
    v_handoff.id,
    v_handoff.tenant_id,
    v_handoff.customer_id,
    v_hash,
    v_expires_at
  )
  on conflict (handoff_id) do update
  set token_hash = excluded.token_hash,
      expires_at = excluded.expires_at,
      consumed_at = null,
      created_at = now()
  returning id into v_token_id;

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
    v_handoff.tenant_id,
    null,
    'system',
    'handoff.remote_token_issued',
    'human_handoff',
    v_handoff.id::text,
    jsonb_build_object(
      'handoff_type', v_handoff.handoff_type,
      'mode', v_handoff.mode,
      'expires_at', v_expires_at
    )
  );

  return jsonb_build_object(
    'ok', true,
    'token_id', v_token_id,
    'handoff_id', v_handoff.id,
    'expires_at', v_expires_at
  );
end;
$$;

create or replace function public.human_handoff_redeem_remote_token_internal(
  p_handoff_id uuid,
  p_customer_id uuid,
  p_token_hash text,
  p_customer_user_id uuid,
  p_evidence_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_hash text := lower(nullif(btrim(p_token_hash), ''));
  v_evidence text := lower(nullif(btrim(p_evidence_hash), ''));
  v_handoff public.human_handoff_sessions;
  v_token public.human_handoff_tokens;
begin
  if p_handoff_id is null or p_customer_id is null or p_customer_user_id is null then
    raise exception 'human_handoff_token_invalid';
  end if;

  if v_hash is null or v_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'human_handoff_token_invalid';
  end if;

  if v_evidence is not null and v_evidence !~ '^[0-9a-f]{64}$' then
    raise exception 'human_handoff_completion_invalid';
  end if;

  select * into v_handoff
  from public.human_handoff_sessions
  where id = p_handoff_id
    and customer_id = p_customer_id
  for update;

  if v_handoff.id is null then
    raise exception 'human_handoff_not_found';
  end if;

  if v_handoff.mode <> 'remote_handoff' then
    raise exception 'human_handoff_mode_invalid';
  end if;

  if v_handoff.status not in ('pending', 'in_progress') then
    raise exception 'human_handoff_not_active';
  end if;

  if v_handoff.expires_at <= now() then
    raise exception 'human_handoff_expired';
  end if;

  select * into v_token
  from public.human_handoff_tokens
  where handoff_id = v_handoff.id
    and customer_id = p_customer_id
    and token_hash = v_hash
  for update;

  if v_token.id is null or v_token.consumed_at is not null then
    raise exception 'human_handoff_token_invalid';
  end if;

  if v_token.expires_at <= now() then
    raise exception 'human_handoff_token_expired';
  end if;

  update public.human_handoff_tokens
  set consumed_at = now()
  where id = v_token.id;

  update public.human_handoff_sessions
  set status = 'completed',
      completed_at = now(),
      completed_by_type = 'customer',
      completed_by_member_id = null,
      completed_by_customer_user_id = p_customer_user_id,
      evidence_hash = v_evidence
  where id = v_handoff.id
  returning * into v_handoff;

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
    v_handoff.tenant_id,
    null,
    'customer',
    'handoff.remote_token_redeemed',
    'human_handoff',
    v_handoff.id::text,
    jsonb_build_object(
      'handoff_type', v_handoff.handoff_type,
      'mode', v_handoff.mode,
      'status', v_handoff.status
    )
  );

  return to_jsonb(v_handoff);
end;
$$;

create or replace function public.human_handoff_redeem_remote_token(
  p_handoff_id uuid,
  p_customer_id uuid,
  p_token_hash text,
  p_customer_user_id uuid,
  p_evidence_hash text default null
)
returns jsonb
language sql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select public.human_handoff_redeem_remote_token_internal(
    p_handoff_id,
    p_customer_id,
    p_token_hash,
    p_customer_user_id,
    p_evidence_hash
  );
$$;

create or replace function public.customer_human_handoff_complete_remote(
  p_handoff_id uuid,
  p_token_hash text,
  p_evidence_hash text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_customer_id uuid := app.current_customer_id();
  v_customer_user_id uuid := nullif(app.claim_text('sub'), '')::uuid;
  v_handoff jsonb;
begin
  if v_customer_id is null or app.current_role() <> 'customer' then
    raise exception 'customer_auth_required';
  end if;

  if public.customer_deletion_is_pending(v_customer_id) then
    raise exception 'customer_deletion_pending';
  end if;

  if v_customer_user_id is null then
    raise exception 'customer_auth_required';
  end if;

  v_handoff := public.human_handoff_redeem_remote_token_internal(
    p_handoff_id,
    v_customer_id,
    p_token_hash,
    v_customer_user_id,
    p_evidence_hash
  );

  return jsonb_build_object(
    'ok', true,
    'handoff_id', v_handoff ->> 'id',
    'status', v_handoff ->> 'status',
    'completed_at', v_handoff ->> 'completed_at'
  );
end;
$$;

revoke all on public.human_handoff_tokens from public, anon, authenticated;
revoke all on function public.human_handoff_issue_remote_token(uuid, text, timestamptz)
  from public, anon, authenticated;
revoke all on function public.human_handoff_redeem_remote_token_internal(
  uuid, uuid, text, uuid, text
) from public, anon, authenticated, service_role;
revoke all on function public.human_handoff_redeem_remote_token(
  uuid, uuid, text, uuid, text
) from public, anon, authenticated;
revoke all on function public.customer_human_handoff_complete_remote(uuid, text, text)
  from public, anon;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.human_handoff_issue_remote_token(uuid, text, timestamptz)
      to service_role;
    grant execute on function public.human_handoff_redeem_remote_token(uuid, uuid, text, uuid, text)
      to service_role;
  end if;

  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.customer_human_handoff_complete_remote(uuid, text, text)
      to authenticated;
  end if;
end
$$;
