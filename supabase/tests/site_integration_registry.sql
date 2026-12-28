-- Local rollback-only test for the versioned site Integration Registry:
-- drafts/revisions/review, ToS/risk gating, tenant enablement, revision
-- pinning, kill switches, canary drift, RLS, privileges, and immutable audit.

begin;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin bypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
end
$$;

grant usage on schema public to service_role;
grant usage on schema public to authenticated;

create temp table test_ids (
  name text primary key,
  id uuid
) on commit drop;

grant select on test_ids to authenticated;

insert into public.organizations (id, name, slug)
values
  ('bbbb1111-1111-4111-8111-111111111111', 'Integration Org One', 'integration-org-one'),
  ('bbbb2222-2222-4222-8222-222222222222', 'Integration Org Two', 'integration-org-two');

insert into public.organization_members (
  id, organization_id, auth_user_id, display_name, role, status
)
values
  (
    'cccc1111-1111-4111-8111-111111111111',
    'bbbb1111-1111-4111-8111-111111111111',
    'dddd1111-1111-4111-8111-111111111111',
    'Owner One', 'owner', 'active'
  ),
  (
    'cccc2222-2222-4222-8222-222222222222',
    'bbbb1111-1111-4111-8111-111111111111',
    'dddd2222-2222-4222-8222-222222222222',
    'Operator One', 'operator', 'active'
  ),
  (
    'cccc3333-3333-4333-8333-333333333333',
    'bbbb2222-2222-4222-8222-222222222222',
    'dddd3333-3333-4333-8333-333333333333',
    'Owner Two', 'owner', 'active'
  );

-- Draft creation validates the full spec and rejects secrets / non-HTTPS URLs.
do $$
declare
  v_spec jsonb := '{
    "canonicalDomain": "example.edu",
    "canonicalUrl": "https://example.edu/admissions/apply",
    "displayName": "Example University Admissions",
    "institutionName": "Example University",
    "programName": "Computer Science",
    "urlPatterns": ["https://example.edu/admissions/*", "/apply/*"],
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
    "requirementRefs": ["passport", "full_name"],
    "authMethod": "account_creation_required",
    "blockers": [
      {"type": "captcha", "selector": "#captcha"},
      {"type": "otp_mfa"}
    ],
    "successSignal": {
      "selector": ".confirmation",
      "textPattern": "Application submitted",
      "receiptFormat": "reference"
    },
    "selectors": [
      {"name": "full_name", "selector": "#full_name", "required": true, "kind": "field"},
      {"name": "submit", "selector": "#submit", "required": true, "kind": "submit"}
    ],
    "testTargetUrl": "https://example.edu/admissions/apply",
    "riskTier": "standard",
    "tosNotes": "Synthetic test site only"
  }'::jsonb;
  v_result jsonb;
  v_integration_id uuid;
  v_revision_id uuid;
