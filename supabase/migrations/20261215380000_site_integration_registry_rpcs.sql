-- Step 4 (local-safe): trusted Integration Registry RPCs.
--
-- Service-role RPCs handle global draft/revision/review, canary recording,
-- global/integration kill switches, and execution authorization. Staff
-- Owner/Admin RPCs handle tenant enablement and tenant kill switches. Drafts
-- and prohibited/unapproved integrations never authorize live execution.

create or replace function public.site_integration_create_draft(
  p_spec jsonb,
  p_created_by_member_id uuid default null,
  p_owner_label text default 'platform'
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_domain text;
  v_url text;
  v_display text;
  v_institution text;
  v_program text;
  v_risk text;
  v_owner text := coalesce(nullif(btrim(p_owner_label), ''), 'platform');
  v_hash text;
  v_integration_id uuid;
  v_revision_id uuid;
begin
  perform public.site_integration_validate_spec(p_spec);

  if length(v_owner) > 120 then
    raise exception 'site_integration_payload_invalid';
  end if;

  v_domain := p_spec ->> 'canonicalDomain';
  v_url := btrim(p_spec ->> 'canonicalUrl');
  v_display := btrim(p_spec ->> 'displayName');
  v_institution := nullif(btrim(p_spec ->> 'institutionName'), '');
  v_program := nullif(btrim(p_spec ->> 'programName'), '');
  v_risk := p_spec ->> 'riskTier';

  if exists (
    select 1
    from public.site_integrations
    where canonical_domain = v_domain
      and canonical_url = v_url
  ) then
    raise exception 'site_integration_exists';
  end if;

  v_hash := encode(sha256(convert_to(p_spec::text, 'UTF8')), 'hex');

  insert into public.site_integrations (
    canonical_domain,
    canonical_url,
    display_name,
    institution_name,
    program_name,
    status,
    tos_status,
    risk_tier,
    health_status,
    owner_label,
    created_by_member_id
  )
  values (
    v_domain,
    v_url,
    v_display,
    v_institution,
    v_program,
    'draft',
    'unreviewed',
    v_risk,
    'unknown',
    v_owner,
    p_created_by_member_id
  )
  returning id into v_integration_id;

  insert into public.site_integration_revisions (
    integration_id,
    version,
    status,
    spec_json,
    spec_hash,
    created_by_member_id
  )
  values (
    v_integration_id,
    1,
    'draft',
    p_spec,
    v_hash,
    p_created_by_member_id
  )
  returning id into v_revision_id;

  update public.site_integrations
  set current_revision_id = v_revision_id
  where id = v_integration_id;

  return jsonb_build_object(
    'ok', true,
    'integration_id', v_integration_id,
    'revision_id', v_revision_id,
    'version', 1,
    'status', 'draft',
    'tos_status', 'unreviewed',
    'risk_tier', v_risk,
    'spec_hash', v_hash
  );
end;
$$;

create or replace function public.site_integration_create_revision(
  p_integration_id uuid,
  p_spec jsonb,
  p_created_by_member_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_integration public.site_integrations;
  v_domain text;
  v_url text;
  v_display text;
  v_institution text;
  v_program text;
  v_risk text;
  v_hash text;
  v_version integer;
  v_revision_id uuid;
begin
  if p_integration_id is null then
    raise exception 'site_integration_not_found';
  end if;

  perform public.site_integration_validate_spec(p_spec);

  select * into v_integration
  from public.site_integrations
  where id = p_integration_id
  for update;

  if v_integration.id is null then
    raise exception 'site_integration_not_found';
  end if;

  v_domain := p_spec ->> 'canonicalDomain';
  if v_domain <> v_integration.canonical_domain then
    raise exception 'site_integration_domain_mismatch';
  end if;

  v_url := btrim(p_spec ->> 'canonicalUrl');
  if exists (
    select 1
    from public.site_integrations
    where canonical_domain = v_domain
      and canonical_url = v_url
      and id <> p_integration_id
  ) then
    raise exception 'site_integration_exists';
  end if;

  v_display := btrim(p_spec ->> 'displayName');
  v_institution := nullif(btrim(p_spec ->> 'institutionName'), '');
  v_program := nullif(btrim(p_spec ->> 'programName'), '');
  v_risk := p_spec ->> 'riskTier';
  v_hash := encode(sha256(convert_to(p_spec::text, 'UTF8')), 'hex');

  select coalesce(max(version), 0) + 1
  into v_version
  from public.site_integration_revisions
  where integration_id = p_integration_id;

  if v_integration.current_revision_id is not null then
    update public.site_integration_revisions
    set status = 'superseded',
        reviewed_at = coalesce(reviewed_at, now())
    where id = v_integration.current_revision_id
      and status <> 'superseded';
  end if;

  insert into public.site_integration_revisions (
    integration_id,
    version,
    status,
    spec_json,
    spec_hash,
    created_by_member_id
  )
  values (
    p_integration_id,
    v_version,
    'draft',
    p_spec,
    v_hash,
    p_created_by_member_id
  )
  returning id into v_revision_id;

  update public.site_integrations
  set canonical_url = v_url,
      display_name = v_display,
      institution_name = v_institution,
      program_name = v_program,
      risk_tier = v_risk,
      status = 'draft',
      tos_status = 'unreviewed',
      health_status = 'unknown',
      current_revision_id = v_revision_id,
      last_canary_at = null,
      last_canary_revision_id = null
  where id = p_integration_id;

  return jsonb_build_object(
    'ok', true,
    'integration_id', p_integration_id,
    'revision_id', v_revision_id,
    'version', v_version,
    'status', 'draft',
    'spec_hash', v_hash
  );
end;
$$;

create or replace function public.site_integration_review(
  p_integration_id uuid,
  p_revision_id uuid,
  p_decision text,
  p_reviewer_member_id uuid default null,
  p_note text default null,
  p_tos_status text default null,
  p_risk_tier text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_integration public.site_integrations;
  v_revision public.site_integration_revisions;
  v_note text := nullif(btrim(p_note), '');
  v_tos text;
  v_risk text;
  v_decision_status text;
  v_integration_status text;
begin
  if p_integration_id is null or p_revision_id is null then
    raise exception 'site_integration_not_found';
  end if;

  if p_decision is null or p_decision not in ('validated', 'approved', 'prohibited') then
    raise exception 'site_integration_review_invalid';
  end if;

  if v_note is not null and length(v_note) > 2000 then
    raise exception 'site_integration_review_invalid';
  end if;

  if p_tos_status is not null
     and p_tos_status not in ('unreviewed', 'approved', 'prohibited') then
    raise exception 'site_integration_review_invalid';
  end if;

  if p_risk_tier is not null and p_risk_tier not in ('standard', 'high') then
    raise exception 'site_integration_review_invalid';
  end if;

  select * into v_integration
  from public.site_integrations
  where id = p_integration_id
  for update;

  if v_integration.id is null then
    raise exception 'site_integration_not_found';
  end if;

  if v_integration.current_revision_id is distinct from p_revision_id then
    raise exception 'site_integration_revision_not_current';
  end if;

  select * into v_revision
  from public.site_integration_revisions
  where id = p_revision_id
    and integration_id = p_integration_id
  for update;

  if v_revision.id is null then
    raise exception 'site_integration_revision_not_found';
  end if;

  v_tos := coalesce(p_tos_status, v_integration.tos_status);
  v_risk := coalesce(p_risk_tier, v_integration.risk_tier);

  if p_decision = 'approved' then
    if v_tos <> 'approved' then
      raise exception 'site_integration_tos_not_approved';
    end if;

    v_decision_status := 'approved';
    v_integration_status := 'approved';
  elsif p_decision = 'validated' then
    v_decision_status := 'validated';
    v_integration_status := 'in_review';
  else
    v_decision_status := 'prohibited';
    v_integration_status := 'prohibited';
  end if;

  if p_decision = 'approved' then
    update public.site_integration_revisions
    set status = 'superseded',
        reviewed_at = coalesce(reviewed_at, now())
    where integration_id = p_integration_id
      and id <> p_revision_id
      and status = 'approved';
  end if;

  update public.site_integration_revisions
  set status = v_decision_status,
      reviewed_by_member_id = coalesce(p_reviewer_member_id, reviewed_by_member_id),
      reviewed_at = now(),
      review_note = coalesce(v_note, review_note)
  where id = p_revision_id;

  update public.site_integrations
  set status = v_integration_status,
      tos_status = v_tos,
      risk_tier = v_risk
  where id = p_integration_id;

  return jsonb_build_object(
    'ok', true,
    'integration_id', p_integration_id,
    'revision_id', p_revision_id,
    'integration_status', v_integration_status,
    'revision_status', v_decision_status,
    'tos_status', v_tos,
    'risk_tier', v_risk
  );
end;
$$;

-- Internal kill-switch writer shared by service-role and staff-context RPCs.
create or replace function public.site_integration_apply_kill_switch(
  p_scope text,
  p_integration_id uuid,
  p_organization_id uuid,
  p_active boolean,
  p_reason text,
  p_actor_member_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_reason text := nullif(btrim(p_reason), '');
  v_existing public.site_integration_kill_switches;
  v_switch_id uuid;
begin
  if p_scope is null or p_scope not in ('global', 'integration', 'tenant') then
    raise exception 'site_integration_kill_switch_invalid';
  end if;

  if p_active is null or v_reason is null or length(v_reason) > 500 then
    raise exception 'site_integration_kill_switch_invalid';
  end if;

  if p_scope = 'global' then
    if p_integration_id is not null or p_organization_id is not null then
      raise exception 'site_integration_kill_switch_invalid';
    end if;
  elsif p_scope = 'integration' then
    if p_integration_id is null or p_organization_id is not null then
      raise exception 'site_integration_kill_switch_invalid';
    end if;

    if not exists (
      select 1 from public.site_integrations where id = p_integration_id
    ) then
      raise exception 'site_integration_not_found';
    end if;
  else
    if p_organization_id is null then
      raise exception 'site_integration_kill_switch_invalid';
    end if;

    if not exists (
      select 1 from public.organizations where id = p_organization_id
    ) then
      raise exception 'organization_not_found';
    end if;

    if p_integration_id is not null and not exists (
      select 1 from public.site_integrations where id = p_integration_id
    ) then
      raise exception 'site_integration_not_found';
    end if;
  end if;

  if p_active then
    select * into v_existing
    from public.site_integration_kill_switches
    where scope = p_scope
      and integration_id is not distinct from p_integration_id
      and organization_id is not distinct from p_organization_id
      and active
    limit 1
    for update;

    if v_existing.id is not null then
      return jsonb_build_object(
        'ok', true,
        'kill_switch_id', v_existing.id,
        'scope', v_existing.scope,
        'integration_id', v_existing.integration_id,
        'organization_id', v_existing.organization_id,
        'active', true,
        'reused', true
      );
    end if;

    insert into public.site_integration_kill_switches (
      scope,
      integration_id,
      organization_id,
      active,
      reason,
      activated_by_member_id
    )
    values (
      p_scope,
      p_integration_id,
      p_organization_id,
      true,
      v_reason,
      p_actor_member_id
    )
    returning id into v_switch_id;

    return jsonb_build_object(
      'ok', true,
      'kill_switch_id', v_switch_id,
      'scope', p_scope,
      'integration_id', p_integration_id,
      'organization_id', p_organization_id,
      'active', true,
      'reused', false
    );
  end if;

  select * into v_existing
  from public.site_integration_kill_switches
  where scope = p_scope
    and integration_id is not distinct from p_integration_id
    and organization_id is not distinct from p_organization_id
    and active
  order by activated_at desc
  limit 1
  for update;

  if v_existing.id is null then
    return jsonb_build_object(
      'ok', true,
      'kill_switch_id', null,
      'scope', p_scope,
      'integration_id', p_integration_id,
      'organization_id', p_organization_id,
      'active', false,
      'updated', false
    );
  end if;

  update public.site_integration_kill_switches
  set active = false,
      deactivated_at = now()
  where id = v_existing.id;

  return jsonb_build_object(
    'ok', true,
    'kill_switch_id', v_existing.id,
    'scope', p_scope,
    'integration_id', p_integration_id,
    'organization_id', p_organization_id,
    'active', false,
    'updated', true
  );
end;
$$;

create or replace function public.site_integration_set_kill_switch(
  p_scope text,
  p_integration_id uuid default null,
  p_organization_id uuid default null,
  p_active boolean default true,
  p_reason text default 'operator',
  p_actor_member_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  return public.site_integration_apply_kill_switch(
    p_scope,
    p_integration_id,
    p_organization_id,
    p_active,
    p_reason,
    p_actor_member_id
  );
end;
$$;

create or replace function public.staff_set_site_integration_enablement(
  p_integration_id uuid,
  p_enabled boolean
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_member uuid := app.current_staff_member_id();
  v_org uuid := app.current_staff_organization_id();
  v_role text := app.current_staff_role();
  v_integration public.site_integrations;
  v_enablement public.site_integration_tenant_enablements;
  v_revision_id uuid;
begin
  if v_member is null then
    raise exception 'staff_auth_required';
  end if;

  if v_role not in ('owner', 'admin') then
    raise exception 'staff_admin_required';
  end if;

  if v_org is null or not exists (
    select 1 from public.organizations where id = v_org and status = 'active'
  ) then
    raise exception 'organization_not_active';
  end if;

  if p_integration_id is null or p_enabled is null then
    raise exception 'site_integration_payload_invalid';
  end if;

  select * into v_integration
  from public.site_integrations
  where id = p_integration_id
  for update;

  if v_integration.id is null then
    raise exception 'site_integration_not_found';
  end if;

  if p_enabled then
    if v_integration.status <> 'approved' then
      raise exception 'site_integration_not_approved';
    end if;

    if v_integration.tos_status <> 'approved' then
      raise exception 'site_integration_tos_not_approved';
    end if;

    if v_integration.current_revision_id is null or not exists (
      select 1
      from public.site_integration_revisions r
      where r.id = v_integration.current_revision_id
        and r.integration_id = p_integration_id
        and r.status = 'approved'
    ) then
      raise exception 'site_integration_revision_not_approved';
    end if;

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
    values (
      v_org,
      p_integration_id,
      v_integration.current_revision_id,
      true,
      v_member,
      null,
      now(),
      null
    )
    on conflict (organization_id, integration_id) do update
      set integration_revision_id = excluded.integration_revision_id,
          enabled = true,
          enabled_by_member_id = excluded.enabled_by_member_id,
          enabled_at = now(),
          disabled_by_member_id = null,
          disabled_at = null;

    v_revision_id := v_integration.current_revision_id;

    return jsonb_build_object(
      'ok', true,
      'integration_id', p_integration_id,
      'organization_id', v_org,
      'enabled', true,
      'integration_revision_id', v_revision_id
    );
  end if;

  select * into v_enablement
  from public.site_integration_tenant_enablements
  where organization_id = v_org
    and integration_id = p_integration_id
  for update;

  if v_enablement.id is null then
    return jsonb_build_object(
      'ok', true,
      'integration_id', p_integration_id,
      'organization_id', v_org,
      'enabled', false,
      'integration_revision_id', null,
      'updated', false
    );
  end if;

  update public.site_integration_tenant_enablements
  set enabled = false,
      disabled_at = now(),
      disabled_by_member_id = v_member
  where id = v_enablement.id;

  return jsonb_build_object(
    'ok', true,
    'integration_id', p_integration_id,
    'organization_id', v_org,
    'enabled', false,
    'integration_revision_id', v_enablement.integration_revision_id,
    'updated', true
  );
end;
$$;

create or replace function public.staff_set_site_integration_kill_switch(
  p_integration_id uuid,
  p_active boolean,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_member uuid := app.current_staff_member_id();
  v_org uuid := app.current_staff_organization_id();
  v_role text := app.current_staff_role();
  v_result jsonb;
begin
  if v_member is null then
    raise exception 'staff_auth_required';
  end if;

  if v_role not in ('owner', 'admin') then
    raise exception 'staff_admin_required';
  end if;

  if v_org is null or not exists (
    select 1 from public.organizations where id = v_org and status = 'active'
  ) then
    raise exception 'organization_not_active';
  end if;

  v_result := public.site_integration_apply_kill_switch(
    'tenant',
    p_integration_id,
    v_org,
    p_active,
    p_reason,
    v_member
  );

  return v_result || jsonb_build_object('organization_id', v_org);
end;
$$;

create or replace function public.site_integration_record_canary(
  p_integration_id uuid,
  p_revision_id uuid default null,
  p_organization_id uuid default null,
  p_result text default 'passed',
  p_drift_detected boolean default false,
  p_details jsonb default '{}'::jsonb,
  p_source text default 'worker'
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_integration public.site_integrations;
  v_revision_id uuid;
  v_canary_id uuid;
  v_health text;
begin
  if p_integration_id is null
     or p_result is null
     or p_result not in ('passed', 'failed')
     or p_drift_detected is null
     or p_source is null
     or p_source not in ('worker', 'staff', 'system') then
    raise exception 'site_integration_canary_invalid';
  end if;

  if p_details is null or jsonb_typeof(p_details) <> 'object'
     or (p_details - 'checks' - 'error_code' - 'page_hash') <> '{}'::jsonb then
    raise exception 'site_integration_canary_invalid';
  end if;

  if p_details ? 'error_code' and p_details ->> 'error_code' is not null
     and (p_details ->> 'error_code') !~ '^[a-z][a-z0-9_]{0,63}$' then
    raise exception 'site_integration_canary_invalid';
  end if;

  select * into v_integration
  from public.site_integrations
  where id = p_integration_id
  for update;

  if v_integration.id is null then
    raise exception 'site_integration_not_found';
  end if;

  v_revision_id := coalesce(p_revision_id, v_integration.current_revision_id);
  if v_revision_id is null or not exists (
    select 1
    from public.site_integration_revisions r
    where r.id = v_revision_id
      and r.integration_id = p_integration_id
  ) then
    raise exception 'site_integration_revision_invalid';
  end if;

  if p_organization_id is not null and not exists (
    select 1 from public.organizations where id = p_organization_id
  ) then
    raise exception 'organization_not_found';
  end if;

  insert into public.site_integration_canary_runs (
    integration_id,
    integration_revision_id,
    organization_id,
    result,
    drift_detected,
    details,
    source
  )
  values (
    p_integration_id,
    v_revision_id,
    p_organization_id,
    p_result,
    p_drift_detected,
    p_details,
    p_source
  )
  returning id into v_canary_id;

  if p_result = 'passed' and not p_drift_detected then
    v_health := 'passing';
  else
    v_health := 'failing';
  end if;

  update public.site_integrations
  set health_status = v_health,
      last_canary_at = now(),
      last_canary_revision_id = v_revision_id
  where id = p_integration_id;

  return jsonb_build_object(
    'ok', true,
    'canary_id', v_canary_id,
    'health_status', v_health,
    'drift_detected', p_drift_detected
  );
end;
$$;

create or replace function public.site_integration_authorize_execution(
  p_integration_id uuid,
  p_organization_id uuid,
  p_revision_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_integration public.site_integrations;
  v_revision_id uuid;
  v_enablement public.site_integration_tenant_enablements;
  v_revision public.site_integration_revisions;
begin
  if p_integration_id is null or p_organization_id is null then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'not_found',
      'integration_id', p_integration_id,
      'organization_id', p_organization_id,
      'revision_id', null
    );
  end if;

  select * into v_integration
  from public.site_integrations
  where id = p_integration_id;

  if v_integration.id is null then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'not_found',
      'integration_id', p_integration_id,
      'organization_id', p_organization_id,
      'revision_id', null
    );
  end if;

  v_revision_id := coalesce(p_revision_id, v_integration.current_revision_id);

  if not exists (
    select 1
    from public.organizations o
    where o.id = p_organization_id
      and o.status = 'active'
  ) then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'organization_inactive',
      'integration_id', p_integration_id,
      'organization_id', p_organization_id,
      'revision_id', v_revision_id
    );
  end if;

  if v_integration.status <> 'approved' then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'integration_not_approved',
      'integration_id', p_integration_id,
      'organization_id', p_organization_id,
      'revision_id', v_revision_id,
      'integration_status', v_integration.status
    );
  end if;

  if v_integration.tos_status <> 'approved' then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'tos_not_approved',
      'integration_id', p_integration_id,
      'organization_id', p_organization_id,
      'revision_id', v_revision_id,
      'tos_status', v_integration.tos_status
    );
  end if;

  if v_integration.health_status = 'failing' then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'canary_drift',
      'integration_id', p_integration_id,
      'organization_id', p_organization_id,
      'revision_id', v_revision_id,
      'health_status', v_integration.health_status
    );
  end if;

  if v_integration.health_status <> 'passing' then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'canary_not_verified',
      'integration_id', p_integration_id,
      'organization_id', p_organization_id,
      'revision_id', v_revision_id,
      'health_status', v_integration.health_status
    );
  end if;

  if v_integration.current_revision_id is null
     or v_integration.current_revision_id <> v_revision_id then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'revision_mismatch',
      'integration_id', p_integration_id,
      'organization_id', p_organization_id,
      'revision_id', v_revision_id
    );
  end if;

  select * into v_revision
  from public.site_integration_revisions
  where id = v_revision_id
    and integration_id = p_integration_id;

  if v_revision.id is null or v_revision.status <> 'approved' then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'revision_mismatch',
      'integration_id', p_integration_id,
      'organization_id', p_organization_id,
      'revision_id', v_revision_id
    );
  end if;

  if exists (
    select 1
    from public.site_integration_kill_switches ks
    where ks.active
      and (
        ks.scope = 'global'
        or (ks.scope = 'integration' and ks.integration_id = p_integration_id)
        or (
          ks.scope = 'tenant'
          and ks.organization_id = p_organization_id
          and (ks.integration_id is null or ks.integration_id = p_integration_id)
        )
      )
  ) then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'kill_switch_active',
      'integration_id', p_integration_id,
      'organization_id', p_organization_id,
      'revision_id', v_revision_id
    );
  end if;

  select * into v_enablement
  from public.site_integration_tenant_enablements
  where organization_id = p_organization_id
    and integration_id = p_integration_id;

  if v_enablement.id is null or not v_enablement.enabled then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'tenant_not_enabled',
      'integration_id', p_integration_id,
      'organization_id', p_organization_id,
      'revision_id', v_revision_id
    );
  end if;

  if v_enablement.integration_revision_id <> v_revision_id then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'revision_mismatch',
      'integration_id', p_integration_id,
      'organization_id', p_organization_id,
      'revision_id', v_revision_id
    );
  end if;

  return jsonb_build_object(
    'allowed', true,
    'reason', 'allowed',
    'integration_id', p_integration_id,
    'organization_id', p_organization_id,
    'revision_id', v_revision_id,
    'risk_tier', v_integration.risk_tier,
    'requires_approval', true,
    'high_risk', v_integration.risk_tier = 'high',
    'requires_assigned_reviewer', v_integration.risk_tier = 'high'
  );
