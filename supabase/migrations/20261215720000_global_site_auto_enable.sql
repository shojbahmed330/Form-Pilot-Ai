-- Global site/integration approval automatically applies to every active
-- organization, including organizations created later. Organizations may still
-- explicitly opt out (revoke business website approval / disable tenant
-- enablement); automatic propagation never overrides an explicit opt-out.

-- Seed/refresh Business website approvals for all active organizations (or one
-- organization when p_organization_id is provided). Existing rows are kept so
-- an organization's explicit revoke/opt-out is preserved.
create or replace function public.propagate_globally_approved_websites(
  p_organization_id uuid default null
)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_inserted integer := 0;
begin
  with inserted as (
    insert into public.business_website_approvals (
      organization_id, website_entry_id, status, approved_at, notes
    )
    select
      o.id,
      e.id,
      'active',
      now(),
      'Auto-approved from Global Website Registry'
    from public.organizations o
    join public.website_registry_entries e
      on e.status = 'approved'
     and e.ownership_verified = true
     and e.https_verified = true
     and e.tos_status = 'approved'
     and exists (
       select 1
       from public.website_registry_hostnames h
       where h.entry_id = e.id
         and h.status = 'approved'
         and h.https_verified = true
     )
    where o.status = 'active'
      and o.id <> '00000000-0000-4000-8000-000000000001'::uuid
      and coalesce(o.slug, '') <> 'formpilot-personal-vault'
      and (p_organization_id is null or o.id = p_organization_id)
    on conflict (organization_id, website_entry_id) do nothing
    returning organization_id, website_entry_id
  )
  insert into public.website_registry_audit_events (
    entry_id, hostname, action, actor_type, business_id, metadata
  )
  select
    i.website_entry_id,
    e.canonical_domain,
    'business_website_auto_approved',
    'system',
    i.organization_id,
    jsonb_build_object('organization_id', i.organization_id, 'source', 'global_registry')
  from inserted i
  join public.website_registry_entries e on e.id = i.website_entry_id;

  get diagnostics v_inserted = row_count;
  return v_inserted;
end;
$$;

-- Auto-enable every globally approved Integration for all active organizations
-- (or one organization). Existing explicit tenant disables are preserved.
create or replace function public.propagate_globally_approved_integrations(
  p_organization_id uuid default null
)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_affected integer := 0;
begin
  insert into public.site_integration_tenant_enablements (
    organization_id,
    integration_id,
    integration_revision_id,
    enabled,
    enabled_by_member_id,
    disabled_by_member_id,
    enabled_at,
    disabled_at
  )
  select
    o.id,
    i.id,
    i.current_revision_id,
    true,
    null,
    null,
    now(),
    null
  from public.organizations o
  join public.site_integrations i
    on i.status = 'approved'
   and i.tos_status = 'approved'
   and i.current_revision_id is not null
   and exists (
     select 1
     from public.site_integration_revisions r
     where r.id = i.current_revision_id
       and r.integration_id = i.id
       and r.status = 'approved'
   )
  where o.status = 'active'
    and o.id <> '00000000-0000-4000-8000-000000000001'::uuid
    and coalesce(o.slug, '') <> 'formpilot-personal-vault'
    and (p_organization_id is null or o.id = p_organization_id)
  on conflict (organization_id, integration_id) do update
    set integration_revision_id = excluded.integration_revision_id,
        enabled = true,
        enabled_by_member_id = coalesce(
          site_integration_tenant_enablements.enabled_by_member_id,
          excluded.enabled_by_member_id
        ),
        enabled_at = case
          when site_integration_tenant_enablements.enabled
            and site_integration_tenant_enablements.integration_revision_id
              = excluded.integration_revision_id
            then site_integration_tenant_enablements.enabled_at
          else now()
        end,
        disabled_by_member_id = null,
        disabled_at = null
    where site_integration_tenant_enablements.disabled_by_member_id is null;

  get diagnostics v_affected = row_count;
  return v_affected;
end;
$$;

-- Global Website Registry changes cascade Business approvals to all active orgs.
create or replace function public.website_registry_entries_auto_propagate()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if new.status = 'approved'
     and new.ownership_verified
     and new.https_verified
     and new.tos_status = 'approved' then
    perform public.propagate_globally_approved_websites(null);
  end if;
  return new;
end;
$$;

create or replace function public.website_registry_hostnames_auto_propagate()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if new.status = 'approved' and new.https_verified then
    perform public.propagate_globally_approved_websites(null);
  end if;
  return new;
end;
$$;

-- Global Integration approval / revision changes cascade tenant enablements.
create or replace function public.site_integrations_auto_propagate()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if new.status = 'approved'
     and new.tos_status = 'approved'
     and new.current_revision_id is not null then
    perform public.propagate_globally_approved_integrations(null);
  end if;
  return new;
end;
$$;

create or replace function public.site_integration_revisions_auto_propagate()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if new.status = 'approved' then
    perform public.propagate_globally_approved_integrations(null);
  end if;
  return new;
end;
$$;

-- New organizations inherit every globally eligible website/integration.
create or replace function public.organizations_auto_enable_global_sites()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if new.status = 'active' then
    perform public.propagate_globally_approved_websites(new.id);
    perform public.propagate_globally_approved_integrations(new.id);
  end if;
  return new;
end;
$$;

drop trigger if exists website_registry_entries_auto_propagate on public.website_registry_entries;
create trigger website_registry_entries_auto_propagate
after insert or update
on public.website_registry_entries
for each row execute function public.website_registry_entries_auto_propagate();

drop trigger if exists website_registry_hostnames_auto_propagate on public.website_registry_hostnames;
create trigger website_registry_hostnames_auto_propagate
after insert or update
on public.website_registry_hostnames
for each row execute function public.website_registry_hostnames_auto_propagate();

drop trigger if exists site_integrations_auto_propagate on public.site_integrations;
create trigger site_integrations_auto_propagate
after insert or update
on public.site_integrations
for each row execute function public.site_integrations_auto_propagate();

drop trigger if exists site_integration_revisions_auto_propagate on public.site_integration_revisions;
create trigger site_integration_revisions_auto_propagate
after insert or update
on public.site_integration_revisions
for each row execute function public.site_integration_revisions_auto_propagate();

drop trigger if exists organizations_auto_enable_global_sites on public.organizations;
create trigger organizations_auto_enable_global_sites
after insert on public.organizations
for each row execute function public.organizations_auto_enable_global_sites();

-- Backfill existing active organizations.
select public.propagate_globally_approved_websites(null);
select public.propagate_globally_approved_integrations(null);

-- Internal trigger helpers: not directly callable by browser roles.
revoke all on function public.propagate_globally_approved_websites(uuid) from public, anon, authenticated;
revoke all on function public.propagate_globally_approved_integrations(uuid) from public, anon, authenticated;
revoke all on function public.website_registry_entries_auto_propagate() from public, anon, authenticated;
revoke all on function public.website_registry_hostnames_auto_propagate() from public, anon, authenticated;
revoke all on function public.site_integrations_auto_propagate() from public, anon, authenticated;
revoke all on function public.site_integration_revisions_auto_propagate() from public, anon, authenticated;
revoke all on function public.organizations_auto_enable_global_sites() from public, anon, authenticated;