begin
  begin
    perform public.site_integration_create_draft(
      jsonb_set(v_spec, '{canonicalUrl}', '"http://example.edu/admissions/apply"'::jsonb),
      'cccc1111-1111-4111-8111-111111111111',
      'legal-team'
    );
    raise exception 'non-HTTPS canonical URL must fail';
  exception
    when others then
      if sqlerrm not like '%site_integration_spec_invalid%' then raise; end if;
  end;

  begin
    perform public.site_integration_create_draft(
      v_spec || '{"credentials":{"password":"never-store"}}'::jsonb,
      'cccc1111-1111-4111-8111-111111111111',
      'legal-team'
    );
    raise exception 'credential keys must be rejected';
  exception
    when others then
      if sqlerrm not like '%site_integration_spec_invalid%' then raise; end if;
  end;

  v_result := public.site_integration_create_draft(
    v_spec,
    'cccc1111-1111-4111-8111-111111111111',
    'legal-team'
  );

  if not (v_result ->> 'ok')::boolean
     or v_result ->> 'version' <> '1'
     or v_result ->> 'status' <> 'draft'
     or v_result ->> 'tos_status' <> 'unreviewed'
     or length(v_result ->> 'spec_hash') <> 64 then
    raise exception 'draft creation returned unexpected payload: %', v_result;
  end if;

  v_integration_id := (v_result ->> 'integration_id')::uuid;
  v_revision_id := (v_result ->> 'revision_id')::uuid;
  insert into test_ids values ('integration1', v_integration_id);
  insert into test_ids values ('revision1', v_revision_id);

  if not exists (
    select 1 from public.site_integrations
    where id = v_integration_id
      and canonical_domain = 'example.edu'
      and status = 'draft'
      and tos_status = 'unreviewed'
      and health_status = 'unknown'
      and risk_tier = 'standard'
      and current_revision_id = v_revision_id
  ) then
    raise exception 'draft integration row is incomplete';
  end if;

  if not exists (
    select 1 from public.site_integration_revisions
    where id = v_revision_id
      and integration_id = v_integration_id
      and version = 1
      and status = 'draft'
      and spec_hash ~ '^[0-9a-f]{64}$'
      and spec_json ->> 'canonicalDomain' = 'example.edu'
  ) then
    raise exception 'draft revision row is incomplete';
  end if;

  begin
    perform public.site_integration_create_draft(
      v_spec,
      'cccc1111-1111-4111-8111-111111111111',
      'legal-team'
    );
    raise exception 'duplicate integration must fail';
  exception
    when others then
      if sqlerrm not like '%site_integration_exists%' then raise; end if;
  end;
end
$$;

-- Drafts cannot execute; approval requires ToS approval.
do $$
declare
  v_integration_id uuid := (select id from test_ids where name = 'integration1');
  v_revision_id uuid := (select id from test_ids where name = 'revision1');
  v_result jsonb;
begin
  v_result := public.site_integration_authorize_execution(
    v_integration_id,
    'bbbb1111-1111-4111-8111-111111111111'
  );

  if (v_result ->> 'allowed')::boolean
     or v_result ->> 'reason' <> 'integration_not_approved' then
    raise exception 'draft integration must not execute: %', v_result;
  end if;

  begin
    perform public.site_integration_review(
      v_integration_id,
      v_revision_id,
      'approved',
      'cccc1111-1111-4111-8111-111111111111',
      'Approval attempt without ToS'
    );
    raise exception 'approval without ToS approval must fail';
  exception
    when others then
      if sqlerrm not like '%site_integration_tos_not_approved%' then raise; end if;
  end;

  v_result := public.site_integration_review(
    v_integration_id,
    v_revision_id,
    'validated',
    'cccc1111-1111-4111-8111-111111111111',
    'Selector checks prepared'
  );

  if v_result ->> 'revision_status' <> 'validated'
     or v_result ->> 'integration_status' <> 'in_review' then
    raise exception 'validated review returned unexpected result: %', v_result;
  end if;

  if (
    select status from public.site_integration_revisions where id = v_revision_id
  ) <> 'validated' then
    raise exception 'validated revision status not persisted';
  end if;

  begin
    update public.site_integration_revisions
    set spec_json = jsonb_set(spec_json, '{displayName}', '"Tampered"'::jsonb)
    where id = v_revision_id;
    raise exception 'revision spec must be immutable';
  exception
    when others then
      if sqlerrm not like '%site_integration_revision_immutable%' then raise; end if;
  end;

  v_result := public.site_integration_review(
    v_integration_id,
    v_revision_id,
    'approved',
    'cccc1111-1111-4111-8111-111111111111',
    'ToS and privacy reviewed',
    'approved',
    'standard'
  );

  if v_result ->> 'integration_status' <> 'approved'
     or v_result ->> 'revision_status' <> 'approved'
     or v_result ->> 'tos_status' <> 'approved' then
    raise exception 'approved review returned unexpected result: %', v_result;
  end if;
end
$$;

-- Tenant Owner/Admin enablement RPC; drafts/prohibited cannot be enabled.
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'dddd1111-1111-4111-8111-111111111111',
    'role', 'authenticated'
  )::text,
  true
);

