-- Phase 3 customer portal identity/profile foundation.
--
-- Links Supabase Auth users to the existing permanent customer identity,
-- enables customer-owned profile reads through RLS, adds a controlled
-- append-only profile-save RPC, and provisions a private avatar bucket.
--
-- Local-only until applied and reviewed; no hosted Supabase migration.

-- Resolve the customer from the Auth subject mapping first, then from an
-- explicit JWT claim used by trusted tests/tools.
create or replace function app.current_customer_id()
returns uuid
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select coalesce(
    (
      select a.customer_id
      from public.customer_auth_identities a
      where a.auth_user_id = nullif(app.claim_text('sub'), '')::uuid
      limit 1
    ),
    nullif(app.claim_text('customer_id'), '')::uuid
  );
$$;

create or replace function app.current_role()
returns text
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select case
    when exists (
      select 1
      from public.customer_auth_identities a
      where a.auth_user_id = nullif(app.claim_text('sub'), '')::uuid
    ) then 'customer'
    else nullif(app.claim_text('role'), '')
  end;
$$;

revoke all on function app.current_customer_id() from public;
revoke all on function app.current_role() from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function app.current_customer_id() to authenticated;
    grant execute on function app.current_role() to authenticated;
  end if;
end
$$;

-- Create a permanent customer identity and mapping when a customer signs up.
-- Staff/auth users can opt out with raw_user_meta_data.account_type = 'staff'.
create or replace function public.customer_portal_handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_customer_id uuid;
  v_version_id uuid;
  v_full_name text;
  v_account_type text;
begin
  v_account_type := coalesce(nullif(btrim(new.raw_user_meta_data ->> 'account_type'), ''), 'customer');

  if v_account_type <> 'customer' then
    return new;
  end if;

  insert into public.customer_identities (status)
  values ('active')
  returning id into v_customer_id;

  insert into public.customer_auth_identities (customer_id, auth_user_id)
  values (v_customer_id, new.id);

  v_full_name := nullif(btrim(new.raw_user_meta_data ->> 'full_name'), '');

  if v_full_name is not null then
    insert into public.customer_profile_versions (
      customer_id,
      version,
      status,
      created_by
    )
    values (v_customer_id, 1, 'draft', 'customer')
    returning id into v_version_id;

    insert into public.customer_profile_fields (
      customer_id,
      profile_version_id,
      field_name,
      field_value,
      source,
      status
    )
    values (
      v_customer_id,
      v_version_id,
      'full_name',
      v_full_name,
      'customer',
      'unverified'
    );
  end if;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created_customer_portal on auth.users;

create trigger on_auth_user_created_customer_portal
after insert on auth.users
for each row execute function public.customer_portal_handle_new_user();

-- Append-only profile save. The customer ID comes only from the authenticated
-- Auth subject mapping; the caller cannot choose a customer ID.
create or replace function public.customer_portal_save_profile(p_fields jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_customer_id uuid := app.current_customer_id();
  v_version integer;
  v_version_id uuid;
  v_field jsonb;
  v_name text;
  v_value text;
  v_count integer := 0;
begin
  if v_customer_id is null then
    raise exception 'customer_auth_required';
  end if;

  if public.customer_deletion_is_pending(v_customer_id) then
    raise exception 'customer_deletion_pending';
  end if;

  if not exists (
    select 1
    from public.customer_identities
    where id = v_customer_id
      and status = 'active'
  ) then
    raise exception 'customer_not_active';
  end if;

  if p_fields is null or jsonb_typeof(p_fields) <> 'array' then
    raise exception 'profile_fields_must_be_array';
  end if;

  if jsonb_array_length(p_fields) > 20 then
    raise exception 'profile_fields_too_many';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_customer_id::text, 0));

  select coalesce(max(version), 0) + 1
  into v_version
  from public.customer_profile_versions
  where customer_id = v_customer_id;

  insert into public.customer_profile_versions (
    customer_id,
    version,
    status,
    created_by
  )
  values (v_customer_id, v_version, 'draft', 'customer')
  returning id into v_version_id;

  for v_field in select * from jsonb_array_elements(p_fields)
  loop
    v_name := btrim(v_field ->> 'field');
    v_value := btrim(v_field ->> 'value');

    if v_name is null or v_name = '' then
      raise exception 'profile_field_name_required';
    end if;

    if v_name not in (
      'full_name',
      'preferred_name',
      'phone',
      'date_of_birth',
      'address_line1',
      'address_line2',
      'city',
      'postal_code',
      'country',
      'avatar_path'
    ) then
      raise exception 'profile_field_not_allowed';
    end if;

    if v_value is null or v_value = '' then
      continue;
    end if;

    if length(v_value) > 500 then
      raise exception 'profile_field_value_too_long';
    end if;

    if v_name = 'avatar_path' then
      if v_value not like v_customer_id::text || '/%'
        or v_value ~ '(^|/)\.\.(/|$)' then
        raise exception 'avatar_path_not_allowed';
      end if;
    end if;

    insert into public.customer_profile_fields (
      customer_id,
      profile_version_id,
      field_name,
      field_value,
      source,
      status
    )
    values (
      v_customer_id,
      v_version_id,
      v_name,
      v_value,
      'customer',
      'unverified'
    );

    v_count := v_count + 1;
  end loop;

  if v_count = 0 then
    raise exception 'profile_fields_required';
  end if;

  return jsonb_build_object(
    'profile_version_id', v_version_id,
    'version', v_version,
    'field_count', v_count
  );
end;
$$;

revoke all on function public.customer_portal_handle_new_user() from public;
revoke all on function public.customer_portal_save_profile(jsonb) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.customer_portal_save_profile(jsonb) to authenticated;
    grant select on public.customer_document_objects to authenticated;
  end if;
end
$$;

-- Dashboard document count is customer-owned data. No staff policy is added
-- here; staff document access remains governed by the future document API.
drop policy if exists customer_document_objects_select on public.customer_document_objects;

create policy customer_document_objects_select
on public.customer_document_objects
for select
to authenticated
using (
  app.current_role() = 'customer'
  and customer_id = app.current_customer_id()
  and not public.customer_deletion_is_pending(customer_id)
);

-- Private avatar bucket and customer-scoped Storage policies.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'customer-avatars',
  'customer-avatars',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do nothing;

drop policy if exists customer_avatars_select on storage.objects;
drop policy if exists customer_avatars_insert on storage.objects;
drop policy if exists customer_avatars_update on storage.objects;
drop policy if exists customer_avatars_delete on storage.objects;

create policy customer_avatars_select
on storage.objects
for select
to authenticated
using (
  bucket_id = 'customer-avatars'
  and (storage.foldername(name))[1] = app.current_customer_id()::text
);

create policy customer_avatars_insert
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'customer-avatars'
  and (storage.foldername(name))[1] = app.current_customer_id()::text
);

create policy customer_avatars_update
on storage.objects
for update
to authenticated
using (
  bucket_id = 'customer-avatars'
  and (storage.foldername(name))[1] = app.current_customer_id()::text
)
with check (
  bucket_id = 'customer-avatars'
  and (storage.foldername(name))[1] = app.current_customer_id()::text
);

create policy customer_avatars_delete
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'customer-avatars'
  and (storage.foldername(name))[1] = app.current_customer_id()::text
);
