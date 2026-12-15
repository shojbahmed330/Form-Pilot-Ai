-- Step 1G (local-safe): trusted scanner-only RPCs for document scan state.
-- Only the service role may call these. They atomically update immutable
-- version scan fields and move the storage object index entry from quarantine
-- to the clean bucket after a successful ClamAV scan.

create or replace function public.document_scan_mark_clean(
  p_document_version_id uuid,
  p_engine text,
  p_checked_at timestamptz,
  p_clean_bucket text,
  p_clean_path text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_version record;
  v_checked_at timestamptz := coalesce(p_checked_at, now());
begin
  select *
  into v_version
  from public.customer_document_versions
  where id = p_document_version_id
  for update;

  if v_version.id is null then
    raise exception 'document_version_not_found';
  end if;

  if p_engine is null or length(btrim(p_engine)) = 0 then
    raise exception 'scan_engine_required';
  end if;

  if p_clean_bucket is distinct from 'customer-document-vault' then
    raise exception 'scan_clean_bucket_invalid';
  end if;

  if p_clean_path is null
     or length(btrim(p_clean_path)) = 0
     or position('..' in p_clean_path) > 0
     or left(p_clean_path, length(v_version.customer_id::text) + 1)
        <> v_version.customer_id::text || '/' then
    raise exception 'scan_clean_path_invalid';
  end if;

  if v_version.scan_status in ('suspicious', 'malicious') then
    raise exception 'document_scan_blocked';
  end if;

  if v_version.scan_status = 'clean' then
    if v_version.clean_storage_bucket = p_clean_bucket
       and v_version.clean_storage_path = p_clean_path then
      return jsonb_build_object(
        'document_version_id', v_version.id,
        'scan_status', v_version.scan_status,
        'clean_storage_bucket', v_version.clean_storage_bucket,
        'clean_storage_path', v_version.clean_storage_path
      );
    end if;

    raise exception 'document_already_clean';
  end if;

  update public.customer_document_versions
  set scan_status = 'clean',
      scan_engine = btrim(p_engine),
      scan_checked_at = v_checked_at,
      clean_storage_bucket = p_clean_bucket,
      clean_storage_path = p_clean_path
  where id = v_version.id;

  insert into public.customer_document_objects (customer_id, bucket, object_path)
  values (v_version.customer_id, p_clean_bucket, p_clean_path)
  on conflict (bucket, object_path) do nothing;

  delete from public.customer_document_objects
  where customer_id = v_version.customer_id
    and bucket = v_version.storage_bucket
    and object_path = v_version.storage_path;

  return jsonb_build_object(
    'document_version_id', v_version.id,
    'scan_status', 'clean',
    'clean_storage_bucket', p_clean_bucket,
    'clean_storage_path', p_clean_path
  );
end;
$$;

create or replace function public.document_scan_mark_blocked(
  p_document_version_id uuid,
  p_status text,
  p_engine text,
  p_checked_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_version record;
  v_checked_at timestamptz := coalesce(p_checked_at, now());
begin
  if p_status is null or p_status not in ('suspicious', 'malicious') then
    raise exception 'scan_blocked_status_invalid';
  end if;

  if p_engine is null or length(btrim(p_engine)) = 0 then
    raise exception 'scan_engine_required';
  end if;

  select *
  into v_version
  from public.customer_document_versions
  where id = p_document_version_id
  for update;

  if v_version.id is null then
    raise exception 'document_version_not_found';
  end if;

  if v_version.scan_status = 'clean' then
    raise exception 'document_already_clean';
  end if;

  update public.customer_document_versions
  set scan_status = p_status,
      scan_engine = btrim(p_engine),
      scan_checked_at = v_checked_at
  where id = v_version.id;

  return jsonb_build_object(
    'document_version_id', v_version.id,
    'scan_status', p_status
  );
end;
$$;

create or replace function public.document_scan_mark_error(
  p_document_version_id uuid,
  p_engine text,
  p_checked_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_version record;
  v_checked_at timestamptz := coalesce(p_checked_at, now());
begin
  if p_engine is null or length(btrim(p_engine)) = 0 then
    raise exception 'scan_engine_required';
  end if;

  select *
  into v_version
  from public.customer_document_versions
  where id = p_document_version_id
  for update;

  if v_version.id is null then
    raise exception 'document_version_not_found';
  end if;

  -- Never downgrade a clean or blocked result; errors may only replace a
  -- pending/error state so a transient failure can be retried safely.
  if v_version.scan_status in ('clean', 'suspicious', 'malicious') then
    return jsonb_build_object(
      'document_version_id', v_version.id,
      'scan_status', v_version.scan_status
    );
  end if;

  update public.customer_document_versions
  set scan_status = 'error',
      scan_engine = btrim(p_engine),
      scan_checked_at = v_checked_at
  where id = v_version.id;

  return jsonb_build_object(
    'document_version_id', v_version.id,
    'scan_status', 'error'
  );
end;
$$;

comment on function public.document_scan_mark_clean(uuid, text, timestamptz, text, text) is
  'Service-role scanner RPC: marks a pending/error version clean, records the clean bucket/path, and moves the storage object index entry atomically.';

revoke all on function public.document_scan_mark_clean(uuid, text, timestamptz, text, text) from public;
revoke all on function public.document_scan_mark_blocked(uuid, text, text, timestamptz) from public;
revoke all on function public.document_scan_mark_error(uuid, text, timestamptz) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.document_scan_mark_clean(uuid, text, timestamptz, text, text) to service_role;
    grant execute on function public.document_scan_mark_blocked(uuid, text, text, timestamptz) to service_role;
    grant execute on function public.document_scan_mark_error(uuid, text, timestamptz) to service_role;
  end if;
end
$$;