do $$
declare
  v_integration_id uuid := (select id from test_ids where name = 'integration1');
  v_result jsonb;
begin
  if has_table_privilege('authenticated', 'public.site_integrations', 'INSERT')
     or has_table_privilege('authenticated', 'public.site_integrations', 'UPDATE')
     or has_table_privilege('authenticated', 'public.site_integrations', 'DELETE')
     or has_table_privilege('authenticated', 'public.site_integration_revisions', 'INSERT')
     or has_table_privilege('authenticated', 'public.site_integration_tenant_enablements', 'INSERT')
     or has_table_privilege('authenticated', 'public.site_integration_kill_switches', 'INSERT')
     or has_table_privilege('authenticated', 'public.site_integration_canary_runs', 'INSERT') then
    raise exception 'authenticated must not write integration registry tables directly';
  end if;

  if has_function_privilege(
    'authenticated',
    'public.site_integration_review(uuid, uuid, text, uuid, text, text, text)',
    'EXECUTE'
  ) or has_function_privilege(
    'authenticated',
    'public.site_integration_create_draft(jsonb, uuid, text)',
    'EXECUTE'
  ) or has_function_privilege(
    'authenticated',
    'public.site_integration_record_canary(uuid, uuid, uuid, text, boolean, jsonb, text)',
    'EXECUTE'
  ) or has_function_privilege(
    'authenticated',
    'public.site_integration_authorize_execution(uuid, uuid, uuid)',
    'EXECUTE'
  ) then
    raise exception 'authenticated must not execute trusted registry RPCs';
  end if;

  if has_function_privilege(
    'anon',
    'public.staff_set_site_integration_enablement(uuid, boolean)',
    'EXECUTE'
  ) or has_function_privilege(
    'anon',
    'public.staff_set_site_integration_kill_switch(uuid, boolean, text)',
    'EXECUTE'
  ) then
    raise exception 'anon must not execute staff registry RPCs';
  end if;

  begin
    insert into public.site_integrations (canonical_domain, canonical_url, display_name)
    values ('direct.example.edu', 'https://direct.example.edu/apply', 'Direct Insert');
    raise exception 'direct authenticated integration insert must fail';
  exception
    when insufficient_privilege then null;
  end;

  v_result := public.staff_set_site_integration_enablement(v_integration_id, true);

  if not (v_result ->> 'ok')::boolean
     or not (v_result ->> 'enabled')::boolean
     or v_result ->> 'organization_id' <> 'bbbb1111-1111-4111-8111-111111111111'
     or v_result ->> 'integration_revision_id'
        <> (select id::text from test_ids where name = 'revision1') then
    raise exception 'owner enablement returned unexpected payload: %', v_result;
  end if;
end
$$;

-- Operator cannot enable or toggle kill switches; owner org 2 can enable only
-- for org 2. RLS scopes tenant enablements to the caller organization.
reset role;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'dddd2222-2222-4222-8222-222222222222',
    'role', 'authenticated'
  )::text,
  true
);

do $$
declare
  v_integration_id uuid := (select id from test_ids where name = 'integration1');
begin
  begin
    perform public.staff_set_site_integration_enablement(v_integration_id, true);
    raise exception 'operator enablement must fail';
  exception
    when others then
      if sqlerrm not like '%staff_admin_required%' then raise; end if;
  end;

  begin
    perform public.staff_set_site_integration_kill_switch(v_integration_id, true, 'operator cannot');
    raise exception 'operator kill switch must fail';
  exception
    when others then
      if sqlerrm not like '%staff_admin_required%' then raise; end if;
  end;

  if (select count(*) from public.site_integration_tenant_enablements) <> 1 then
    raise exception 'operator should see own organization enablement only';
  end if;
end
$$;

reset role;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'dddd3333-3333-4333-8333-333333333333',
    'role', 'authenticated'
  )::text,
  true
);

do $$
declare
  v_integration_id uuid := (select id from test_ids where name = 'integration1');
  v_result jsonb;
