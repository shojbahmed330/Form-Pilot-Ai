-- Decision #6: provider-neutral email workflow outbox + manual single-use expiring tokens.
-- Live delivery via Resend remains gated by domain/SPF/DKIM/DMARC verification
-- outside the database; this migration stores safe delivery/audit state only
-- and never stores raw action tokens or raw email bodies.

create table public.email_delivery_outbox (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid
    references public.organizations (id) on delete set null,
  purpose text not null
    check (
      purpose in (
        'staff_invitation',
        'customer_invitation',
        'email_verification',
        'password_reset',
        'security_alert',
        'consent_update',
        'application_status',
        'business_notification'
      )
    ),
  template_key text not null
    check (template_key ~ '^[a-z][a-z0-9_]{1,63}$'),
  recipient_email_hash text not null
    check (recipient_email_hash ~ '^[0-9a-f]{64}$'),
  recipient_domain text not null
    check (length(btrim(recipient_domain)) between 1 and 253),
  status text not null
    check (
      status in (
        'queued',
        'sent',
        'failed',
        'manual_required',
        'blocked_domain_unverified',
        'cancelled'
      )
    ),
  manual_token_required boolean not null default false,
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

create index email_delivery_outbox_org_created_idx
  on public.email_delivery_outbox (organization_id, created_at desc);
create index email_delivery_outbox_purpose_idx
  on public.email_delivery_outbox (purpose, status);

create trigger email_delivery_outbox_set_updated_at
before update on public.email_delivery_outbox
for each row execute function public.set_updated_at();

create table public.email_delivery_events (
  id uuid primary key default gen_random_uuid(),
  outbox_id uuid not null
    references public.email_delivery_outbox (id) on delete cascade,
  event text not null
    check (event ~ '^[a-z][a-z0-9_]{1,63}$'),
  metadata jsonb not null default '{}'::jsonb
    check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now()
);

create index email_delivery_events_outbox_idx
  on public.email_delivery_events (outbox_id, created_at asc);

create table public.manual_action_tokens (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique
    check (token_hash ~ '^[0-9a-f]{64}$'),
  purpose text not null
    check (
      purpose in (
        'staff_invitation',
        'customer_invitation',
        'email_verification',
        'password_reset',
        'security_action'
      )
    ),
  organization_id uuid
    references public.organizations (id) on delete set null,
  recipient_email_hash text
    check (recipient_email_hash is null or recipient_email_hash ~ '^[0-9a-f]{64}$'),
  status text not null default 'active'
    check (status in ('active', 'consumed', 'revoked', 'expired')),
  max_uses integer not null default 1 check (max_uses between 1 and 5),
  use_count integer not null default 0 check (use_count >= 0),
  expires_at timestamptz not null,
  created_by_member_id uuid
    references public.organization_members (id) on delete set null,
  created_at timestamptz not null default now(),
  consumed_at timestamptz,
  revoked_at timestamptz,
  constraint manual_action_tokens_use_count_bound check (use_count <= max_uses),
  constraint manual_action_tokens_expiry_order check (expires_at > created_at),
  constraint manual_action_tokens_consumed_shape check (status <> 'consumed' or consumed_at is not null),
  constraint manual_action_tokens_revoked_shape check (status <> 'revoked' or revoked_at is not null)
);

create index manual_action_tokens_expiry_idx
  on public.manual_action_tokens (expires_at)
  where status = 'active';

alter table public.email_delivery_outbox enable row level security;
alter table public.email_delivery_events enable row level security;
alter table public.manual_action_tokens enable row level security;

revoke all on table public.email_delivery_outbox from public;
revoke all on table public.email_delivery_events from public;
revoke all on table public.manual_action_tokens from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on table public.email_delivery_outbox from anon;
    revoke all on table public.email_delivery_events from anon;
    revoke all on table public.manual_action_tokens from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on table public.email_delivery_outbox from authenticated;
    revoke all on table public.email_delivery_events from authenticated;
    revoke all on table public.manual_action_tokens from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all privileges on table public.email_delivery_outbox to service_role;
    grant all privileges on table public.email_delivery_events to service_role;
    grant all privileges on table public.manual_action_tokens to service_role;
  end if;
end
$$;

create or replace function public.manual_action_token_register(
  p_token_hash text,
  p_purpose text,
  p_organization_id uuid default null,
  p_recipient_email_hash text default null,
  p_expires_at timestamptz default null,
  p_max_uses integer default 1,
  p_created_by_member_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_hash text := lower(nullif(btrim(coalesce(p_token_hash, '')), ''));
  v_row public.manual_action_tokens;
begin
  if v_hash is null or v_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'manual_token_hash_invalid';
  end if;
  if p_purpose is null or p_purpose not in (
    'staff_invitation', 'customer_invitation', 'email_verification', 'password_reset', 'security_action'
  ) then
    raise exception 'manual_token_purpose_invalid';
  end if;
  if p_expires_at is null
     or p_expires_at <= now()
     or p_expires_at > now() + interval '7 days' then
    raise exception 'manual_token_expiry_invalid';
  end if;
  if p_max_uses is null or p_max_uses < 1 or p_max_uses > 5 then
    raise exception 'manual_token_max_uses_invalid';
  end if;
  if p_recipient_email_hash is not null and p_recipient_email_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'manual_token_recipient_hash_invalid';
  end if;
  if p_organization_id is not null and not exists (
    select 1 from public.organizations where id = p_organization_id and status = 'active'
  ) then
    raise exception 'manual_token_organization_invalid';
  end if;
  if p_created_by_member_id is not null and p_organization_id is not null and not exists (
    select 1 from public.organization_members
    where id = p_created_by_member_id
      and organization_id = p_organization_id
      and status = 'active'
  ) then
    raise exception 'manual_token_creator_invalid';
  end if;

  insert into public.manual_action_tokens (
    token_hash, purpose, organization_id, recipient_email_hash,
    expires_at, max_uses, created_by_member_id
  )
  values (
    v_hash, p_purpose, p_organization_id, lower(p_recipient_email_hash),
    p_expires_at, p_max_uses, p_created_by_member_id
  )
  returning * into v_row;

  return to_jsonb(v_row) - 'token_hash';
end;
$$;

create or replace function public.manual_action_token_consume(
  p_token_hash text,
  p_purpose text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_hash text := lower(nullif(btrim(coalesce(p_token_hash, '')), ''));
  v_row public.manual_action_tokens;
  v_next_uses integer;
begin
  if v_hash is null or v_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'manual_token_invalid';
  end if;

  update public.manual_action_tokens
  set status = 'expired'
  where token_hash = v_hash
    and status = 'active'
    and expires_at <= now();

  select * into v_row
  from public.manual_action_tokens
  where token_hash = v_hash
    and purpose = p_purpose
    and status = 'active'
    and revoked_at is null
    and consumed_at is null
    and expires_at > now()
    and use_count < max_uses
  for update;

  if v_row.id is null then
    raise exception 'manual_token_invalid_or_expired';
  end if;

  v_next_uses := v_row.use_count + 1;
  update public.manual_action_tokens
  set use_count = v_next_uses,
      status = case when v_next_uses >= v_row.max_uses then 'consumed' else status end,
      consumed_at = case when v_next_uses >= v_row.max_uses then now() else consumed_at end
  where id = v_row.id
  returning * into v_row;

  return jsonb_build_object(
    'valid', true,
    'id', v_row.id,
    'purpose', v_row.purpose,
    'organization_id', v_row.organization_id,
    'expires_at', v_row.expires_at,
    'use_count', v_row.use_count,
    'status', v_row.status
  );
end;
$$;

create or replace function public.manual_action_token_revoke(
  p_token_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_hash text := lower(nullif(btrim(coalesce(p_token_hash, '')), ''));
  v_row public.manual_action_tokens;
begin
  update public.manual_action_tokens
  set status = 'revoked',
      revoked_at = now()
  where token_hash = v_hash
    and status = 'active'
  returning * into v_row;

  if v_row.id is null then
    raise exception 'manual_token_not_revocable';
  end if;
  return to_jsonb(v_row) - 'token_hash';
end;
$$;

revoke all on function public.manual_action_token_register(text, text, uuid, text, timestamptz, integer, uuid) from public, anon, authenticated;
revoke all on function public.manual_action_token_consume(text, text) from public, anon, authenticated;
revoke all on function public.manual_action_token_revoke(text) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.manual_action_token_register(text, text, uuid, text, timestamptz, integer, uuid) to service_role;
    grant execute on function public.manual_action_token_consume(text, text) to service_role;
    grant execute on function public.manual_action_token_revoke(text) to service_role;
  end if;
end
$$;
