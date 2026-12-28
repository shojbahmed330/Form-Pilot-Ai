-- Local rollback-only test for global auto-enable of approved websites/integrations.

begin;

insert into public.organizations (id, name, slug)
values
  ('b7100000-0000-4000-8000-000000000001', 'Auto Org One', 'auto-org-one'),
  ('b7100000-0000-4000-8000-000000000002', 'Auto Org Two', 'auto-org-two');

insert into public.organization_members (
  id, organization_id, auth_user_id, display_name, role, status
)
values
  ('d7100000-0000-4000-8000-000000000001', 'b7100000-0000-4000-8000-000000000001', 'e7100000-0000-4000-8000-000000000001', 'Auto Owner One', 'owner', 'active'),
  ('d7100000-0000-4000-8000-000000000002', 'b7100000-0000-4000-8000-000000000002', 'e7100000-0000-4000-8000-000000000002', 'Auto Owner Two', 'owner', 'active');

-- Global website approval automatically approves it for every active org.
do $$
declare
  v_category text;
  v_entry_id uuid;
begin
  select key into v_category
  from public.website_registry_categories
  where active
  order by key
  limit 1;
  if v_category is null then
    raise exception 'no active website registry category available';
  end if;

  insert into public.website_registry_entries (
    canonical_domain, category_key, country_code, display_name, official_url,
    status, ownership_verified, https_verified, tos_status, risk_tier
  )
  values (
    'auto-site.example', v_category, 'BD', 'Auto Site', 'https://auto-site.example/',
    'approved', true, true, 'approved', 'standard'
  )
  returning id into v_entry_id;

  insert into public.website_registry_hostnames (
    entry_id, hostname, is_primary, https_verified, status
  )
  values (v_entry_id, 'auto-site.example', true, true, 'approved');

  if (select count(*) from public.business_website_approvals
      where website_entry_id = v_entry_id and status = 'active') <> 2 then
    raise exception 'expected auto business approvals for both active orgs';
  end if;

  if (select count(*) from public.website_registry_audit_events
      where entry_id = v_entry_id
        and action = 'business_website_auto_approved'
        and actor_type = 'system') <> 2 then
    raise exception 'expected two auto business approval audit events';
  end if;

  if not public.business_website_is_host_allowed('b7100000-0000-4000-8000-000000000001', 'auto-site.example')
     or not public.business_website_is_host_allowed('b7100000-0000-4000-8000-000000000002', 'auto-site.example') then
    raise exception 'auto business approvals did not allow both active orgs';
  end if;
end
$$;

-- Global integration approval automatically enables it for every active org.
do $$
declare
  v_spec jsonb := '{
    "canonicalDomain": "auto-site.example",
    "canonicalUrl": "https://auto-site.example/apply",
    "displayName": "Auto Site Apply",
    "institutionName": "Auto Site",
    "programName": "Auto Program",
    "urlPatterns": ["/apply"],
    "fieldMap": [
      {
        "externalKey": "full_name",
        "label": "Full name",
        "semanticKey": "full_name",
        "source": "profile",
        "required": true,
        "selector": "#full_name",
        "inputType": "text"
      }
    ],
    "requirementRefs": ["full_name"],
    "authMethod": "public",
    "blockers": [],
    "successSignal": {"selector": ".confirmation", "receiptFormat": "reference"},
    "selectors": [
      {"name": "full_name", "selector": "#full_name", "required": true, "kind": "field"},
      {"name": "submit", "selector": "#submit", "required": true, "kind": "submit"}
    ],
    "testTargetUrl": "https://auto-site.example/apply",
    "riskTier": "standard",
    "tosNotes": "Synthetic test site"
  }'::jsonb;
  v_draft jsonb;
  v_integration_id uuid;
  v_revision_id uuid;
  v_review jsonb;