begin
  -- Auto-enablement creates a row for org 2 too; org 2 must see only its own row.
  if (select count(*) from public.site_integration_tenant_enablements) <> 1 then
    raise exception 'org 2 should see exactly its own auto enablement';
  end if;
  if exists (
    select 1 from public.site_integration_tenant_enablements
    where organization_id = 'bbbb1111-1111-4111-8111-111111111111'
  ) then
    raise exception 'org 2 must not see org 1 enablements';
  end if;

  v_result := public.staff_set_site_integration_enablement(v_integration_id, true);

  if not (v_result ->> 'ok')::boolean
     or v_result ->> 'organization_id' <> 'bbbb2222-2222-4222-8222-222222222222' then
    raise exception 'owner org 2 enablement failed: %', v_result;
  end if;

  if (select count(*) from public.site_integration_tenant_enablements) <> 1 then
    raise exception 'org 2 should see exactly its own enablement';
  end if;
end
$$;

-- Canary is required before execution; passed canary enables authorized gate.
reset role;

do $$
declare
  v_integration_id uuid := (select id from test_ids where name = 'integration1');
  v_revision_id uuid := (select id from test_ids where name = 'revision1');
  v_result jsonb;
begin
  v_result := public.site_integration_authorize_execution(
    v_integration_id,
    'bbbb1111-1111-4111-8111-111111111111'
  );

  if (v_result ->> 'allowed')::boolean or v_result ->> 'reason' <> 'canary_not_verified' then
    raise exception 'unverified canary must block execution: %', v_result;
  end if;

  v_result := public.site_integration_record_canary(
    v_integration_id,
    v_revision_id,
    null,
    'passed',
    false,
    ('{"checks":[{"name":"submit","found":true}],"page_hash":"' || repeat('a', 64) || '"}')::jsonb,
    'worker'
  );

  if not (v_result ->> 'ok')::boolean or v_result ->> 'health_status' <> 'passing' then
    raise exception 'passed canary returned unexpected result: %', v_result;
  end if;

  v_result := public.site_integration_authorize_execution(
    v_integration_id,
    'bbbb1111-1111-4111-8111-111111111111',
    v_revision_id
  );

  if not (v_result ->> 'allowed')::boolean
     or v_result ->> 'reason' <> 'allowed'
     or v_result ->> 'revision_id' <> v_revision_id::text
     or not (v_result ->> 'requires_approval')::boolean
     or (v_result ->> 'high_risk')::boolean
     or (v_result ->> 'requires_assigned_reviewer')::boolean then
    raise exception 'approved/enabled/passing integration should authorize with approval gate: %', v_result;
  end if;
end
$$;

-- New revision resets approval/health, supersedes the old revision, and rejects
-- stale revision pinning until review + canary + re-enablement complete.
do $$
declare
  v_integration_id uuid := (select id from test_ids where name = 'integration1');
  v_revision1 uuid := (select id from test_ids where name = 'revision1');
  v_spec jsonb;
  v_result jsonb;
  v_revision2 uuid;
