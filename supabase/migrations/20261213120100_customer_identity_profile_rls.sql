-- Local-only Phase 2 Task 2.1 RLS policy design.
--
-- These policies are authored for a disposable local PostgreSQL/Supabase
-- database. They have NOT been applied or executed in this task because the
-- Docker daemon and Supabase CLI are unavailable in the current environment.
-- Do not apply to hosted Supabase without separate approval and a real RLS
-- test run.
--
-- Requires the Supabase local roles `authenticated` and `service_role`.
-- For plain PostgreSQL, create those roles before applying this migration.

create schema if not exists app;

create or replace function app.claim_text(p_key text)
returns text
language sql
stable
set search_path = pg_catalog, public
as $$
  select nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> p_key;
$$;

create or replace function app.current_tenant_id()
returns uuid
language sql
stable
set search_path = pg_catalog, public
as $$
  select app.claim_text('tenant_id')::uuid;
$$;

create or replace function app.current_shop_id()
returns uuid
language sql
stable
set search_path = pg_catalog, public
as $$
  select app.claim_text('shop_id')::uuid;
$$;

create or replace function app.current_customer_id()
returns uuid
language sql
stable
set search_path = pg_catalog, public
as $$
  select app.claim_text('customer_id')::uuid;
$$;

create or replace function app.current_role()
returns text
language sql
stable
set search_path = pg_catalog, public
as $$
  select app.claim_text('role');
$$;

create or replace function app.has_shop_purpose(
  p_customer_id uuid,
  p_tenant_id uuid,
  p_shop_id uuid,
  p_purpose text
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
      and g.tenant_id = p_tenant_id
      and g.shop_id = p_shop_id
      and g.status = 'active'
      and (g.expires_at is null or g.expires_at > now())
      and p_purpose = any(g.purposes)
  );
$$;

revoke all on function app.claim_text(text) from public;
revoke all on function app.current_tenant_id() from public;
revoke all on function app.current_shop_id() from public;
revoke all on function app.current_customer_id() from public;
revoke all on function app.current_role() from public;
revoke all on function app.has_shop_purpose(uuid, uuid, uuid, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant usage on schema app to authenticated;
    grant execute on function app.claim_text(text) to authenticated;
    grant execute on function app.current_tenant_id() to authenticated;
    grant execute on function app.current_shop_id() to authenticated;
    grant execute on function app.current_customer_id() to authenticated;
    grant execute on function app.current_role() to authenticated;
    grant execute on function app.has_shop_purpose(uuid, uuid, uuid, text) to authenticated;

    grant select on public.customer_identities to authenticated;
    grant select on public.shop_customer_links to authenticated;
    grant select on public.shop_access_grants to authenticated;
    grant select on public.customer_profile_versions to authenticated;
    grant select on public.customer_profile_fields to authenticated;
  end if;

  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all privileges on public.customer_identities to service_role;
    grant all privileges on public.shop_customer_links to service_role;
    grant all privileges on public.shop_access_grants to service_role;
    grant all privileges on public.customer_profile_versions to service_role;
    grant all privileges on public.customer_profile_fields to service_role;
  end if;
end
$$;

create policy customer_identities_select
on public.customer_identities
for select
to authenticated
using (
  (app.current_role() = 'customer' and id = app.current_customer_id())
  or (
    app.current_role() = 'staff'
    and app.has_shop_purpose(
      id,
      app.current_tenant_id(),
      app.current_shop_id(),
      'profile.read'
    )
  )
);

create policy shop_customer_links_select
on public.shop_customer_links
for select
to authenticated
using (
  (app.current_role() = 'customer' and customer_id = app.current_customer_id())
  or (
    app.current_role() = 'staff'
    and tenant_id = app.current_tenant_id()
    and shop_id = app.current_shop_id()
    and app.has_shop_purpose(
      customer_id,
      tenant_id,
      shop_id,
      'profile.read'
    )
  )
);

create policy shop_access_grants_select
on public.shop_access_grants
for select
to authenticated
using (
  (app.current_role() = 'customer' and customer_id = app.current_customer_id())
  or (
    app.current_role() = 'staff'
    and tenant_id = app.current_tenant_id()
    and shop_id = app.current_shop_id()
  )
);

create policy customer_profile_versions_select
on public.customer_profile_versions
for select
to authenticated
using (
  (app.current_role() = 'customer' and customer_id = app.current_customer_id())
  or (
    app.current_role() = 'staff'
    and app.has_shop_purpose(
      customer_id,
      app.current_tenant_id(),
      app.current_shop_id(),
      'profile.read'
    )
  )
);

create policy customer_profile_fields_select
on public.customer_profile_fields
for select
to authenticated
using (
  (app.current_role() = 'customer' and customer_id = app.current_customer_id())
  or (
    app.current_role() = 'staff'
    and app.has_shop_purpose(
      customer_id,
      app.current_tenant_id(),
      app.current_shop_id(),
      'profile.read'
    )
  )
);

-- Writes are intentionally service-role/trusted-API only in this slice.
-- Authenticated clients have select-only policies; no insert/update/delete
-- policy is created.
