-- CV document category + Word (.docx) upload/extraction support.
--
-- - Adds the `cv` vault category for CV / resume files.
-- - Allows Office Open XML Word documents
--   (application/vnd.openxmlformats-officedocument.wordprocessingml.document)
--   wherever the vault previously allowed PDF/JPEG/PNG.
-- - The trusted API verifies the ZIP structure contains word/document.xml
--   before registration; the worker extracts text only from that bounded part.

alter table public.customer_documents
  drop constraint if exists customer_documents_category_check;
alter table public.customer_documents
  add constraint customer_documents_category_check
  check (category in ('passport', 'id_card', 'proof_of_address', 'cv', 'other'));

alter table public.customer_document_versions
  drop constraint if exists customer_document_versions_mime_type_check;
alter table public.customer_document_versions
  add constraint customer_document_versions_mime_type_check
  check (
    mime_type in (
      'application/pdf',
      'image/jpeg',
      'image/png',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    )
  );

alter table public.requirement_items
  drop constraint if exists requirement_items_document_category_check;
alter table public.requirement_items
  add constraint requirement_items_document_category_check
  check (document_category in ('passport', 'id_card', 'proof_of_address', 'cv', 'other'));

alter table public.document_request_items
  drop constraint if exists document_request_items_document_category_check;
alter table public.document_request_items
  add constraint document_request_items_document_category_check
  check (document_category in ('passport', 'id_card', 'proof_of_address', 'cv', 'other'));

update storage.buckets
set allowed_mime_types = array[
  'application/pdf',
  'image/jpeg',
  'image/png',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
]::text[]
where id in ('customer-document-quarantine', 'customer-document-vault');