begin
  select spec_json into v_spec
  from public.site_integration_revisions
  where id = v_revision1;

  v_spec := jsonb_set(
    jsonb_set(v_spec, '{displayName}', '"Example University Graduate Admissions"'::jsonb),
    '{authMethod}',
    '"public"'::jsonb
  );

  v_result := public.site_integration_create_revision(v_integration_id, v_spec, 'cccc1111-1111-4111-8111-111111111111');

  if not (v_result ->> 'ok')::boolean
     or v_result ->> 'version' <> '2'
     or v_result ->> 'status' <> 'draft' then
    raise exception 'revision creation returned unexpected result: %', v_result;
  end if;

  v_revision2 := (v_result ->> 'revision_id')::uuid;
  insert into test_ids values ('revision2', v_revision2);

  if (
    select status from public.site_integration_revisions where id = v_revision1
  ) <> 'superseded' then
    raise exception 'previous revision must be superseded';
  end if;

  if not exists (
    select 1 from public.site_integrations
    where id = v_integration_id
      and status = 'draft'
      and tos_status = 'unreviewed'
      and health_status = 'unknown'
      and current_revision_id = v_revision2
  ) then
    raise exception 'new revision must reset integration policy/health state';
  end if;

  v_result := public.site_integration_authorize_execution(
    v_integration_id,
    'bbbb1111-1111-4111-8111-111111111111',
    v_revision1
  );

  if (v_result ->> 'allowed')::boolean or v_result ->> 'reason' <> 'integration_not_approved' then
    raise exception 'superseded revision must not authorize execution: %', v_result;
  end if;

  v_result := public.site_integration_review(
    v_integration_id,
    v_revision2,
    'approved',
    'cccc1111-1111-4111-8111-111111111111',
    'High-risk graduate program approved',
    'approved',
    'high'
  );

  if v_result ->> 'risk_tier' <> 'high' then
    raise exception 'risk tier override not persisted: %', v_result;
  end if;

  v_result := public.site_integration_record_canary(
    v_integration_id,
    v_revision2,
    null,
    'passed',
    false,
    '{"checks":[{"name":"submit","found":true}]}'::jsonb,
    'worker'
  );

  -- Auto-propagation updates existing tenant enablements to the newly approved revision.
  v_result := public.site_integration_authorize_execution(
    v_integration_id,
    'bbbb1111-1111-4111-8111-111111111111',
    v_revision2
  );

  if not (v_result ->> 'allowed')::boolean
     or v_result ->> 'reason' <> 'allowed'
     or not (v_result ->> 'high_risk')::boolean then
    raise exception 'auto-updated revision 2 enablement should authorize with high-risk gate: %', v_result;
  end if;

  v_result := public.site_integration_authorize_execution(
    v_integration_id,
    'bbbb1111-1111-4111-8111-111111111111',
    v_revision1
  );

  if (v_result ->> 'allowed')::boolean or v_result ->> 'reason' <> 'revision_mismatch' then
    raise exception 'old revision pin must fail after new revision approved: %', v_result;
  end if;
end
$$;

-- Re-enablement as owner pins the new approved revision; high-risk gates apply.
reset role;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'dddd1111-1111-4111-8111-111111111111',
    'role', 'authenticated'
  )::text,
  true
);

do $$
declare
  v_integration_id uuid := (select id from test_ids where name = 'integration1');
  v_revision2 uuid := (select id from test_ids where name = 'revision2');
  v_result jsonb;
begin
  v_result := public.staff_set_site_integration_enablement(v_integration_id, true);

  if v_result ->> 'integration_revision_id' <> v_revision2::text then
    raise exception 're-enablement did not pin new revision: %', v_result;
  end if;
end
$$;

reset role;

do $$
declare
  v_integration_id uuid := (select id from test_ids where name = 'integration1');
  v_revision2 uuid := (select id from test_ids where name = 'revision2');
  v_result jsonb;
begin
  v_result := public.site_integration_authorize_execution(
    v_integration_id,
    'bbbb1111-1111-4111-8111-111111111111',
    v_revision2
  );

  if not (v_result ->> 'allowed')::boolean
     or v_result ->> 'reason' <> 'allowed'
     or not (v_result ->> 'high_risk')::boolean
     or not (v_result ->> 'requires_assigned_reviewer')::boolean
     or not (v_result ->> 'requires_approval')::boolean then
    raise exception 're-enabled approved high-risk revision must authorize with reviewer gate: %', v_result;
  end if;
end
$$;

-- Prohibited site cannot execute or be enabled by a tenant.
do $$
declare
  v_revision1 uuid := (select id from test_ids where name = 'revision1');
  v_spec jsonb;
  v_result jsonb;
  v_integration2 uuid;
  v_revision_other uuid;