begin
  v_draft := public.site_integration_create_draft(
    v_spec, 'd7100000-0000-4000-8000-000000000001', 'synthetic-test'
  );
  v_integration_id := (v_draft ->> 'integration_id')::uuid;
  v_revision_id := (v_draft ->> 'revision_id')::uuid;

  v_review := public.site_integration_review(
    v_integration_id, v_revision_id, 'approved',
    'd7100000-0000-4000-8000-000000000001',
    'Approved synthetic auto-enable test', 'approved', 'standard'
  );
  if v_review ->> 'revision_status' <> 'approved' or v_review ->> 'integration_status' <> 'approved' then
    raise exception 'integration review did not approve: %', v_review;
  end if;

  if (
    select count(*) from public.site_integration_tenant_enablements
    where integration_id = v_integration_id
      and enabled = true
      and integration_revision_id = v_revision_id
  ) <> 2 then
    raise exception 'expected auto tenant enablements for both active orgs';
  end if;
end
$$;

-- New organizations inherit all globally approved websites and integrations.
do $$
declare
  v_integration_id uuid;
  v_revision_id uuid;
  v_new_org uuid := 'b7100000-0000-4000-8000-000000000003';
begin
  insert into public.organizations (id, name, slug)
  values (v_new_org, 'Auto Org Three', 'auto-org-three');

  select i.id, i.current_revision_id into v_integration_id, v_revision_id
  from public.site_integrations i
  where i.canonical_url = 'https://auto-site.example/apply';

  if not exists (
    select 1 from public.business_website_approvals b
    join public.website_registry_entries e on e.id = b.website_entry_id
    where b.organization_id = v_new_org
      and e.canonical_domain = 'auto-site.example'
      and b.status = 'active'
  ) then
    raise exception 'new organization did not inherit business website approval';
  end if;

  if not exists (
    select 1 from public.site_integration_tenant_enablements t
    where t.organization_id = v_new_org
      and t.integration_id = v_integration_id
      and t.enabled = true
      and t.integration_revision_id = v_revision_id
  ) then
    raise exception 'new organization did not inherit tenant integration enablement';
  end if;

  if not public.business_website_is_host_allowed(v_new_org, 'auto-site.example') then
    raise exception 'new organization host not allowed after inheritance';
  end if;
end
$$;

-- Explicit per-organization opt-out is preserved across later propagation.
do $$
declare
  v_entry_id uuid;
  v_integration_id uuid;
  v_revision_id uuid;
begin
  select id into v_entry_id from public.website_registry_entries where canonical_domain = 'auto-site.example';
  select id, current_revision_id into v_integration_id, v_revision_id
  from public.site_integrations where canonical_url = 'https://auto-site.example/apply';

  update public.business_website_approvals
  set status = 'revoked',
      revoked_at = now(),
      revoked_reason = 'Business opted out in test'
  where organization_id = 'b7100000-0000-4000-8000-000000000002'
    and website_entry_id = v_entry_id;

  update public.site_integration_tenant_enablements
  set enabled = false,
      disabled_at = now(),
      disabled_by_member_id = 'd7100000-0000-4000-8000-000000000002'
  where organization_id = 'b7100000-0000-4000-8000-000000000002'
    and integration_id = v_integration_id;

  perform public.propagate_globally_approved_websites(null);
  perform public.propagate_globally_approved_integrations(null);

  if (
    select status from public.business_website_approvals
    where organization_id = 'b7100000-0000-4000-8000-000000000002'
      and website_entry_id = v_entry_id
  ) <> 'revoked' then
    raise exception 'explicit business website opt-out was overwritten';
  end if;
  if public.business_website_is_host_allowed('b7100000-0000-4000-8000-000000000002', 'auto-site.example') then
    raise exception 'opted-out org should not be host allowed';
  end if;

  if exists (
    select 1 from public.site_integration_tenant_enablements
    where organization_id = 'b7100000-0000-4000-8000-000000000002'
      and integration_id = v_integration_id
      and enabled = true
  ) then
    raise exception 'explicit tenant disable opt-out was overwritten';
  end if;
end
$$;

rollback;
