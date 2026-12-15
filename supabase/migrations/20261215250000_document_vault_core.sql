-- Step 1A (local-safe): Customer Document Vault core schema, storage buckets,
-- immutable versions, customer upload registration RPC, and RLS.
-- Does NOT implement ClamAV scanning/promotion or signed download API yet.
-- Hosted apply requires separate owner-approved deployment.

create table public.customer_documents (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null
    references public.customer_identities (id) on delete cascade,
  category text not null
    check (category in ('passport', 'id_card', 'proof_of_address', 'other')),
  scope text not null default 'vault'
    check (scope in ('vault', 'application_temporary')),
  reusable boolean not null default true,
  status text not null default 'active'
    check (status in ('active', 'expired', 'superseded', 'revoked', 'purged')),
  current_version_id uuid,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint customer_documents_customer_id_id_key unique (customer_id, id),
  constraint customer_documents_not_temporary_reusable
    check (not (scope = 'application_temporary' and reusable = true)),
  constraint customer_documents_id_id_key unique (id, customer_id)
);

comment on table public.customer_documents is
  'Customer-owned reusable document metadata (A-27). File content lives in private Storage; versions are immutable.';

create index customer_documents_customer_idx
  on public.customer_documents (customer_id, updated_at desc);
create index customer_documents_customer_status_idx
  on public.customer_documents (customer_id, status);

create table public.customer_document_versions (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null,
  customer_id uuid not null,
  version integer not null check (version > 0),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  mime_type text not null
    check (mime_type in ('application/pdf', 'image/jpeg', 'image/png')),
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 52428800),
  storage_bucket text not null default 'customer-document-quarantine',
  storage_path text not null
    check (length(btrim(storage_path)) > 0)
    check (storage_path !~ '(^|/)\.\.(/|$)'),
  clean_storage_bucket text,
  clean_storage_path text,
  scan_status text not null default 'pending'
    check (scan_status in ('pending', 'clean', 'suspicious', 'malicious', 'error')),
  scan_engine text,
  scan_checked_at timestamptz,
  source text not null default 'customer_upload'
    check (source in ('customer_upload', 'staff_upload', 'qr_upload', 'import')),
  uploaded_by_auth_user_id uuid,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  constraint customer_document_versions_document_fk
    foreign key (document_id, customer_id)
    references public.customer_documents (id, customer_id)
    on delete cascade,
  constraint customer_document_versions_document_version_key
    unique (document_id, version),
  constraint customer_document_versions_id_document_key
    unique (id, document_id, customer_id),
  constraint customer_document_versions_clean_pair
    check (
      (clean_storage_bucket is null and clean_storage_path is null)
      or (clean_storage_bucket is not null and clean_storage_path is not null)
    )
);

comment on table public.customer_document_versions is
  'Immutable customer document versions with scan state. Only scanner-controlled fields may change after insert; file content promotion from quarantine to clean bucket happens server-side after ClamAV clean scan.';

create index customer_document_versions_document_idx
  on public.customer_document_versions (document_id, version desc);
create index customer_document_versions_customer_idx
  on public.customer_document_versions (customer_id, created_at desc);
create index customer_document_versions_scan_idx
  on public.customer_document_versions (scan_status, created_at asc);

alter table public.customer_documents
  drop constraint if exists customer_documents_current_version_fk;

alter table public.customer_documents
  add constraint customer_documents_current_version_fk
  foreign key (current_version_id, id, customer_id)
  references public.customer_document_versions (id, document_id, customer_id)
  on delete restrict;

create trigger customer_documents_set_updated_at
before update on public.customer_documents
for each row execute function public.set_updated_at();

create or replace function public.customer_document_versions_immutable_fields()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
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

create trigger customer_document_versions_immutable
before update or delete on public.customer_document_versions
for each row execute function public.customer_document_versions_immutable_fields();

-- Private storage buckets: uploads go to quarantine; clean bucket is server-only
-- (no customer direct bucket policies). Customers upload to their own folder.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'customer-document-quarantine',
  'customer-document-quarantine',
  false,
  52428800,
  array['application/pdf', 'image/jpeg', 'image/png']::text[]
)
on conflict (id) do nothing;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'customer-document-vault',
  'customer-document-vault',
  false,
  52428800,
  array['application/pdf', 'image/jpeg', 'image/png']::text[]
)
on conflict (id) do nothing;