begin
  select spec_json into v_spec from public.site_integration_revisions where id = v_revision1;
  v_spec := jsonb_set(
    jsonb_set(v_spec, '{canonicalDomain}', '"other.example.edu"'::jsonb),
    '{canonicalUrl}',
    '"https://other.example.edu/apply"'::jsonb
  );
  v_spec := jsonb_set(
    v_spec,
    '{testTargetUrl}',
    '"https://other.example.edu/apply"'::jsonb
  );
  v_spec := jsonb_set(
    v_spec,
    '{urlPatterns}',
    '["https://other.example.edu/apply/*"]'::jsonb
  );

  v_result := public.site_integration_create_draft(v_spec, null, 'legal-team');
  v_integration2 := (v_result ->> 'integration_id')::uuid;
  v_revision_other := (v_result ->> 'revision_id')::uuid;
  insert into test_ids values ('integration2', v_integration2);

  v_result := public.site_integration_review(
    v_integration2,
    v_revision_other,
    'prohibited',
    'cccc1111-1111-4111-8111-111111111111',
    'Site prohibits automation',
    'prohibited'
  );

  if v_result ->> 'integration_status' <> 'prohibited'
     or v_result ->> 'revision_status' <> 'prohibited' then
    raise exception 'prohibited review returned unexpected result: %', v_result;
  end if;

  v_result := public.site_integration_authorize_execution(
    v_integration2,
    'bbbb1111-1111-4111-8111-111111111111'
  );

  if (v_result ->> 'allowed')::boolean
     or v_result ->> 'reason' <> 'integration_not_approved' then
    raise exception 'prohibited integration must not execute: %', v_result;
  end if;
end
$$;

reset role;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'dddd1111-1111-4111-8111-111111111111',
    'role', 'authenticated'
  )::text,
  true
);

do $$
declare
  v_integration2 uuid := (select id from test_ids where name = 'integration2');
begin
  begin
    perform public.staff_set_site_integration_enablement(v_integration2, true);
    raise exception 'prohibited integration must not be tenant enabled';
  exception
    when others then
      if sqlerrm not like '%site_integration_not_approved%' then raise; end if;
  end;
end
$$;

-- Tenant, integration, and global kill switches block execution when active.
do $$
declare
  v_integration_id uuid := (select id from test_ids where name = 'integration1');
  v_revision2 uuid := (select id from test_ids where name = 'revision2');
  v_result jsonb;
  v_switch_id uuid;
begin
  v_result := public.staff_set_site_integration_kill_switch(
    v_integration_id,
    true,
    'Tenant emergency stop'
  );

  if not (v_result ->> 'ok')::boolean or not (v_result ->> 'active')::boolean then
    raise exception 'staff tenant kill switch failed: %', v_result;
  end if;

  v_switch_id := (v_result ->> 'kill_switch_id')::uuid;

  if (
    select count(*) from public.site_integration_kill_switches
    where id = v_switch_id
      and scope = 'tenant'
      and organization_id = 'bbbb1111-1111-4111-8111-111111111111'
      and integration_id = v_integration_id
      and active
  ) <> 1 then
    raise exception 'tenant integration kill switch row missing';
  end if;

  reset role;
  v_result := public.site_integration_authorize_execution(
    v_integration_id,
    'bbbb1111-1111-4111-8111-111111111111',
    v_revision2
  );

  if (v_result ->> 'allowed')::boolean or v_result ->> 'reason' <> 'kill_switch_active' then
    raise exception 'active tenant kill switch must block execution: %', v_result;
  end if;

  v_result := public.site_integration_authorize_execution(
    v_integration_id,
    'bbbb2222-2222-4222-8222-222222222222',
    v_revision2
  );

  if not (v_result ->> 'allowed')::boolean or v_result ->> 'reason' <> 'allowed' then
    raise exception 'org1 tenant switch must not act as org2 kill switch: %', v_result;
  end if;
end
$$;

reset role;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'dddd1111-1111-4111-8111-111111111111',
    'role', 'authenticated'
  )::text,
  true
);

do $$
declare
  v_integration_id uuid := (select id from test_ids where name = 'integration1');
  v_result jsonb;
