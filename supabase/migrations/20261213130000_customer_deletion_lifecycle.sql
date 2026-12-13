-- Local-only Phase 2 customer account deletion lifecycle.
--
-- This migration must not be applied to hosted Supabase without separate
-- approval. It creates durable deletion requests/jobs/steps, minimal recovery
-- tombstones, storage-deletion tracking, and the trusted RPCs used by the
-- server-side deletion worker.
--
-- It does not physically delete managed Supabase backups. Backup expiry is a
-- provider-controlled operation and remains conditional unless the provider
-- supports per-customer selective deletion.

create table public.customer_document_objects (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null
    references public.customer_identities (id) on delete cascade,
  bucket text not null check (length(btrim(bucket)) > 0),
  object_path text not null
    check (length(btrim(object_path)) > 0)
    check (object_path !~ '(^|/)\.\.(/|$)'),
  created_at timestamptz not null default now(),
  constraint customer_document_objects_bucket_path_key unique (bucket, object_path)
);

comment on table public.customer_document_objects is
  'Minimal Storage object index used to enumerate and verify customer deletion. Object content remains in Storage; this table stores no document content.';

create index customer_document_objects_customer_idx
  on public.customer_document_objects (customer_id);

create table public.customer_deletion_requests (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid,
  initiated_by text not null
    check (initiated_by in ('customer', 'system')),
  initiating_tenant_id uuid,
  initiating_shop_id uuid,
  state text not null default 'requested'
    check (
      state in (
        'requested',
        'access_revoked',
        'processing',
        'storage_cleanup_pending',
        'database_cleanup_pending',
        'backup_expiration_pending',
        'verification_pending',
        'completed',
        'failed',
        'requires_attention'
      )
    ),
  requested_at timestamptz not null default now(),
  deadline_at timestamptz not null,
  deadline_breached_at timestamptz,
  completed_at timestamptz,
  failure_code text,
  verification_status text not null default 'pending'
    check (verification_status in ('pending', 'verified', 'failed')),
  backup_status text not null default 'pending'
    check (
      backup_status in (
        'pending',
        'provider_expiry_unverified',
        'verified',
        'not_guaranteed'
      )
    ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint customer_deletion_requests_deadline_max_7_days
    check (
      deadline_at > requested_at
      and deadline_at <= requested_at + interval '7 days'
    ),
  constraint customer_deletion_requests_breach_after_deadline
    check (deadline_breached_at is null or deadline_breached_at >= deadline_at),
  constraint customer_deletion_requests_completed_after_request
    check (completed_at is null or completed_at >= requested_at)
);

comment on table public.customer_deletion_requests is
  'Durable customer deletion request. customer_id is cleared after finalization; the external ledger and keyed tombstone retain only what restore protection requires.';

-- One active request per customer. A completed request clears customer_id.
create unique index customer_deletion_requests_active_customer_key
  on public.customer_deletion_requests (customer_id)
  where customer_id is not null;

create index customer_deletion_requests_state_deadline_idx
  on public.customer_deletion_requests (state, deadline_at);

create table public.customer_deletion_jobs (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null unique
    references public.customer_deletion_requests (id) on delete cascade,
  customer_id uuid not null,
  state text not null default 'requested'
    check (
      state in (
        'requested',
        'access_revoked',
        'processing',
        'storage_cleanup_pending',
        'database_cleanup_pending',
        'backup_expiration_pending',
        'verification_pending',
        'completed',
        'failed',
        'requires_attention'
      )
    ),
  attempt integer not null default 1 check (attempt >= 1),
  max_attempts integer not null default 6 check (max_attempts >= 1),
  next_attempt_at timestamptz not null default now(),
  lease_owner text,
  lease_expires_at timestamptz,
  last_error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint customer_deletion_jobs_lease_pair
    check ((lease_owner is null) = (lease_expires_at is null))
);

comment on table public.customer_deletion_jobs is
  'One durable, retryable deletion job per request. Leases prevent concurrent destructive execution.';

create index customer_deletion_jobs_ready_idx
  on public.customer_deletion_jobs (next_attempt_at)
  where lease_expires_at is null;

create table public.customer_deletion_steps (
  request_id uuid not null
    references public.customer_deletion_requests (id) on delete cascade,
  step text not null
    check (
      step in (
        'access_revocation',
        'auth_deletion',
        'storage_cleanup',
        'database_cleanup',
        'backup_expiration',
        'verification'
      )
    ),
  status text not null default 'pending'
    check (status in ('pending', 'running', 'completed', 'failed', 'requires_attention')),
  attempt integer not null default 1 check (attempt >= 1),
  last_error_code text,
  updated_at timestamptz not null default now(),
  primary key (request_id, step)
);

comment on table public.customer_deletion_steps is
  'Per-step idempotency and retry state. Completed steps are skipped after a worker restart.';

create table public.customer_deletion_storage_targets (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null
    references public.customer_deletion_requests (id) on delete cascade,
  bucket text not null check (length(btrim(bucket)) > 0),
  object_path text not null
    check (length(btrim(object_path)) > 0)
    check (object_path !~ '(^|/)\.\.(/|$)'),
  status text not null default 'pending'
    check (status in ('pending', 'deleted', 'absent', 'failed')),
  attempt integer not null default 0 check (attempt >= 0),
  last_error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint customer_deletion_storage_targets_key
    unique (request_id, bucket, object_path)
);

comment on table public.customer_deletion_storage_targets is
  'Storage deletion work items. Paths are opaque and contain no customer profile values.';

create index customer_deletion_storage_targets_status_idx
  on public.customer_deletion_storage_targets (request_id, status);

create table public.customer_deletion_tombstones (
  request_id uuid primary key
    references public.customer_deletion_requests (id) on delete cascade,
  customer_reference_hash text not null
    check (customer_reference_hash ~ '^[0-9a-f]{64}$'),
  completed_at timestamptz not null,
  verification_status text not null
    check (verification_status in ('pending', 'verified', 'failed')),
  backup_status text not null
    check (
      backup_status in (
        'pending',
        'provider_expiry_unverified',
        'verified',
        'not_guaranteed'
      )
    ),
  deadline_breached boolean not null default false,
  created_at timestamptz not null default now()
);

comment on table public.customer_deletion_tombstones is
  'Minimal completion evidence. Stores a keyed customer hash, never the raw Customer ID or profile/document data.';

create table public.customer_deletion_audit (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null,
  customer_reference_hash text not null
    check (customer_reference_hash ~ '^[0-9a-f]{64}$'),
  event text not null check (length(btrim(event)) > 0),
  step text,
  detail_code text,
  occurred_at timestamptz not null default now()
);

comment on table public.customer_deletion_audit is
  'Append-only deletion operation audit. Rows contain event codes and a keyed hash, not customer PII.';

create index customer_deletion_audit_request_time_idx
  on public.customer_deletion_audit (request_id, occurred_at);

create trigger customer_deletion_requests_set_updated_at
before update on public.customer_deletion_requests
for each row execute function public.set_updated_at();

create trigger customer_deletion_jobs_set_updated_at
before update on public.customer_deletion_jobs
for each row execute function public.set_updated_at();

create trigger customer_deletion_storage_targets_set_updated_at
before update on public.customer_deletion_storage_targets
for each row execute function public.set_updated_at();

alter table public.customer_document_objects enable row level security;
alter table public.customer_deletion_requests enable row level security;
alter table public.customer_deletion_jobs enable row level security;
alter table public.customer_deletion_steps enable row level security;
alter table public.customer_deletion_storage_targets enable row level security;
alter table public.customer_deletion_tombstones enable row level security;
alter table public.customer_deletion_audit enable row level security;

-- No authenticated policies are created for deletion tables. These tables are
-- service-role/trusted-worker only. RLS remains deny-by-default for clients.

create or replace function public.customer_deletion_is_pending(p_customer_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select exists (
    select 1
    from public.customer_deletion_requests r
    where r.customer_id = p_customer_id
  );
$$;

comment on function public.customer_deletion_is_pending(uuid) is
  'True while a customer deletion request exists. Used by RLS to block all customer/shop access immediately.';

revoke all on function public.customer_deletion_is_pending(uuid) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.customer_deletion_is_pending(uuid) to authenticated;
  end if;
end
$$;

create or replace function public.customer_deletion_revoke_access(p_customer_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_grants integer := 0;
  v_links integer := 0;
begin
  update public.shop_access_grants
  set status = 'revoked',
      revoked_at = coalesce(revoked_at, now()),
      updated_at = now()
  where customer_id = p_customer_id
    and status = 'active';

  get diagnostics v_grants = row_count;

  update public.shop_customer_links
  set status = 'closed',
      updated_at = now()
  where customer_id = p_customer_id
    and status <> 'closed';

  get diagnostics v_links = row_count;

  return jsonb_build_object(
    'revoked_grants', v_grants,
    'closed_links', v_links
  );
end;
$$;

comment on function public.customer_deletion_revoke_access(uuid) is
  'Immediately revokes every shop grant and closes every shop link for one permanent customer.';

create or replace function public.customer_deletion_storage_buckets(p_customer_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select jsonb_build_object(
    'buckets',
    coalesce(
      jsonb_agg(distinct o.bucket order by o.bucket),
      '[]'::jsonb
    )
  )
  from public.customer_document_objects o
  where o.customer_id = p_customer_id;
$$;

create or replace function public.customer_deletion_storage_targets(p_customer_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select jsonb_build_object(
    'targets',
    coalesce(
      jsonb_agg(
        jsonb_build_object('bucket', o.bucket, 'object_path', o.object_path)
        order by o.bucket, o.object_path
      ),
      '[]'::jsonb
    )
  )
  from public.customer_document_objects o
  where o.customer_id = p_customer_id;
$$;

create or replace function public.customer_deletion_purge(p_customer_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_fields integer := 0;
  v_versions integer := 0;
  v_grants integer := 0;
  v_links integer := 0;
  v_identities integer := 0;
  v_documents integer := 0;
begin
  delete from public.customer_profile_fields
  where customer_id = p_customer_id;
  get diagnostics v_fields = row_count;

  delete from public.customer_profile_versions
  where customer_id = p_customer_id;
  get diagnostics v_versions = row_count;

  delete from public.shop_access_grants
  where customer_id = p_customer_id;
  get diagnostics v_grants = row_count;

  delete from public.shop_customer_links
  where customer_id = p_customer_id;
  get diagnostics v_links = row_count;

  delete from public.customer_document_objects
  where customer_id = p_customer_id;
  get diagnostics v_documents = row_count;

  delete from public.customer_identities
  where id = p_customer_id;
  get diagnostics v_identities = row_count;

  return jsonb_build_object(
    'profile_fields', v_fields,
    'profile_versions', v_versions,
    'grants', v_grants,
    'links', v_links,
    'identities', v_identities,
    'documents', v_documents
  );
end;
$$;

comment on function public.customer_deletion_purge(uuid) is
  'Transactional deletion of profile, authorization, document-index, and permanent identity rows for one customer. Storage objects must already be deleted through the Storage API.';

create or replace function public.customer_deletion_verify(p_customer_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select jsonb_build_object(
    'profile_fields',
    (select count(*) from public.customer_profile_fields where customer_id = p_customer_id),
    'profile_versions',
    (select count(*) from public.customer_profile_versions where customer_id = p_customer_id),
    'grants',
    (select count(*) from public.shop_access_grants where customer_id = p_customer_id),
    'links',
    (select count(*) from public.shop_customer_links where customer_id = p_customer_id),
    'identities',
    (select count(*) from public.customer_identities where id = p_customer_id),
    'documents',
    (select count(*) from public.customer_document_objects where customer_id = p_customer_id)
  );
$$;

create or replace function public.customer_deletion_create_request(
  p_request_id uuid,
  p_job_id uuid,
  p_customer_id uuid,
  p_initiating_tenant_id uuid default null,
  p_initiating_shop_id uuid default null,
  p_requested_at timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_request_id uuid;
  v_created boolean := false;
  v_deadline timestamptz := p_requested_at + interval '7 days';
begin
  insert into public.customer_deletion_requests (
    id,
    customer_id,
    initiated_by,
    initiating_tenant_id,
    initiating_shop_id,
    state,
    requested_at,
    deadline_at
  )
  values (
    p_request_id,
    p_customer_id,
    'customer',
    p_initiating_tenant_id,
    p_initiating_shop_id,
    'requested',
    p_requested_at,
    v_deadline
  )
  on conflict (customer_id) where customer_id is not null do nothing
  returning id into v_request_id;

  if v_request_id is null then
    select id into v_request_id
    from public.customer_deletion_requests
    where customer_id = p_customer_id;

    return jsonb_build_object(
      'created', false,
      'request_id', v_request_id
    );
  end if;

  v_created := true;

  insert into public.customer_deletion_jobs (
    id,
    request_id,
    customer_id,
    state,
    attempt,
    max_attempts,
    next_attempt_at,
    created_at,
    updated_at
  )
  values (
    p_job_id,
    v_request_id,
    p_customer_id,
    'requested',
    1,
    6,
    p_requested_at,
    p_requested_at,
    p_requested_at
  );

  insert into public.customer_deletion_steps (request_id, step, status, attempt, updated_at)
  values
    (v_request_id, 'access_revocation', 'pending', 1, p_requested_at),
    (v_request_id, 'auth_deletion', 'pending', 1, p_requested_at),
    (v_request_id, 'storage_cleanup', 'pending', 1, p_requested_at),
    (v_request_id, 'database_cleanup', 'pending', 1, p_requested_at),
    (v_request_id, 'backup_expiration', 'pending', 1, p_requested_at),
    (v_request_id, 'verification', 'pending', 1, p_requested_at);

  return jsonb_build_object(
    'created', v_created,
    'request_id', v_request_id
  );
end;
$$;

create or replace function public.customer_deletion_claim_job(
  p_worker_id text,
  p_lease_ms integer default 60000
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_job jsonb;
begin
  update public.customer_deletion_jobs j
  set lease_owner = p_worker_id,
      lease_expires_at = now() + make_interval(secs => p_lease_ms::double precision / 1000.0),
      updated_at = now()
  where j.id = (
    select candidate.id
    from public.customer_deletion_jobs candidate
    join public.customer_deletion_requests r on r.id = candidate.request_id
    where candidate.next_attempt_at <= now()
      and (candidate.lease_expires_at is null or candidate.lease_expires_at <= now())
      and candidate.state not in ('completed', 'failed', 'requires_attention')
      and r.state not in ('completed', 'failed', 'requires_attention')
    order by candidate.next_attempt_at, candidate.created_at
    for update skip locked
    limit 1
  )
  returning to_jsonb(customer_deletion_jobs) into v_job;

  return v_job;
end;
$$;

create or replace function public.customer_deletion_renew_lease(
  p_job_id uuid,
  p_worker_id text,
  p_lease_ms integer default 60000
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_updated integer := 0;
begin
  update public.customer_deletion_jobs
  set lease_expires_at = now() + make_interval(secs => p_lease_ms::double precision / 1000.0),
      updated_at = now()
  where id = p_job_id
    and lease_owner = p_worker_id
    and lease_expires_at > now();

  get diagnostics v_updated = row_count;

  return v_updated = 1;
end;
$$;

create or replace function public.customer_deletion_release_job(
  p_job_id uuid,
  p_worker_id text,
  p_attempt integer,
  p_next_attempt_at timestamptz,
  p_state text,
  p_error_code text default null
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  update public.customer_deletion_jobs
  set attempt = p_attempt,
      next_attempt_at = p_next_attempt_at,
      state = p_state,
      lease_owner = null,
      lease_expires_at = null,
      last_error_code = p_error_code,
      updated_at = now()
  where id = p_job_id
    and lease_owner = p_worker_id;
end;
$$;

create or replace function public.customer_deletion_set_step(
  p_request_id uuid,
  p_step text,
  p_status text,
  p_attempt integer,
  p_error_code text default null
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  insert into public.customer_deletion_steps (
    request_id,
    step,
    status,
    attempt,
    last_error_code,
    updated_at
  )
  values (p_request_id, p_step, p_status, p_attempt, p_error_code, now())
  on conflict (request_id, step) do update
  set status = excluded.status,
      attempt = excluded.attempt,
      last_error_code = excluded.last_error_code,
      updated_at = now();
end;
$$;

create or replace function public.customer_deletion_upsert_storage_targets(
  p_request_id uuid,
  p_targets jsonb
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  insert into public.customer_deletion_storage_targets (
    request_id,
    bucket,
    object_path
  )
  select
    p_request_id,
    target ->> 'bucket',
    target ->> 'object_path'
  from jsonb_array_elements(p_targets) as target
  on conflict (request_id, bucket, object_path) do nothing;
end;
$$;

create or replace function public.customer_deletion_mark_storage_target(
  p_request_id uuid,
  p_bucket text,
  p_object_path text,
  p_status text,
  p_attempt integer,
  p_error_code text default null
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  update public.customer_deletion_storage_targets
  set status = p_status,
      attempt = p_attempt,
      last_error_code = p_error_code,
      updated_at = now()
  where request_id = p_request_id
    and bucket = p_bucket
    and object_path = p_object_path;
end;
$$;

create or replace function public.customer_deletion_mark_deadline_breached(p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  update public.customer_deletion_requests
  set deadline_breached_at = coalesce(deadline_breached_at, now()),
      updated_at = now()
  where id = p_request_id;
end;
$$;

create or replace function public.customer_deletion_finalize(
  p_request_id uuid,
  p_customer_reference_hash text,
  p_completed_at timestamptz default now(),
  p_backup_status text default 'provider_expiry_unverified'
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_request public.customer_deletion_requests%rowtype;
  v_deadline_breached boolean;
begin
  select *
  into v_request
  from public.customer_deletion_requests
  where id = p_request_id
  for update;

  if not found then
    raise exception 'deletion_request_not_found';
  end if;

  if v_request.customer_id is not null then
    if exists (
      select 1 from public.customer_identities where id = v_request.customer_id
    ) then
      raise exception 'customer_data_still_present';
    end if;

    if exists (
      select 1 from public.customer_document_objects where customer_id = v_request.customer_id
    ) then
      raise exception 'customer_documents_still_present';
    end if;

    if exists (
      select 1 from public.customer_profile_fields where customer_id = v_request.customer_id
    ) or exists (
      select 1 from public.customer_profile_versions where customer_id = v_request.customer_id
    ) or exists (
      select 1 from public.shop_access_grants where customer_id = v_request.customer_id
    ) or exists (
      select 1 from public.shop_customer_links where customer_id = v_request.customer_id
    ) then
      raise exception 'customer_data_still_present';
    end if;
  end if;

  v_deadline_breached :=
    v_request.deadline_breached_at is not null
    or p_completed_at >= v_request.deadline_at;

  update public.customer_deletion_requests
  set state = 'completed',
      customer_id = null,
      completed_at = p_completed_at,
      verification_status = 'verified',
      backup_status = p_backup_status,
      deadline_breached_at = case
        when v_deadline_breached then coalesce(deadline_breached_at, p_completed_at)
        else deadline_breached_at
      end,
      updated_at = now()
  where id = p_request_id;

  delete from public.customer_deletion_jobs where request_id = p_request_id;
  delete from public.customer_deletion_steps where request_id = p_request_id;
  delete from public.customer_deletion_storage_targets where request_id = p_request_id;

  insert into public.customer_deletion_tombstones (
    request_id,
    customer_reference_hash,
    completed_at,
    verification_status,
    backup_status,
    deadline_breached
  )
  values (
    p_request_id,
    p_customer_reference_hash,
    p_completed_at,
    'verified',
    p_backup_status,
    v_deadline_breached
  )
  on conflict (request_id) do nothing;

  insert into public.customer_deletion_audit (
    request_id,
    customer_reference_hash,
    event,
    detail_code,
    occurred_at
  )
  values (
    p_request_id,
    p_customer_reference_hash,
    'deletion_completed',
    case when v_deadline_breached then 'deadline_breached' else null end,
    p_completed_at
  );

  return jsonb_build_object(
    'request_id', p_request_id,
    'completed_at', p_completed_at,
    'verification_status', 'verified',
    'backup_status', p_backup_status,
    'deadline_breached', v_deadline_breached
  );
end;
$$;

create or replace function public.customer_deletion_reinstall_block(
  p_request_id uuid,
  p_customer_id uuid,
  p_requested_at timestamptz,
  p_deadline_at timestamptz
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_created boolean := false;
  v_request_id uuid;
begin
  insert into public.customer_deletion_requests (
    id,
    customer_id,
    initiated_by,
    state,
    requested_at,
    deadline_at
  )
  values (
    p_request_id,
    p_customer_id,
    'system',
    'requested',
    p_requested_at,
    p_deadline_at
  )
  on conflict (customer_id) where customer_id is not null do nothing
  returning id into v_request_id;

  if v_request_id is not null then
    v_created := true;

    insert into public.customer_deletion_jobs (
      request_id,
      customer_id,
      state,
      attempt,
      max_attempts,
      next_attempt_at
    )
    values (
      v_request_id,
      p_customer_id,
      'requested',
      1,
      6,
      now()
    );

    insert into public.customer_deletion_steps (request_id, step, status, attempt)
    values
      (v_request_id, 'access_revocation', 'pending', 1),
      (v_request_id, 'auth_deletion', 'pending', 1),
      (v_request_id, 'storage_cleanup', 'pending', 1),
      (v_request_id, 'database_cleanup', 'pending', 1),
      (v_request_id, 'backup_expiration', 'pending', 1),
      (v_request_id, 'verification', 'pending', 1);
  end if;

  return v_created;
end;
$$;

revoke all on function public.customer_deletion_revoke_access(uuid) from public;
revoke all on function public.customer_deletion_storage_buckets(uuid) from public;
revoke all on function public.customer_deletion_storage_targets(uuid) from public;
revoke all on function public.customer_deletion_purge(uuid) from public;
revoke all on function public.customer_deletion_verify(uuid) from public;
revoke all on function public.customer_deletion_create_request(uuid, uuid, uuid, uuid, uuid, timestamptz) from public;
revoke all on function public.customer_deletion_claim_job(text, integer) from public;
revoke all on function public.customer_deletion_renew_lease(uuid, text, integer) from public;
revoke all on function public.customer_deletion_release_job(uuid, text, integer, timestamptz, text, text) from public;
revoke all on function public.customer_deletion_set_step(uuid, text, text, integer, text) from public;
revoke all on function public.customer_deletion_upsert_storage_targets(uuid, jsonb) from public;
revoke all on function public.customer_deletion_mark_storage_target(uuid, text, text, text, integer, text) from public;
revoke all on function public.customer_deletion_mark_deadline_breached(uuid) from public;
revoke all on function public.customer_deletion_finalize(uuid, text, timestamptz, text) from public;
revoke all on function public.customer_deletion_reinstall_block(uuid, uuid, timestamptz, timestamptz) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all privileges on public.customer_document_objects to service_role;
    grant all privileges on public.customer_deletion_requests to service_role;
    grant all privileges on public.customer_deletion_jobs to service_role;
    grant all privileges on public.customer_deletion_steps to service_role;
    grant all privileges on public.customer_deletion_storage_targets to service_role;
    grant all privileges on public.customer_deletion_tombstones to service_role;
    grant all privileges on public.customer_deletion_audit to service_role;

    grant execute on function public.customer_deletion_revoke_access(uuid) to service_role;
    grant execute on function public.customer_deletion_storage_buckets(uuid) to service_role;
    grant execute on function public.customer_deletion_storage_targets(uuid) to service_role;
    grant execute on function public.customer_deletion_purge(uuid) to service_role;
    grant execute on function public.customer_deletion_verify(uuid) to service_role;
    grant execute on function public.customer_deletion_create_request(uuid, uuid, uuid, uuid, uuid, timestamptz) to service_role;
    grant execute on function public.customer_deletion_claim_job(text, integer) to service_role;
    grant execute on function public.customer_deletion_renew_lease(uuid, text, integer) to service_role;
    grant execute on function public.customer_deletion_release_job(uuid, text, integer, timestamptz, text, text) to service_role;
    grant execute on function public.customer_deletion_set_step(uuid, text, text, integer, text) to service_role;
    grant execute on function public.customer_deletion_upsert_storage_targets(uuid, jsonb) to service_role;
    grant execute on function public.customer_deletion_mark_storage_target(uuid, text, text, text, integer, text) to service_role;
    grant execute on function public.customer_deletion_mark_deadline_breached(uuid) to service_role;
    grant execute on function public.customer_deletion_finalize(uuid, text, timestamptz, text) to service_role;
    grant execute on function public.customer_deletion_reinstall_block(uuid, uuid, timestamptz, timestamptz) to service_role;
  end if;
end
$$;
