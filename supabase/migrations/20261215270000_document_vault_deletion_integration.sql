-- Step 1F: integrate document vault tables/versions into the deletion lifecycle.
-- Direct deletes of immutable versions remain blocked; only the trusted
-- customer_deletion_purge transaction may delete a customer's versions by
-- setting the transaction-local purge marker for that customer.

create or replace function public.customer_document_versions_immutable_fields()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    if current_setting('app.deletion_purge_customer_id', true) = old.customer_id::text then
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
  v_objects integer := 0;
  v_documents integer := 0;
  v_document_versions integer := 0;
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

  -- Allow immutable vault versions to be deleted only inside this trusted
  -- purge transaction, scoped to the target customer ID. Clear the active
  -- version pointer first because it is a restrictive FK to versions.
  perform set_config('app.deletion_purge_customer_id', p_customer_id::text, true);

  update public.customer_documents
  set current_version_id = null
  where customer_id = p_customer_id;

  delete from public.customer_document_versions
  where customer_id = p_customer_id;
  get diagnostics v_document_versions = row_count;

  delete from public.customer_documents
  where customer_id = p_customer_id;
  get diagnostics v_documents = row_count;

  perform set_config('app.deletion_purge_customer_id', '', true);

  delete from public.customer_document_objects
  where customer_id = p_customer_id;
  get diagnostics v_objects = row_count;

  delete from public.customer_identities
  where id = p_customer_id;
  get diagnostics v_identities = row_count;

  return jsonb_build_object(
    'profile_fields', v_fields,
    'profile_versions', v_versions,
    'grants', v_grants,
    'links', v_links,
    'identities', v_identities,
    'documents', v_objects + v_documents + v_document_versions
  );
end;
$$;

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
    (
      (select count(*) from public.customer_document_objects where customer_id = p_customer_id)
      + (select count(*) from public.customer_documents where customer_id = p_customer_id)
      + (select count(*) from public.customer_document_versions where customer_id = p_customer_id)
    )
  );
$$;

comment on function public.customer_deletion_purge(uuid) is
  'Transactional deletion of profile, authorization, vault documents/versions, document-index, and permanent identity rows for one customer. Storage objects must already be deleted through the Storage API.';

comment on function public.customer_deletion_verify(uuid) is
  'Residual-data verification including immutable vault documents/versions and storage object index for one customer.';

revoke all on function public.customer_document_versions_immutable_fields() from public;
revoke all on function public.customer_deletion_purge(uuid) from public;
revoke all on function public.customer_deletion_verify(uuid) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.customer_deletion_purge(uuid) to service_role;
    grant execute on function public.customer_deletion_verify(uuid) to service_role;
  end if;
end
$$;