begin
  v_result := public.staff_set_site_integration_kill_switch(
    v_integration_id,
    false,
    'Maintenance complete'
  );

  if not (v_result ->> 'ok')::boolean or (v_result ->> 'active')::boolean then
    raise exception 'tenant kill switch deactivation failed: %', v_result;
  end if;
end
$$;

reset role;

do $$
declare
  v_integration_id uuid := (select id from test_ids where name = 'integration1');
  v_revision2 uuid := (select id from test_ids where name = 'revision2');
  v_result jsonb;
  v_switch_id uuid;
begin
  -- Global kill switch (service-role internal helper via RPC).
  v_result := public.site_integration_set_kill_switch(
    'global',
    null,
    null,
    true,
    'Global pause for maintenance',
    'cccc1111-1111-4111-8111-111111111111'
  );

  if not (v_result ->> 'ok')::boolean or v_result ->> 'scope' <> 'global' then
    raise exception 'global kill switch failed: %', v_result;
  end if;

  v_result := public.site_integration_authorize_execution(
    v_integration_id,
    'bbbb1111-1111-4111-8111-111111111111',
    v_revision2
  );

  if (v_result ->> 'allowed')::boolean or v_result ->> 'reason' <> 'kill_switch_active' then
    raise exception 'global kill switch must block execution: %', v_result;
  end if;

  v_result := public.site_integration_set_kill_switch(
    'global',
    null,
    null,
    false,
    'Global resume',
    null
  );

  -- Integration kill switch.
  v_result := public.site_integration_set_kill_switch(
    'integration',
    v_integration_id,
    null,
    true,
    'Site layout drift emergency',
    null
  );

  v_result := public.site_integration_authorize_execution(
    v_integration_id,
    'bbbb1111-1111-4111-8111-111111111111',
    v_revision2
  );

  if (v_result ->> 'allowed')::boolean or v_result ->> 'reason' <> 'kill_switch_active' then
    raise exception 'integration kill switch must block execution: %', v_result;
  end if;

  v_result := public.site_integration_set_kill_switch(
    'integration',
    v_integration_id,
    null,
    false,
    'Site fixed',
    null
  );
end
$$;

-- Canary drift flags health failing and blocks execution; passing canary restores.
do $$
declare
  v_integration_id uuid := (select id from test_ids where name = 'integration1');
  v_revision2 uuid := (select id from test_ids where name = 'revision2');
  v_result jsonb;
begin
  v_result := public.site_integration_record_canary(
    v_integration_id,
    v_revision2,
    'bbbb1111-1111-4111-8111-111111111111',
    'failed',
    true,
    '{"checks":[{"name":"submit","found":false}],"error_code":"selector_drift"}'::jsonb,
    'worker'
  );

  if v_result ->> 'health_status' <> 'failing' or not (v_result ->> 'drift_detected')::boolean then
    raise exception 'drift canary must flag integration: %', v_result;
  end if;

  if (
    select health_status from public.site_integrations where id = v_integration_id
  ) <> 'failing' then
    raise exception 'canary drift did not persist failing health';
  end if;

  v_result := public.site_integration_authorize_execution(
    v_integration_id,
    'bbbb1111-1111-4111-8111-111111111111',
    v_revision2
  );

  if (v_result ->> 'allowed')::boolean or v_result ->> 'reason' <> 'canary_drift' then
    raise exception 'drifted canary must block execution: %', v_result;
  end if;

  v_result := public.site_integration_record_canary(
    v_integration_id,
    v_revision2,
    null,
    'passed',
    false,
    '{"checks":[{"name":"submit","found":true}]}'::jsonb,
    'worker'
  );

  v_result := public.site_integration_authorize_execution(
    v_integration_id,
    'bbbb1111-1111-4111-8111-111111111111',
    v_revision2
  );

  if not (v_result ->> 'allowed')::boolean then
    raise exception 'recovered canary should authorize execution: %', v_result;
  end if;
end
$$;

-- Audit events and immutability.
do $$
declare
  v_integration_id uuid := (select id from test_ids where name = 'integration1');
  v_revision2 uuid := (select id from test_ids where name = 'revision2');
