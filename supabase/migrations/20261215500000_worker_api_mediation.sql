-- Step 8/worker production mediation: durable job-token replay/revocation
-- state and API-only browser job claim/heartbeat RPCs. Worker processes never
-- receive service-role database credentials; the API mediates every state
-- change with short-lived EdDSA job tokens.

create table public.worker_job_token_replay (
  jti_hash text primary key check (jti_hash ~ '^[0-9a-f]{64}$'),
  job_id uuid
    references public.automation_jobs (id) on delete cascade,
  expires_at timestamptz not null,
  consumed_at timestamptz not null default now()
);

comment on table public.worker_job_token_replay is
  'Durable atomic JWT jti replay consumption. Stores SHA-256(jti) only, never raw tokens.';

create index worker_job_token_replay_expires_idx
  on public.worker_job_token_replay (expires_at);

create table public.worker_job_authorizations (
  job_id uuid primary key
    references public.automation_jobs (id) on delete cascade,
  authorization_version integer not null default 1 check (authorization_version > 0),
  revoked_at timestamptz,
  revoked_reason text
    check (revoked_reason is null or length(btrim(revoked_reason)) between 1 and 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint worker_job_authorizations_revoked_shape
    check (
      (revoked_at is null and revoked_reason is null)
      or (revoked_at is not null and revoked_reason is not null)
    )
);

comment on table public.worker_job_authorizations is
  'Current worker job authorization version for job-token revocation/supersession checks.';

create trigger worker_job_authorizations_set_updated_at
before update on public.worker_job_authorizations
for each row execute function public.set_updated_at();

alter table public.worker_job_token_replay enable row level security;
alter table public.worker_job_authorizations enable row level security;

revoke all on public.worker_job_token_replay from public, anon, authenticated;
revoke all on public.worker_job_authorizations from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all privileges on public.worker_job_token_replay to service_role;
    grant all privileges on public.worker_job_authorizations to service_role;
  end if;
end
$$;

create or replace function public.worker_job_authorization_ensure(p_job_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_row public.worker_job_authorizations;
begin
  if p_job_id is null then
    raise exception 'worker_job_authorization_invalid';
  end if;

  insert into public.worker_job_authorizations (job_id)
  values (p_job_id)
  on conflict (job_id) do nothing;

  select * into v_row
  from public.worker_job_authorizations
  where job_id = p_job_id;

  return jsonb_build_object(
    'job_id', v_row.job_id,
    'authorization_version', v_row.authorization_version,
    'revoked_at', v_row.revoked_at,
    'revoked_reason', v_row.revoked_reason
  );
end;
$$;

create or replace function public.worker_job_authorization_revoke(
  p_job_id uuid,
  p_reason text default 'revoked'
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_reason text := coalesce(nullif(btrim(p_reason), ''), 'revoked');
  v_row public.worker_job_authorizations;
begin
  if p_job_id is null or length(v_reason) > 200 then
    raise exception 'worker_job_authorization_invalid';
  end if;

  insert into public.worker_job_authorizations (
    job_id,
    authorization_version,
    revoked_at,
    revoked_reason
  )
  values (p_job_id, 1, now(), v_reason)
  on conflict (job_id) do update
  set authorization_version = public.worker_job_authorizations.authorization_version + 1,
      revoked_at = now(),
      revoked_reason = v_reason
  returning * into v_row;

  return jsonb_build_object(
    'job_id', v_row.job_id,
    'authorization_version', v_row.authorization_version,
    'revoked_at', v_row.revoked_at,
    'revoked_reason', v_row.revoked_reason
  );
end;
$$;

create or replace function public.worker_job_token_check_revocation(
  p_job_id uuid,
  p_authorization_version integer
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_row public.worker_job_authorizations;
begin
  if p_job_id is null
     or p_authorization_version is null
     or p_authorization_version < 1 then
    raise exception 'worker_job_authorization_invalid';
  end if;

  insert into public.worker_job_authorizations (job_id)
  values (p_job_id)
  on conflict (job_id) do nothing;

  select * into v_row
  from public.worker_job_authorizations
  where job_id = p_job_id;

  if v_row.revoked_at is not null then
    return 'revoked';
  end if;

  if v_row.authorization_version <> p_authorization_version then
    return 'superseded';
  end if;

  return 'active';
end;
$$;

create or replace function public.worker_job_token_consume_replay(
  p_jti_hash text,
  p_expires_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_hash text := lower(nullif(btrim(p_jti_hash), ''));
  v_rows integer := 0;
begin
  if v_hash is null
     or v_hash !~ '^[0-9a-f]{64}$'
     or p_expires_at is null then
    raise exception 'worker_replay_invalid';
  end if;

  insert into public.worker_job_token_replay (jti_hash, expires_at)
  values (v_hash, p_expires_at)
  on conflict (jti_hash) do nothing;

  get diagnostics v_rows = row_count;

  return jsonb_build_object('consumed', v_rows = 1);
end;
$$;

create or replace function public.worker_browser_job_claim(
  p_worker_id text,
  p_lease_ms integer default 120000
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_worker text := nullif(btrim(p_worker_id), '');
  v_now timestamptz := now();
  v_job public.automation_jobs;
  v_iteration integer;
begin
  if v_worker is null or length(v_worker) > 120 then
    raise exception 'automation_lease_worker_invalid';
  end if;

  if p_lease_ms is null or p_lease_ms < 1000 or p_lease_ms > 3600000 then
    raise exception 'automation_lease_duration_invalid';
  end if;

  for v_iteration in 1..10 loop
    select j.* into v_job
    from public.automation_jobs j
    where j.status = 'submitting'
      and j.next_run_at <= v_now
      and (j.lease_expires_at is null or j.lease_expires_at <= v_now)
      and exists (
        select 1
        from public.submission_attempts sa
        where sa.job_id = j.id
          and sa.status = 'authorized'
      )
    order by j.created_at
    for update skip locked
    limit 1;

    if v_job.id is null then
      return null;
    end if;

    if v_job.attempt >= v_job.max_attempts then
      update public.automation_jobs
      set status = 'failed',
          error_code = 'attempts_exhausted',
          lease_id = null,
          lease_owner = null,
          lease_expires_at = null,
          finished_at = v_now
      where id = v_job.id;
      continue;
    end if;

    update public.automation_jobs
    set attempt = attempt + 1,
        lease_id = gen_random_uuid(),
        lease_owner = v_worker,
        lease_expires_at = v_now + (p_lease_ms * interval '1 millisecond'),
        started_at = coalesce(started_at, v_now)
    where id = v_job.id
    returning * into v_job;

    return to_jsonb(v_job);
  end loop;

  return null;
end;
$$;

create or replace function public.worker_job_heartbeat(
  p_job_id uuid,
  p_lease_id uuid,
  p_lease_ms integer default 120000
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_job public.automation_jobs;
begin
  if p_job_id is null or p_lease_id is null then
    raise exception 'automation_job_lease_mismatch';
  end if;

  if p_lease_ms is null or p_lease_ms < 1000 or p_lease_ms > 3600000 then
    raise exception 'automation_lease_duration_invalid';
  end if;

  select * into v_job
  from public.automation_jobs
  where id = p_job_id
    and lease_id = p_lease_id
  for update;

  if v_job.id is null then
    raise exception 'automation_job_lease_mismatch';
  end if;

  if v_job.status not in ('submitting', 'filling', 'planning') then
    raise exception 'automation_job_not_active';
  end if;

  update public.automation_jobs
  set lease_expires_at = now() + (p_lease_ms * interval '1 millisecond')
  where id = p_job_id
  returning * into v_job;

  return to_jsonb(v_job);
end;
$$;

revoke all on function public.worker_job_authorization_ensure(uuid) from public, anon, authenticated;
revoke all on function public.worker_job_authorization_revoke(uuid, text) from public, anon, authenticated;
revoke all on function public.worker_job_token_check_revocation(uuid, integer) from public, anon, authenticated;
revoke all on function public.worker_job_token_consume_replay(text, timestamptz) from public, anon, authenticated;
revoke all on function public.worker_browser_job_claim(text, integer) from public, anon, authenticated;
revoke all on function public.worker_job_heartbeat(uuid, uuid, integer) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.worker_job_authorization_ensure(uuid) to service_role;
    grant execute on function public.worker_job_authorization_revoke(uuid, text) to service_role;
    grant execute on function public.worker_job_token_check_revocation(uuid, integer) to service_role;
    grant execute on function public.worker_job_token_consume_replay(text, timestamptz) to service_role;
    grant execute on function public.worker_browser_job_claim(text, integer) to service_role;
    grant execute on function public.worker_job_heartbeat(uuid, uuid, integer) to service_role;
  end if;
end
$$;