create or replace function public.customer_register_document_version(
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
  v_customer_id uuid := app.current_customer_id();
  v_auth_user uuid := nullif(app.claim_text('sub'), '')::uuid;
  v_doc record;
  v_version integer;
  v_version_id uuid;
  v_document_id uuid;
  v_expected_prefix text;
  v_path text := btrim(p_storage_path);
begin
  if v_customer_id is null then
    raise exception 'customer_auth_required';
  end if;

  if public.customer_deletion_is_pending(v_customer_id) then
    raise exception 'customer_deletion_pending';
  end if;

  if p_category not in ('passport', 'id_card', 'proof_of_address', 'cv', 'other') then
    raise exception 'document_category_invalid';
  end if;

  if p_scope is null or p_scope not in ('vault', 'application_temporary') then
    raise exception 'document_scope_invalid';
  end if;

  if p_reusable is null then
    raise exception 'document_reusable_required';
  end if;

  if p_scope = 'application_temporary' and p_reusable then
    raise exception 'temporary_document_cannot_be_reusable';
  end if;

  if p_mime_type is null or p_mime_type not in (
    'application/pdf',
    'image/jpeg',
    'image/png',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) then
    raise exception 'document_type_not_allowed';
  end if;

  if p_size_bytes is null or p_size_bytes <= 0 then
    raise exception 'document_size_invalid';
  end if;

  if p_size_bytes > (
    case
      when p_mime_type in (
        'application/pdf',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      ) then 52428800::bigint
      else 31457280::bigint
    end
  ) then
    raise exception 'document_too_large';
  end if;

  if p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'document_hash_invalid';
  end if;

  v_expected_prefix := v_customer_id::text || '/';
  if v_path is null or length(v_path) = 0
     or left(v_path, length(v_expected_prefix)) <> v_expected_prefix
     or position('..' in v_path) > 0 then
    raise exception 'document_storage_path_invalid';
  end if;

  if p_document_id is null then
    insert into public.customer_documents (
      customer_id, category, scope, reusable, status, expires_at
    )
    values (v_customer_id, p_category, p_scope, p_reusable, 'active', p_expires_at)
    returning id into v_document_id;
    v_version := 1;
  else
    select * into v_doc
    from public.customer_documents
    where id = p_document_id
      and customer_id = v_customer_id
    for update;

    if v_doc.id is null then
      raise exception 'document_not_found';
    end if;

    if v_doc.status in ('revoked', 'purged') then
      raise exception 'document_not_active';
    end if;

    if v_doc.category <> p_category
       or v_doc.scope <> p_scope
       or v_doc.reusable <> p_reusable then
      raise exception 'document_metadata_mismatch';
    end if;

    v_document_id := v_doc.id;

    select coalesce(max(version), 0) + 1
    into v_version
    from public.customer_document_versions
    where document_id = v_document_id;
  end if;

  insert into public.customer_document_versions (
    document_id,
    customer_id,
    version,
    sha256,
    mime_type,
    size_bytes,
    storage_bucket,
    storage_path,
    source,
    uploaded_by_auth_user_id,
    expires_at
  )
  values (
    v_document_id,
    v_customer_id,
    v_version,
    p_sha256,
    p_mime_type,
    p_size_bytes,
    'customer-document-quarantine',
    v_path,
    'customer_upload',
    v_auth_user,
    p_expires_at
  )
  returning id into v_version_id;

  update public.customer_documents
  set current_version_id = v_version_id, status = 'active'
  where id = v_document_id;

  insert into public.customer_document_objects (customer_id, bucket, object_path)
  values (v_customer_id, 'customer-document-quarantine', v_path)
  on conflict (bucket, object_path) do nothing;

  return jsonb_build_object(
    'document_id', v_document_id,
    'document_version_id', v_version_id,
    'version', v_version,
    'scan_status', 'pending',
    'storage_bucket', 'customer-document-quarantine',
    'storage_path', v_path
  );
end;
$$;

create or replace function public.staff_register_document_version(
  p_customer_id uuid,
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
  v_member_id uuid := app.current_staff_member_id();
  v_org_id uuid := app.current_staff_organization_id();
  v_role text := app.current_staff_role();
  v_auth_user uuid := nullif(app.claim_text('sub'), '')::uuid;
  v_doc record;
  v_document_id uuid;
  v_version integer;
  v_version_id uuid;
  v_expected_prefix text;
  v_path text := btrim(p_storage_path);
begin
  if v_member_id is null or v_org_id is null then
    raise exception 'staff_auth_required';
  end if;

  if v_role not in ('owner', 'admin', 'operator') then
    raise exception 'staff_role_not_permitted';
  end if;

  if p_customer_id is null or not exists (
    select 1 from public.customer_identities where id = p_customer_id
  ) then
    raise exception 'customer_not_found';
  end if;

  if public.customer_deletion_is_pending(p_customer_id) then
    raise exception 'customer_deletion_pending';
  end if;

  if not public.staff_has_customer_grant(p_customer_id, 'documents.write') then
    raise exception 'document_grant_missing';
  end if;

  if v_role = 'operator' and not exists (
    select 1 from public.customer_assignments ca
    where ca.organization_id = v_org_id
      and ca.customer_id = p_customer_id
      and ca.member_id = v_member_id
  ) then
    raise exception 'customer_not_assigned';
  end if;

  if p_category not in ('passport', 'id_card', 'proof_of_address', 'cv', 'other') then
    raise exception 'document_category_invalid';
  end if;

  if p_scope is null or p_scope not in ('vault', 'application_temporary') then
    raise exception 'document_scope_invalid';
  end if;

  if p_reusable is null then
    raise exception 'document_reusable_required';
  end if;

  if p_scope = 'application_temporary' and p_reusable then
    raise exception 'temporary_document_cannot_be_reusable';
  end if;

  if p_mime_type is null or p_mime_type not in (
    'application/pdf',
    'image/jpeg',
    'image/png',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) then
    raise exception 'document_type_not_allowed';
  end if;

  if p_size_bytes is null or p_size_bytes <= 0 then
    raise exception 'document_size_invalid';
  end if;

  if p_size_bytes > (
    case
      when p_mime_type in (
        'application/pdf',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      ) then 52428800::bigint
      else 31457280::bigint
    end
  ) then
    raise exception 'document_too_large';
  end if;

  if p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'document_hash_invalid';
  end if;

  v_expected_prefix := p_customer_id::text || '/';
  if v_path is null or length(v_path) = 0
     or left(v_path, length(v_expected_prefix)) <> v_expected_prefix
     or position('..' in v_path) > 0 then
    raise exception 'document_storage_path_invalid';
  end if;

  if p_document_id is null then
    insert into public.customer_documents (
      customer_id, category, scope, reusable, status, expires_at
    )
    values (p_customer_id, p_category, p_scope, p_reusable, 'active', p_expires_at)
    returning id into v_document_id;
    v_version := 1;
  else
    select * into v_doc
    from public.customer_documents
    where id = p_document_id
      and customer_id = p_customer_id
    for update;

    if v_doc.id is null then
      raise exception 'document_not_found';
    end if;

    if v_doc.status in ('revoked', 'purged') then
      raise exception 'document_not_active';
    end if;

    if v_doc.category <> p_category
       or v_doc.scope <> p_scope
       or v_doc.reusable <> p_reusable then
      raise exception 'document_metadata_mismatch';
    end if;

    v_document_id := v_doc.id;

    select coalesce(max(version), 0) + 1
    into v_version
    from public.customer_document_versions
    where document_id = v_document_id;
  end if;

  insert into public.customer_document_versions (
    document_id,
    customer_id,
    version,
    sha256,
    mime_type,
    size_bytes,
    storage_bucket,
    storage_path,
    source,
    uploaded_by_auth_user_id,
    expires_at
  )
  values (
    v_document_id,
    p_customer_id,
    v_version,
    p_sha256,
    p_mime_type,
    p_size_bytes,
    'customer-document-quarantine',
    v_path,
    'staff_upload',
    v_auth_user,
    p_expires_at
  )
  returning id into v_version_id;

  update public.customer_documents
  set current_version_id = v_version_id, status = 'active'
  where id = v_document_id;

  insert into public.customer_document_objects (customer_id, bucket, object_path)
  values (p_customer_id, 'customer-document-quarantine', v_path)
  on conflict (bucket, object_path) do nothing;

  return jsonb_build_object(
    'document_id', v_document_id,
    'document_version_id', v_version_id,
    'version', v_version,
    'scan_status', 'pending',
    'storage_bucket', 'customer-document-quarantine',
    'storage_path', v_path,
    'source', 'staff_upload'
  );
end;
$$;

create or replace function public.document_scan_claim_job(
  p_worker_id text,
  p_lease_ms integer default 90000
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_job public.document_scan_jobs;
  v_version public.customer_document_versions;
begin
  if p_worker_id is null or length(btrim(p_worker_id)) = 0 then
    raise exception 'document_scan_worker_id_required';
  end if;

  if p_lease_ms is null or p_lease_ms < 1000 or p_lease_ms > 3600000 then
    raise exception 'document_scan_lease_invalid';
  end if;

  -- A worker that died on its final attempt leaves a stale lease; fail it
  -- instead of leaving the job leased forever.
  update public.document_scan_jobs j
  set state = 'failed',
      lease_owner = null,
      lease_expires_at = null,
      last_error_code = coalesce(j.last_error_code, 'lease_expired_max_attempts'),
      updated_at = now()
  where j.state = 'leased'
    and j.lease_expires_at <= now()
    and j.attempt >= j.max_attempts;

  update public.document_scan_jobs j
  set state = 'leased',
      attempt = j.attempt + 1,
      lease_owner = btrim(p_worker_id),
      lease_expires_at = now() + make_interval(secs => p_lease_ms::double precision / 1000.0),
      updated_at = now()
  where j.id = (
    select candidate.id
    from public.document_scan_jobs candidate
    join public.customer_document_versions v on v.id = candidate.document_version_id
    where (
        candidate.state = 'queued'
        or (candidate.state = 'leased' and candidate.lease_expires_at <= now())
      )
      and candidate.next_attempt_at <= now()
      and candidate.attempt < candidate.max_attempts
      and (candidate.lease_expires_at is null or candidate.lease_expires_at <= now())
      and v.scan_status in ('pending', 'error')
    order by candidate.next_attempt_at, candidate.created_at
    for update of candidate skip locked
    limit 1
  )
  returning j.* into v_job;

  if v_job.id is null then
    return null;
  end if;

  select * into v_version
  from public.customer_document_versions
  where id = v_job.document_version_id;

  return jsonb_build_object(
    'job_id', v_job.id,
    'document_version_id', v_job.document_version_id,
    'customer_id', v_version.customer_id,
    'attempt', v_job.attempt,
    'max_attempts', v_job.max_attempts,
    'lease_expires_at', v_job.lease_expires_at,
    'source_bucket', v_version.storage_bucket,
    'source_path', v_version.storage_path,
    'target_bucket', 'customer-document-vault',
    'target_path',
      v_version.customer_id || '/clean/' || v_version.id::text || '.' ||
      case v_version.mime_type
        when 'application/pdf' then 'pdf'
        when 'image/jpeg' then 'jpg'
        when 'image/png' then 'png'
        when 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' then 'docx'
      end
  );
end;
$$;