alter table public.customer_documents enable row level security;
alter table public.customer_document_versions enable row level security;

-- Grant lookup is security-definer so staff RLS does not depend on the
-- legacy tenant/shop grant policy being readable under the staff JWT.
create or replace function public.staff_has_customer_grant(
  p_customer_id uuid,
  p_permission text
)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select exists (
    select 1
    from public.shop_access_grants g
    where g.customer_id = p_customer_id
      and g.tenant_id = app.current_staff_organization_id()
      and g.status = 'active'
      and (g.expires_at is null or g.expires_at > now())
      and p_permission = any(g.purposes)
  );
$$;

revoke all on function public.staff_has_customer_grant(uuid, text) from public;

drop policy if exists customer_documents_customer_select on public.customer_documents;
create policy customer_documents_customer_select
on public.customer_documents
for select
to authenticated
using (
  app.current_role() = 'customer'
  and customer_id = app.current_customer_id()
  and not public.customer_deletion_is_pending(customer_id)
);

drop policy if exists customer_documents_staff_select on public.customer_documents;
create policy customer_documents_staff_select
on public.customer_documents
for select
to authenticated
using (
  app.current_staff_member_id() is not null
  and not public.customer_deletion_is_pending(customer_id)
  and (
    app.current_staff_role() in ('owner', 'admin')
    or exists (
      select 1
      from public.customer_assignments ca
      where ca.organization_id = app.current_staff_organization_id()
        and ca.customer_id = customer_documents.customer_id
        and ca.member_id = app.current_staff_member_id()
    )
  )
  and public.staff_has_customer_grant(customer_documents.customer_id, 'documents.read')
);

drop policy if exists customer_document_versions_customer_select on public.customer_document_versions;
create policy customer_document_versions_customer_select
on public.customer_document_versions
for select
to authenticated
using (
  app.current_role() = 'customer'
  and customer_id = app.current_customer_id()
  and not public.customer_deletion_is_pending(customer_id)
);

drop policy if exists customer_document_versions_staff_select on public.customer_document_versions;
create policy customer_document_versions_staff_select
on public.customer_document_versions
for select
to authenticated
using (
  app.current_staff_member_id() is not null
  and not public.customer_deletion_is_pending(customer_id)
  and (
    app.current_staff_role() in ('owner', 'admin')
    or exists (
      select 1
      from public.customer_assignments ca
      where ca.organization_id = app.current_staff_organization_id()
        and ca.customer_id = customer_document_versions.customer_id
        and ca.member_id = app.current_staff_member_id()
    )
  )
  and public.staff_has_customer_grant(customer_document_versions.customer_id, 'documents.read')
);

-- Customer upload policy: own folder in quarantine bucket only, no read/delete.
drop policy if exists customer_document_quarantine_insert on storage.objects;
create policy customer_document_quarantine_insert
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'customer-document-quarantine'
  and app.current_role() = 'customer'
  and (storage.foldername(name))[1] = app.current_customer_id()::text
  and not public.customer_deletion_is_pending(app.current_customer_id())
);

drop policy if exists customer_document_quarantine_select on storage.objects;
create policy customer_document_quarantine_select
on storage.objects
for select
to authenticated
using (false);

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

  if p_category not in ('passport', 'id_card', 'proof_of_address', 'other') then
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

  if p_mime_type is null or p_mime_type not in ('application/pdf', 'image/jpeg', 'image/png') then
    raise exception 'document_type_not_allowed';
  end if;

  if p_size_bytes is null or p_size_bytes <= 0 then
    raise exception 'document_size_invalid';
  end if;

  if p_size_bytes > (case when p_mime_type = 'application/pdf' then 52428800::bigint else 31457280::bigint end) then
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

revoke all on function public.customer_document_versions_immutable_fields() from public;
revoke all on function public.customer_register_document_version(uuid, text, text, boolean, text, bigint, text, text, timestamptz) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant select on public.customer_documents to authenticated;
    grant select on public.customer_document_versions to authenticated;
    grant execute on function public.staff_has_customer_grant(uuid, text) to authenticated;
    grant execute on function public.customer_register_document_version(uuid, text, text, boolean, text, bigint, text, text, timestamptz) to authenticated;
  end if;
end
$$;