end;
$$;

revoke all on function public.site_integration_create_draft(jsonb, uuid, text)
  from public, anon, authenticated;
revoke all on function public.site_integration_create_revision(uuid, jsonb, uuid)
  from public, anon, authenticated;
revoke all on function public.site_integration_review(uuid, uuid, text, uuid, text, text, text)
  from public, anon, authenticated;
revoke all on function public.site_integration_apply_kill_switch(text, uuid, uuid, boolean, text, uuid)
  from public, anon, authenticated;
revoke all on function public.site_integration_set_kill_switch(text, uuid, uuid, boolean, text, uuid)
  from public, anon, authenticated;
revoke all on function public.site_integration_record_canary(uuid, uuid, uuid, text, boolean, jsonb, text)
  from public, anon, authenticated;
revoke all on function public.site_integration_authorize_execution(uuid, uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.staff_set_site_integration_enablement(uuid, boolean)
  from public, anon;
revoke all on function public.staff_set_site_integration_kill_switch(uuid, boolean, text)
  from public, anon;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.staff_set_site_integration_enablement(uuid, boolean)
      to authenticated;
    grant execute on function public.staff_set_site_integration_kill_switch(uuid, boolean, text)
      to authenticated;
  end if;

  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.site_integration_create_draft(jsonb, uuid, text)
      to service_role;
    grant execute on function public.site_integration_create_revision(uuid, jsonb, uuid)
      to service_role;
    grant execute on function public.site_integration_review(uuid, uuid, text, uuid, text, text, text)
      to service_role;
    grant execute on function public.site_integration_set_kill_switch(text, uuid, uuid, boolean, text, uuid)
      to service_role;
    grant execute on function public.site_integration_record_canary(uuid, uuid, uuid, text, boolean, jsonb, text)
      to service_role;
    grant execute on function public.site_integration_authorize_execution(uuid, uuid, uuid)
      to service_role;
  end if;
end
$$;
