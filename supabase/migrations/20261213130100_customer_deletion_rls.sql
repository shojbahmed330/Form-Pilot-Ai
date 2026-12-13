-- Local-only Phase 2 deletion access-blocking policies.
--
-- Replaces the Task 2.1 select policies so that every authenticated read path
-- checks the deletion request table. Access is denied as soon as a deletion
-- request exists, before the worker completes the destructive steps.
--
-- Not applied or verified. Do not apply to hosted Supabase without separate
-- approval and a disposable-database RLS test run.

drop policy if exists customer_identities_select on public.customer_identities;

create policy customer_identities_select
on public.customer_identities
for select
to authenticated
using (
  not public.customer_deletion_is_pending(id)
  and (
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
  )
);

drop policy if exists shop_customer_links_select on public.shop_customer_links;

create policy shop_customer_links_select
on public.shop_customer_links
for select
to authenticated
using (
  not public.customer_deletion_is_pending(customer_id)
  and (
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
  )
);

drop policy if exists shop_access_grants_select on public.shop_access_grants;

create policy shop_access_grants_select
on public.shop_access_grants
for select
to authenticated
using (
  not public.customer_deletion_is_pending(customer_id)
  and (
    (app.current_role() = 'customer' and customer_id = app.current_customer_id())
    or (
      app.current_role() = 'staff'
      and tenant_id = app.current_tenant_id()
      and shop_id = app.current_shop_id()
    )
  )
);

drop policy if exists customer_profile_versions_select on public.customer_profile_versions;

create policy customer_profile_versions_select
on public.customer_profile_versions
for select
to authenticated
using (
  not public.customer_deletion_is_pending(customer_id)
  and (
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
  )
);

drop policy if exists customer_profile_fields_select on public.customer_profile_fields;

create policy customer_profile_fields_select
on public.customer_profile_fields
for select
to authenticated
using (
  not public.customer_deletion_is_pending(customer_id)
  and (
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
  )
);

-- No authenticated insert/update/delete policy is created for deletion tables
-- or for the existing customer tables. Writes remain service-role/trusted-API
-- only.
