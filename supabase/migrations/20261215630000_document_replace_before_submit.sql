-- Owner decision 2026-12-27: before application submission a customer may
-- replace a vault document; only the final copy is kept (old versions and
-- their storage objects are removed). After the application is submitted the
-- referenced versions become immutable.

create or replace function public.customer_document_versions_immutable_fields()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    if current_setting('app.deletion_purge_customer_id', true) = old.customer_id::text
       or current_setting('app.document_replace_customer_id', true) = old.customer_id::text then
      return old;
    end if;
    raise exception 'document_version_immutable';
  end if;

  if new.document_id is distinct from old.document_id
     or new.customer_id is distinct from old.customer_id
     or new.version is distinct from old.version
     or new.sha256 is distinct from old.sha256
     or new.mime_type is distinct from old.mime_type
     or new.size_bytes is distinct from old.size_bytes
     or new.storage_bucket is distinct from old.storage_bucket
     or new.storage_path is distinct from old.storage_path
     or new.source is distinct from old.source
     or new.uploaded_by_auth_user_id is distinct from old.uploaded_by_auth_user_id
     or new.expires_at is distinct from old.expires_at
     or new.created_at is distinct from old.created_at then
    raise exception 'document_version_immutable';
  end if;

  return new;
end;
$$;

create or replace function public.service_customer_document_replaceable(
  p_customer_id uuid,
  p_document_id uuid
)
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if p_customer_id is null or p_document_id is null then
    return false;
  end if;

  if not exists (
    select 1
    from public.customer_documents d
    where d.id = p_document_id
      and d.customer_id = p_customer_id
      and d.status not in ('revoked', 'purged')
  ) then
    return false;
  end if;

  if exists (
    select 1
    from public.document_request_items dri
    join public.document_requests dr
      on dr.id = dri.request_id
     and dr.customer_id = p_customer_id
    join public.applications a
      on a.id = dr.application_id
     and a.customer_id = dr.customer_id
    join public.customer_document_versions v
      on v.id = dri.resolved_document_version_id
     and v.customer_id = p_customer_id
    where v.document_id = p_document_id
      and (
        a.status = 'submitted'
        or exists (
          select 1
          from public.submission_attempts sa
          where sa.application_id = a.id
            and sa.status = 'submitted'
        )
      )
  ) then
    return false;
  end if;

  return true;
end;
$$;

create or replace function public.service_customer_replace_document_version(
  p_customer_id uuid,
  p_auth_user_id uuid,
  p_tenant_id uuid,
  p_document_id uuid,
  p_category text,
  p_scope text,
  p_reusable boolean,
  p_mime_type text,
  p_size_bytes bigint,
  p_sha256 text,
  p_storage_path text,
  p_expires_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_document public.customer_documents;
  v_result jsonb;
  v_new_version_id uuid;
  v_old_versions uuid[];
  v_request_ids uuid[];
  v_request_id uuid;
  v_objects jsonb := '[]'::jsonb;
begin
  if p_document_id is null then
    raise exception 'document_id_required';
  end if;

  select * into v_document
  from public.customer_documents
  where id = p_document_id
    and customer_id = p_customer_id
  for update;

  if v_document.id is null then
    raise exception 'document_not_found';
  end if;

  if v_document.status in ('revoked', 'purged') then
    raise exception 'document_not_active';
  end if;

  if not public.service_customer_document_replaceable(p_customer_id, p_document_id) then
    raise exception 'document_locked_after_submission';
  end if;

  -- Reuse the existing trusted registration path (validation, consent,
  -- immutable version insert, scan queue enqueue).
  v_result := public.service_customer_register_document_version(
    p_customer_id,
    p_auth_user_id,
    p_tenant_id,
    p_document_id,
    p_category,
    p_scope,
    p_reusable,
    p_mime_type,
    p_size_bytes,
    p_sha256,
    p_storage_path,
    p_expires_at
  );

  v_new_version_id := (v_result ->> 'document_version_id')::uuid;

  select coalesce(array_agg(v.id), '{}'::uuid[])
  into v_old_versions
  from public.customer_document_versions v
  where v.document_id = p_document_id
    and v.customer_id = p_customer_id
    and v.id <> v_new_version_id;

  if array_length(v_old_versions, 1) is not null then
    select coalesce(array_agg(distinct dri.request_id), '{}'::uuid[])
    into v_request_ids
    from public.document_request_items dri
    join public.document_requests dr
      on dr.id = dri.request_id
     and dr.customer_id = p_customer_id
    where dr.status not in ('cancelled', 'expired')
      and dri.resolved_document_version_id = any(v_old_versions);

    update public.document_request_items dri
    set resolved_document_version_id = v_new_version_id,
        resolved_at = now()
    from public.document_requests dr
    where dr.id = dri.request_id
      and dr.customer_id = p_customer_id
      and dr.status not in ('cancelled', 'expired')
      and dri.resolved_document_version_id = any(v_old_versions);

    foreach v_request_id in array v_request_ids
    loop
      perform public.document_request_refresh(v_request_id);
    end loop;

    select coalesce(
      jsonb_agg(distinct jsonb_build_object('bucket', o.bucket, 'path', o.object_path)),
      '[]'::jsonb
    )
    into v_objects
    from public.customer_document_objects o
    join public.customer_document_versions v
      on v.customer_id = o.customer_id
     and (
       (o.bucket = v.storage_bucket and o.object_path = v.storage_path)
       or (
         v.clean_storage_bucket is not null
         and o.bucket = v.clean_storage_bucket
         and o.object_path = v.clean_storage_path
       )
     )
    where v.document_id = p_document_id
      and v.customer_id = p_customer_id
      and v.id <> v_new_version_id;

    perform set_config('app.document_replace_customer_id', p_customer_id::text, true);

    delete from public.customer_document_versions
    where document_id = p_document_id
      and customer_id = p_customer_id
      and id <> v_new_version_id;

    perform set_config('app.document_replace_customer_id', '', true);

    delete from public.customer_document_objects o
    where o.customer_id = p_customer_id
      and exists (
        select 1
        from jsonb_array_elements(v_objects) e
        where e ->> 'bucket' = o.bucket
          and e ->> 'path' = o.object_path
      )
      and not exists (
        select 1
        from public.customer_document_versions v
        where v.customer_id = p_customer_id
          and (
            (v.storage_bucket = o.bucket and v.storage_path = o.object_path)
            or (
              v.clean_storage_bucket is not null
              and v.clean_storage_bucket = o.bucket
              and v.clean_storage_path = o.object_path
            )
          )
      );
  end if;

  return v_result || jsonb_build_object('removed_objects', v_objects);
end;
$$;

revoke all on function public.service_customer_document_replaceable(uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.service_customer_replace_document_version(
  uuid, uuid, uuid, uuid, text, text, boolean, text, bigint, text, text, timestamptz
) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.service_customer_document_replaceable(uuid, uuid)
      to service_role;
    grant execute on function public.service_customer_replace_document_version(
      uuid, uuid, uuid, uuid, text, text, boolean, text, bigint, text, text, timestamptz
    ) to service_role;
  end if;
end
$$;