begin
  if not exists (
    select 1 from public.site_integration_events
    where integration_id = v_integration_id
      and action = 'site_integration.created'
  ) or not exists (
    select 1 from public.site_integration_events
    where integration_id = v_integration_id
      and action = 'site_integration_revision.approved'
      and target_id = v_revision2::text
  ) or not exists (
    select 1 from public.site_integration_events
    where integration_id = v_integration_id
      and action = 'site_integration_canary.failed'
  ) or not exists (
    select 1 from public.site_integration_events
    where integration_id = v_integration_id
      and action = 'site_integration.kill_switch_activated'
  ) or not exists (
    select 1 from public.site_integration_events
    where integration_id = v_integration_id
      and action = 'site_integration.tenant_enabled'
  ) then
    raise exception 'integration registry audit events are incomplete';
  end if;

  begin
    update public.site_integration_events
    set action = 'tampered'
    where integration_id = v_integration_id;
    raise exception 'audit events must be immutable';
  exception
    when others then
      if sqlerrm not like '%site_integration_event_immutable%' then raise; end if;
  end;

  begin
    update public.site_integration_canary_runs
    set result = 'passed'
    where integration_id = v_integration_id;
    raise exception 'canary runs must be immutable';
  exception
    when others then
      if sqlerrm not like '%site_integration_canary_immutable%' then raise; end if;
  end;

  begin
    update public.site_integration_kill_switches
    set reason = 'tampered reason'
    where integration_id = v_integration_id;
    raise exception 'kill switch reason must be immutable';
  exception
    when others then
      if sqlerrm not like '%site_integration_kill_switch_immutable%' then raise; end if;
  end;

  begin
    delete from public.site_integration_revisions where id = v_revision2;
    raise exception 'revisions must not be deletable';
  exception
    when others then
      if sqlerrm not like '%site_integration_revision_immutable%' then raise; end if;
  end;

  begin
    insert into public.site_integration_canary_runs (
      integration_id, integration_revision_id, result, details
    )
    values (
      v_integration_id,
      v_revision2,
      'passed',
      '{"credentials":{"password":"never"}}'::jsonb
    );
    raise exception 'canary details allowlist must reject secrets';
  exception
    when check_violation then null;
  end;
end
$$;

-- RLS visibility for staff: owner org 1 sees org1 enablement and switches;
-- owner org 2 does not see org1 tenant rows.
reset role;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'dddd1111-1111-4111-8111-111111111111',
    'role', 'authenticated'
  )::text,
  true
);

do $$
begin
  if (select count(*) from public.site_integration_tenant_enablements) <> 1 then
    raise exception 'owner org 1 should see exactly its enablement';
  end if;

  if (select count(*) from public.site_integration_kill_switches) < 1 then
    raise exception 'owner org 1 should see relevant kill switches';
  end if;

  if (select count(*) from public.site_integrations) < 2 then
    raise exception 'staff should see registry integrations';
  end if;

  if (select count(*) from public.site_integration_revisions) < 3 then
    raise exception 'staff should see versioned revisions';
  end if;

  if (select count(*) from public.site_integration_canary_runs) < 3 then
    raise exception 'owner/admin should see canary runs';
  end if;

  if (select count(*) from public.site_integration_events) < 5 then
    raise exception 'owner/admin should see registry audit events';
  end if;
end
$$;

reset role;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'dddd3333-3333-4333-8333-333333333333',
    'role', 'authenticated'
  )::text,
  true
);

do $$
begin
  if exists (
    select 1 from public.site_integration_tenant_enablements
    where organization_id = 'bbbb1111-1111-4111-8111-111111111111'
  ) then
    raise exception 'owner org 2 must not see org 1 enablement';
  end if;

  if exists (
    select 1 from public.site_integration_events
    where organization_id = 'bbbb1111-1111-4111-8111-111111111111'
  ) then
    raise exception 'owner org 2 must not see org 1 organization events';
  end if;
end
$$;

reset role;

rollback;
