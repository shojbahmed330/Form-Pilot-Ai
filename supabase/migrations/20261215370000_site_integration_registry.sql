-- Step 4 (local-safe): versioned Site Integration Registry.
-- Global reference data (integrations + immutable revisions), tenant
-- enablement pinned to approved revisions, audited kill switches, append-only
-- canary results/events, and deny-by-default RLS. Hosted apply requires owner
-- approval.

create table public.site_integrations (
  id uuid primary key default gen_random_uuid(),
  canonical_domain text not null
    check (
      length(canonical_domain) <= 253
      and canonical_domain ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$'
    ),
  canonical_url text not null
    check (length(canonical_url) <= 2000 and canonical_url ~ '^https://'),
  display_name text not null check (length(btrim(display_name)) between 1 and 200),
  institution_name text
    check (institution_name is null or length(btrim(institution_name)) between 1 and 200),
  program_name text
    check (program_name is null or length(btrim(program_name)) between 1 and 200),
  status text not null default 'draft'
    check (status in ('draft', 'in_review', 'approved', 'prohibited', 'disabled')),
  tos_status text not null default 'unreviewed'
    check (tos_status in ('unreviewed', 'approved', 'prohibited')),
  risk_tier text not null default 'standard'
    check (risk_tier in ('standard', 'high')),
  health_status text not null default 'unknown'
    check (health_status in ('unknown', 'passing', 'failing')),
  current_revision_id uuid,
  last_canary_at timestamptz,
  last_canary_revision_id uuid,
  owner_label text not null default 'platform'
    check (length(btrim(owner_label)) between 1 and 120),
  created_by_member_id uuid
    references public.organization_members (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint site_integrations_canonical_url_key
    unique (canonical_domain, canonical_url),
  constraint site_integrations_id_domain_key
    unique (id, canonical_domain)
);

comment on table public.site_integrations is
  'Global site/program Integration Registry root. Draft specs never authorize live execution; policy review, ToS status, canary health, tenant enablement, and kill switches gate execution.';

create table public.site_integration_revisions (
  id uuid primary key default gen_random_uuid(),
  integration_id uuid not null
    references public.site_integrations (id) on delete cascade,
  version integer not null check (version > 0),
  status text not null default 'draft'
    check (status in ('draft', 'validated', 'approved', 'prohibited', 'superseded')),
  spec_json jsonb not null,
  spec_hash text not null check (spec_hash ~ '^[0-9a-f]{64}$'),
  created_by_member_id uuid
    references public.organization_members (id) on delete set null,
  created_at timestamptz not null default now(),
  reviewed_by_member_id uuid
    references public.organization_members (id) on delete set null,
  reviewed_at timestamptz,
  review_note text
    check (review_note is null or length(btrim(review_note)) between 1 and 2000),
  constraint site_integration_revisions_integration_version_key
    unique (integration_id, version),
  constraint site_integration_revisions_id_integration_key
    unique (id, integration_id),
  constraint site_integration_revisions_spec_shape
    check (
      jsonb_typeof(spec_json) = 'object'
      and spec_json ?& array[
        'canonicalDomain',
        'canonicalUrl',
        'displayName',
        'urlPatterns',
        'fieldMap',
        'requirementRefs',
        'authMethod',
        'blockers',
        'successSignal',
        'selectors',
        'testTargetUrl',
        'riskTier'
      ]
      and (
        spec_json
          - 'canonicalDomain'
          - 'canonicalUrl'
          - 'displayName'
          - 'institutionName'
          - 'programName'
          - 'urlPatterns'
          - 'fieldMap'
          - 'requirementRefs'
          - 'authMethod'
          - 'blockers'
          - 'successSignal'
          - 'selectors'
          - 'testTargetUrl'
          - 'riskTier'
          - 'tosNotes'
          - 'rateLimitNotes'
          - 'knownFailureModes'
      ) = '{}'::jsonb
      and jsonb_typeof(spec_json -> 'canonicalDomain') = 'string'
      and spec_json ->> 'canonicalDomain'
        ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$'
      and jsonb_typeof(spec_json -> 'canonicalUrl') = 'string'
      and spec_json ->> 'canonicalUrl' ~ '^https://'
      and jsonb_typeof(spec_json -> 'testTargetUrl') = 'string'
      and spec_json ->> 'testTargetUrl' ~ '^https://'
      and jsonb_typeof(spec_json -> 'displayName') = 'string'
      and length(btrim(spec_json ->> 'displayName')) between 1 and 200
      and jsonb_typeof(spec_json -> 'urlPatterns') = 'array'
      and jsonb_typeof(spec_json -> 'fieldMap') = 'array'
      and jsonb_typeof(spec_json -> 'requirementRefs') = 'array'
      and jsonb_typeof(spec_json -> 'blockers') = 'array'
      and jsonb_typeof(spec_json -> 'successSignal') = 'object'
      and jsonb_typeof(spec_json -> 'selectors') = 'array'
      and spec_json ->> 'authMethod' in (
        'public',
        'account_login',
        'oauth_sso',
        'account_creation_required',
        'manual_assisted'
      )
      and spec_json ->> 'riskTier' in ('standard', 'high')
    )
);

comment on table public.site_integration_revisions is
  'Immutable versioned Integration Spec content (review fields/status may change). Draft/AI-discovered revisions cannot execute until approved and enabled.';

create index site_integration_revisions_integration_idx
  on public.site_integration_revisions (integration_id, version desc);

alter table public.site_integrations
  add constraint site_integrations_current_revision_fk
  foreign key (current_revision_id, id)
  references public.site_integration_revisions (id, integration_id)
  on delete restrict;

alter table public.site_integrations
  add constraint site_integrations_last_canary_revision_fk
  foreign key (last_canary_revision_id, id)
  references public.site_integration_revisions (id, integration_id)
  on delete restrict;

create table public.site_integration_tenant_enablements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations (id) on delete cascade,
  integration_id uuid not null
    references public.site_integrations (id) on delete cascade,
  integration_revision_id uuid not null,
  enabled boolean not null default true,
  enabled_by_member_id uuid
    references public.organization_members (id) on delete set null,
  disabled_by_member_id uuid
    references public.organization_members (id) on delete set null,
  enabled_at timestamptz not null default now(),
  disabled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint site_integration_tenant_enablements_org_integration_key
    unique (organization_id, integration_id),
  constraint site_integration_tenant_enablements_revision_fk
    foreign key (integration_revision_id, integration_id)
    references public.site_integration_revisions (id, integration_id)
    on delete restrict,
  constraint site_integration_tenant_enablements_disabled_time
    check (enabled or disabled_at is not null),
  constraint site_integration_tenant_enablements_enabled_no_disabled_time
    check (not enabled or disabled_at is null)
);

create index site_integration_tenant_enablements_org_idx
  on public.site_integration_tenant_enablements (organization_id, enabled);

create table public.site_integration_kill_switches (
  id uuid primary key default gen_random_uuid(),
  scope text not null check (scope in ('global', 'integration', 'tenant')),
  integration_id uuid
    references public.site_integrations (id) on delete cascade,
  organization_id uuid
    references public.organizations (id) on delete cascade,
  active boolean not null default true,
  reason text not null check (length(btrim(reason)) between 1 and 500),
  activated_by_member_id uuid
    references public.organization_members (id) on delete set null,
  activated_at timestamptz not null default now(),
  deactivated_at timestamptz,
  constraint site_integration_kill_switches_scope_shape
    check (
      (scope = 'global' and integration_id is null and organization_id is null)
      or (scope = 'integration' and integration_id is not null and organization_id is null)
      or (scope = 'tenant' and organization_id is not null)
    ),
  constraint site_integration_kill_switches_deactivated_time
    check (active or deactivated_at is not null),
  constraint site_integration_kill_switches_deactivation_order
    check (deactivated_at is null or deactivated_at >= activated_at)
);

create index site_integration_kill_switches_active_idx
  on public.site_integration_kill_switches (scope, integration_id, organization_id)
  where active;

create table public.site_integration_canary_runs (
  id uuid primary key default gen_random_uuid(),
  integration_id uuid not null
    references public.site_integrations (id) on delete cascade,
  integration_revision_id uuid not null,
  organization_id uuid
    references public.organizations (id) on delete set null,
  result text not null check (result in ('passed', 'failed')),
  drift_detected boolean not null default false,
  details jsonb not null default '{}'::jsonb
    check (
      jsonb_typeof(details) = 'object'
      and (
        details - 'checks' - 'error_code' - 'page_hash'
      ) = '{}'::jsonb
    ),
  source text not null default 'worker'
    check (source in ('worker', 'staff', 'system')),
  created_at timestamptz not null default now(),
  constraint site_integration_canary_runs_revision_fk
    foreign key (integration_revision_id, integration_id)
    references public.site_integration_revisions (id, integration_id)
    on delete restrict
);

create index site_integration_canary_runs_integration_idx
  on public.site_integration_canary_runs (integration_id, created_at desc);

create table public.site_integration_events (
  id uuid primary key default gen_random_uuid(),
  integration_id uuid
    references public.site_integrations (id) on delete set null,
  organization_id uuid
    references public.organizations (id) on delete set null,
  actor_type text not null
    check (actor_type in ('staff', 'system', 'worker')),
  actor_member_id uuid
    references public.organization_members (id) on delete set null,
  action text not null check (length(btrim(action)) between 1 and 120),
  target_type text not null check (length(btrim(target_type)) between 1 and 80),
  target_id text,
  metadata jsonb not null default '{}'::jsonb
    check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now()
);

comment on table public.site_integration_events is
  'Append-only Integration Registry audit stream (global and tenant-scoped). Writes only via trusted triggers/RPCs.';

create index site_integration_events_integration_idx
  on public.site_integration_events (integration_id, created_at desc);
create index site_integration_events_org_idx
  on public.site_integration_events (organization_id, created_at desc);

create trigger site_integrations_set_updated_at
before update on public.site_integrations
for each row execute function public.set_updated_at();

create trigger site_integration_tenant_enablements_set_updated_at
before update on public.site_integration_tenant_enablements
for each row execute function public.set_updated_at();

-- Validate the full Integration Spec shape (shared contract mirrored in SQL).
create or replace function public.site_integration_validate_spec(p_spec jsonb)
returns void
language plpgsql
immutable
set search_path = pg_catalog, public
as $$
declare
  v_domain text;
  v_url text;
  v_host text;
  v_pattern text;
  v_patterns text[] := array[]::text[];
  v_item jsonb;
  v_key text;
  v_name text;
  v_names text[] := array[]::text[];
  v_selector text;
begin
  if p_spec is null or jsonb_typeof(p_spec) <> 'object' then
    raise exception 'site_integration_spec_invalid';
  end if;

  if (
    p_spec
      - 'canonicalDomain'
      - 'canonicalUrl'
      - 'displayName'
      - 'institutionName'
      - 'programName'
      - 'urlPatterns'
      - 'fieldMap'
      - 'requirementRefs'
      - 'authMethod'
      - 'blockers'
      - 'successSignal'
      - 'selectors'
      - 'testTargetUrl'
      - 'riskTier'
      - 'tosNotes'
      - 'rateLimitNotes'
      - 'knownFailureModes'
  ) <> '{}'::jsonb then
    raise exception 'site_integration_spec_invalid: unexpected field';
  end if;

  if not (p_spec ?& array[
    'canonicalDomain',
    'canonicalUrl',
    'displayName',
    'urlPatterns',
    'fieldMap',
    'requirementRefs',
    'authMethod',
    'blockers',
    'successSignal',
    'selectors',
    'testTargetUrl',
    'riskTier'
  ]) then
    raise exception 'site_integration_spec_invalid: missing field';
  end if;

  if jsonb_typeof(p_spec -> 'canonicalDomain') <> 'string' then
    raise exception 'site_integration_spec_invalid: canonical domain';
  end if;

  v_domain := p_spec ->> 'canonicalDomain';
  if length(v_domain) > 253
     or v_domain !~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$' then
    raise exception 'site_integration_spec_invalid: canonical domain';
  end if;

  if jsonb_typeof(p_spec -> 'displayName') <> 'string'
     or length(btrim(p_spec ->> 'displayName')) not between 1 and 200 then
    raise exception 'site_integration_spec_invalid: display name';
  end if;

  foreach v_key in array array['institutionName', 'programName'] loop
    if p_spec ? v_key and p_spec -> v_key <> 'null'::jsonb then
      if jsonb_typeof(p_spec -> v_key) <> 'string'
         or length(btrim(p_spec ->> v_key)) not between 1 and 200 then
        raise exception 'site_integration_spec_invalid: optional name';
      end if;
    end if;
  end loop;

  foreach v_key in array array['tosNotes', 'rateLimitNotes'] loop
    if p_spec ? v_key and p_spec -> v_key <> 'null'::jsonb then
      if jsonb_typeof(p_spec -> v_key) <> 'string' then
        raise exception 'site_integration_spec_invalid: notes';
      end if;

      if length(btrim(p_spec ->> v_key)) > (
        case when v_key = 'tosNotes' then 2000 else 1000 end
      ) then
        raise exception 'site_integration_spec_invalid: notes';
      end if;
    end if;
  end loop;

  foreach v_key in array array['canonicalUrl', 'testTargetUrl'] loop
    if jsonb_typeof(p_spec -> v_key) <> 'string' then
      raise exception 'site_integration_spec_invalid: url';
    end if;

    v_url := btrim(p_spec ->> v_key);
    if length(v_url) > 2000 or v_url !~ '^https://[^[:space:]@]+$' then
      raise exception 'site_integration_spec_invalid: url';
    end if;

    v_host := lower(split_part(split_part(v_url, '://', 2), '/', 1));
    v_host := split_part(v_host, '?', 1);
    if v_host <> v_domain or position(':' in v_host) > 0 then
      raise exception 'site_integration_spec_invalid: url domain';
    end if;
  end loop;

  if jsonb_typeof(p_spec -> 'urlPatterns') <> 'array'
     or jsonb_array_length(p_spec -> 'urlPatterns') = 0 then
    raise exception 'site_integration_spec_invalid: url patterns';
  end if;

  for v_item in select value from jsonb_array_elements(p_spec -> 'urlPatterns') loop
    if jsonb_typeof(v_item) <> 'string' then
      raise exception 'site_integration_spec_invalid: url pattern';
    end if;

    v_pattern := btrim(v_item #>> '{}');
    if length(v_pattern) = 0
       or length(v_pattern) > 300
       or v_pattern !~ '^[A-Za-z0-9._~!$&()+,;=:@%/?*-]+$'
       or not (
         left(v_pattern, 1) = '/'
         or left(v_pattern, length('https://' || v_domain || '/')) = 'https://' || v_domain || '/'
       ) then
      raise exception 'site_integration_spec_invalid: url pattern';
    end if;

    if v_pattern = any(v_patterns) then
      raise exception 'site_integration_spec_invalid: duplicate url pattern';
    end if;

    v_patterns := array_append(v_patterns, v_pattern);
  end loop;

  if jsonb_typeof(p_spec -> 'fieldMap') <> 'array' then
    raise exception 'site_integration_spec_invalid: field map';
  end if;

  v_names := array[]::text[];
  for v_item in select value from jsonb_array_elements(p_spec -> 'fieldMap') loop
    if jsonb_typeof(v_item) <> 'object' then
      raise exception 'site_integration_spec_invalid: field map';
    end if;

    if (
      v_item - 'externalKey' - 'label' - 'semanticKey' - 'source' - 'required' - 'selector' - 'inputType'
    ) <> '{}'::jsonb
       or not (v_item ?& array['externalKey', 'label', 'semanticKey', 'source', 'required']) then
      raise exception 'site_integration_spec_invalid: field map';
    end if;

    if jsonb_typeof(v_item -> 'externalKey') <> 'string'
       or (v_item ->> 'externalKey') !~ '^[A-Za-z][A-Za-z0-9_.-]{0,63}$' then
      raise exception 'site_integration_spec_invalid: field map key';
    end if;

    v_key := v_item ->> 'externalKey';
    if v_key = any(v_names) then
      raise exception 'site_integration_spec_invalid: duplicate field map key';
    end if;

    v_names := array_append(v_names, v_key);

    if jsonb_typeof(v_item -> 'label') <> 'string'
       or length(btrim(v_item ->> 'label')) not between 1 and 200
       or jsonb_typeof(v_item -> 'semanticKey') <> 'string'
       or (v_item ->> 'semanticKey') !~ '^[a-z][a-z0-9_.-]{0,63}$'
       or jsonb_typeof(v_item -> 'source') <> 'string'
       or (v_item ->> 'source') not in ('profile', 'vault', 'ai_extracted', 'manual')
       or jsonb_typeof(v_item -> 'required') <> 'boolean' then
      raise exception 'site_integration_spec_invalid: field map entry';
    end if;

    if v_item ? 'selector' and v_item -> 'selector' <> 'null'::jsonb then
      if jsonb_typeof(v_item -> 'selector') <> 'string'
         or length(btrim(v_item ->> 'selector')) not between 1 and 300 then
        raise exception 'site_integration_spec_invalid: field map selector';
      end if;
    end if;

    if v_item ? 'inputType' and v_item -> 'inputType' <> 'null'::jsonb then
      if jsonb_typeof(v_item -> 'inputType') <> 'string'
         or length(btrim(v_item ->> 'inputType')) not between 1 and 40 then
        raise exception 'site_integration_spec_invalid: field map input type';
      end if;
    end if;
  end loop;

  if jsonb_typeof(p_spec -> 'requirementRefs') <> 'array' then
    raise exception 'site_integration_spec_invalid: requirement refs';
  end if;

  v_names := array[]::text[];
  for v_item in select value from jsonb_array_elements(p_spec -> 'requirementRefs') loop
    if jsonb_typeof(v_item) <> 'string' then
      raise exception 'site_integration_spec_invalid: requirement ref';
    end if;

    v_name := btrim(v_item #>> '{}');
    if length(v_name) not between 1 and 120 or v_name = any(v_names) then
      raise exception 'site_integration_spec_invalid: requirement ref';
    end if;

    v_names := array_append(v_names, v_name);
  end loop;

  if jsonb_typeof(p_spec -> 'authMethod') <> 'string'
     or (p_spec ->> 'authMethod') not in (
       'public',
       'account_login',
       'oauth_sso',
       'account_creation_required',
       'manual_assisted'
     ) then
    raise exception 'site_integration_spec_invalid: auth method';
  end if;

  if jsonb_typeof(p_spec -> 'blockers') <> 'array' then
    raise exception 'site_integration_spec_invalid: blockers';
  end if;

  for v_item in select value from jsonb_array_elements(p_spec -> 'blockers') loop
    if jsonb_typeof(v_item) <> 'object'
       or (v_item - 'type' - 'selector' - 'notes') <> '{}'::jsonb
       or not (v_item ? 'type')
       or jsonb_typeof(v_item -> 'type') <> 'string'
       or (v_item ->> 'type') not in (
         'captcha',
         'otp_mfa',
         'payment',
         'identity_verification',
         'terms_acceptance',
         'login_required',
         'account_creation',
         'anti_bot'
       ) then
      raise exception 'site_integration_spec_invalid: blocker';
    end if;

    if v_item ? 'selector' and v_item -> 'selector' <> 'null'::jsonb then
      if jsonb_typeof(v_item -> 'selector') <> 'string'
         or length(btrim(v_item ->> 'selector')) not between 1 and 300 then
        raise exception 'site_integration_spec_invalid: blocker selector';
      end if;
    end if;

    if v_item ? 'notes' and v_item -> 'notes' <> 'null'::jsonb then
      if jsonb_typeof(v_item -> 'notes') <> 'string'
         or length(btrim(v_item ->> 'notes')) not between 1 and 500 then
        raise exception 'site_integration_spec_invalid: blocker notes';
      end if;
    end if;
  end loop;

  if jsonb_typeof(p_spec -> 'successSignal') <> 'object'
     or (
       (p_spec -> 'successSignal') - 'selector' - 'textPattern' - 'receiptFormat'
     ) <> '{}'::jsonb
     or not ((p_spec -> 'successSignal') ? 'selector')
     or jsonb_typeof(p_spec -> 'successSignal' -> 'selector') <> 'string'
     or length(btrim(p_spec -> 'successSignal' ->> 'selector')) not between 1 and 300 then
    raise exception 'site_integration_spec_invalid: success signal';
  end if;

  if (p_spec -> 'successSignal') ? 'textPattern'
     and p_spec -> 'successSignal' -> 'textPattern' <> 'null'::jsonb then
    if jsonb_typeof(p_spec -> 'successSignal' -> 'textPattern') <> 'string'
       or length(btrim(p_spec -> 'successSignal' ->> 'textPattern')) > 300 then
      raise exception 'site_integration_spec_invalid: success signal';
    end if;
  end if;

  if (p_spec -> 'successSignal') ? 'receiptFormat'
     and p_spec -> 'successSignal' -> 'receiptFormat' <> 'null'::jsonb then
    if jsonb_typeof(p_spec -> 'successSignal' -> 'receiptFormat') <> 'string'
       or (p_spec -> 'successSignal' ->> 'receiptFormat') not in (
         'text', 'reference', 'pdf', 'unknown'
       ) then
      raise exception 'site_integration_spec_invalid: receipt format';
    end if;
  end if;

  if jsonb_typeof(p_spec -> 'selectors') <> 'array'
     or jsonb_array_length(p_spec -> 'selectors') = 0 then
    raise exception 'site_integration_spec_invalid: selectors';
  end if;

  v_names := array[]::text[];
  for v_item in select value from jsonb_array_elements(p_spec -> 'selectors') loop
    if jsonb_typeof(v_item) <> 'object'
       or (v_item - 'name' - 'selector' - 'required' - 'kind') <> '{}'::jsonb
       or not (v_item ?& array['name', 'selector', 'required', 'kind'])
       or jsonb_typeof(v_item -> 'name') <> 'string'
       or length(btrim(v_item ->> 'name')) not between 1 and 120
       or jsonb_typeof(v_item -> 'selector') <> 'string'
       or length(btrim(v_item ->> 'selector')) not between 1 and 300
       or jsonb_typeof(v_item -> 'required') <> 'boolean'
       or jsonb_typeof(v_item -> 'kind') <> 'string'
       or (v_item ->> 'kind') not in ('field', 'submit', 'success', 'blocker') then
      raise exception 'site_integration_spec_invalid: selector check';
    end if;

    v_name := btrim(v_item ->> 'name');
    if v_name = any(v_names) then
      raise exception 'site_integration_spec_invalid: duplicate selector name';
    end if;

    v_names := array_append(v_names, v_name);
    v_selector := v_item ->> 'selector';

    if v_selector is null then
      raise exception 'site_integration_spec_invalid: selector check';
    end if;
  end loop;

  if jsonb_typeof(p_spec -> 'riskTier') <> 'string'
     or (p_spec ->> 'riskTier') not in ('standard', 'high') then
    raise exception 'site_integration_spec_invalid: risk tier';
  end if;

  if p_spec ? 'knownFailureModes'
     and p_spec -> 'knownFailureModes' <> 'null'::jsonb then
    if jsonb_typeof(p_spec -> 'knownFailureModes') <> 'array'
       or jsonb_array_length(p_spec -> 'knownFailureModes') > 20 then
      raise exception 'site_integration_spec_invalid: known failure modes';
    end if;

    for v_item in select value from jsonb_array_elements(p_spec -> 'knownFailureModes') loop
      if jsonb_typeof(v_item) <> 'string'
         or length(btrim(v_item #>> '{}')) not between 1 and 500 then
        raise exception 'site_integration_spec_invalid: known failure modes';
      end if;
    end loop;
  end if;
end;
$$;

-- Revision content is immutable; only review status/lifecycle transitions are
-- permitted, and validation/approval/prohibition requires review metadata.
create or replace function public.site_integration_revisions_guard_mutation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'site_integration_revision_immutable';
  end if;

  if new.id is distinct from old.id
     or new.integration_id is distinct from old.integration_id
     or new.version is distinct from old.version
     or new.spec_json is distinct from old.spec_json
     or new.spec_hash is distinct from old.spec_hash
     or new.created_by_member_id is distinct from old.created_by_member_id
     or new.created_at is distinct from old.created_at then
    raise exception 'site_integration_revision_immutable';
  end if;

  if new.status is distinct from old.status then
    if not (
      (old.status = 'draft' and new.status in ('validated', 'approved', 'prohibited', 'superseded'))
      or (old.status = 'validated' and new.status in ('approved', 'prohibited', 'superseded'))
      or (old.status = 'approved' and new.status in ('superseded', 'prohibited'))
      or (old.status = 'prohibited' and new.status in ('approved', 'superseded'))
    ) then
      raise exception 'site_integration_revision_invalid_transition';
    end if;

    if new.status in ('validated', 'approved', 'prohibited')
       and new.reviewed_at is null then
      raise exception 'site_integration_review_required';
    end if;
  end if;

  return new;
end;
$$;

create trigger site_integration_revisions_guard
before update or delete on public.site_integration_revisions
for each row execute function public.site_integration_revisions_guard_mutation();

create or replace function public.site_integration_kill_switches_guard_mutation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'site_integration_kill_switch_immutable';
  end if;

  if new.id is distinct from old.id
     or new.scope is distinct from old.scope
     or new.integration_id is distinct from old.integration_id
     or new.organization_id is distinct from old.organization_id
     or new.reason is distinct from old.reason
     or new.activated_by_member_id is distinct from old.activated_by_member_id
     or new.activated_at is distinct from old.activated_at then
    raise exception 'site_integration_kill_switch_immutable';
  end if;

  if old.active and not new.active and new.deactivated_at is not null then
    return new;
  end if;

  if new.active = old.active and new.deactivated_at is not distinct from old.deactivated_at then
    return new;
  end if;

  raise exception 'site_integration_kill_switch_immutable';
end;
$$;

create trigger site_integration_kill_switches_guard
before update or delete on public.site_integration_kill_switches
for each row execute function public.site_integration_kill_switches_guard_mutation();

create or replace function public.site_integration_canary_runs_reject_mutation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  raise exception 'site_integration_canary_immutable';
end;
$$;

create trigger site_integration_canary_runs_immutable
before update or delete on public.site_integration_canary_runs
for each row execute function public.site_integration_canary_runs_reject_mutation();

create or replace function public.site_integration_events_reject_mutation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  raise exception 'site_integration_event_immutable';
end;
$$;

create trigger site_integration_events_immutable
before update or delete on public.site_integration_events
for each row execute function public.site_integration_events_reject_mutation();

create or replace function public.site_integration_audit_trigger()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_integration uuid;
  v_organization uuid;
  v_actor_member uuid := app.current_staff_member_id();
  v_actor_type text := 'system';
  v_action text;
  v_target_type text;
  v_target_id text := null;
  v_metadata jsonb := '{}'::jsonb;
  v_actor_override uuid;
begin
  if tg_table_name = 'site_integrations' then
    v_integration := new.id;
    v_target_type := 'site_integration';
    v_target_id := new.id::text;

    if tg_op = 'INSERT' then
      v_action := 'site_integration.created';
      v_metadata := jsonb_build_object(
        'status', new.status,
        'tos_status', new.tos_status,
        'risk_tier', new.risk_tier,
        'health_status', new.health_status,
        'current_revision_id', new.current_revision_id,
        'owner_label', new.owner_label
      );
    else
      if old.status is not distinct from new.status
         and old.tos_status is not distinct from new.tos_status
         and old.risk_tier is not distinct from new.risk_tier
         and old.health_status is not distinct from new.health_status
         and old.current_revision_id is not distinct from new.current_revision_id then
        return new;
      end if;

      v_action := 'site_integration.updated';
      v_metadata := jsonb_build_object(
        'status', new.status,
        'tos_status', new.tos_status,
        'risk_tier', new.risk_tier,
        'health_status', new.health_status,
        'current_revision_id', new.current_revision_id,
        'previous_status', old.status,
        'previous_tos_status', old.tos_status,
        'previous_health_status', old.health_status
      );
    end if;
  elsif tg_table_name = 'site_integration_revisions' then
    v_integration := new.integration_id;
    v_target_type := 'site_integration_revision';
    v_target_id := new.id::text;

    if tg_op = 'INSERT' then
      v_action := 'site_integration_revision.created';
    else
      if old.status is not distinct from new.status then
        return new;
      end if;
      v_action := 'site_integration_revision.' || new.status;
    end if;

    v_metadata := jsonb_build_object(
      'integration_id', new.integration_id,
      'version', new.version,
      'status', new.status,
      'spec_hash', new.spec_hash,
      'review_note_present', new.review_note is not null
    );
    v_actor_override := new.reviewed_by_member_id;
  elsif tg_table_name = 'site_integration_tenant_enablements' then
    v_integration := new.integration_id;
    v_organization := new.organization_id;
    v_target_type := 'site_integration';
    v_target_id := new.integration_id::text;

    if tg_op = 'INSERT' then
      v_action := case when new.enabled then 'site_integration.tenant_enabled' else 'site_integration.tenant_disabled' end;
    else
      if old.enabled is not distinct from new.enabled
         and old.integration_revision_id is not distinct from new.integration_revision_id then
        return new;
      end if;
      v_action := case when new.enabled then 'site_integration.tenant_enabled' else 'site_integration.tenant_disabled' end;
    end if;

    v_metadata := jsonb_build_object(
      'organization_id', new.organization_id,
      'integration_id', new.integration_id,
      'integration_revision_id', new.integration_revision_id,
      'enabled', new.enabled
    );
    v_actor_override := case when new.enabled then new.enabled_by_member_id else new.disabled_by_member_id end;
  elsif tg_table_name = 'site_integration_kill_switches' then
    v_integration := new.integration_id;
    v_organization := new.organization_id;
    v_target_type := 'site_integration_kill_switch';
    v_target_id := new.id::text;

    if tg_op = 'INSERT' then
      v_action := 'site_integration.kill_switch_activated';
    else
      if old.active is not distinct from new.active then
        return new;
      end if;
      v_action := 'site_integration.kill_switch_deactivated';
    end if;

    v_metadata := jsonb_build_object(
      'scope', new.scope,
      'integration_id', new.integration_id,
      'organization_id', new.organization_id,
      'active', new.active,
      'reason', new.reason
    );
    v_actor_override := new.activated_by_member_id;
  elsif tg_table_name = 'site_integration_canary_runs' then
    if tg_op <> 'INSERT' then
      return new;
    end if;

    v_integration := new.integration_id;
    v_organization := new.organization_id;
    v_target_type := 'site_integration';
    v_target_id := new.integration_id::text;
    v_action := 'site_integration_canary.' || new.result;
    v_metadata := jsonb_build_object(
      'integration_id', new.integration_id,
      'integration_revision_id', new.integration_revision_id,
      'result', new.result,
      'drift_detected', new.drift_detected,
      'source', new.source,
      'error_code', new.details ->> 'error_code'
    );

    if new.source = 'worker' then
      v_actor_type := 'worker';
    elsif new.source = 'staff' then
      v_actor_type := 'staff';
    end if;
  else
    return new;
  end if;

  if v_actor_type = 'system' then
    v_actor_member := coalesce(v_actor_member, v_actor_override);
    if v_actor_member is not null then
      v_actor_type := 'staff';
    end if;
  end if;

  insert into public.site_integration_events (
    integration_id,
    organization_id,
    actor_type,
    actor_member_id,
    action,
    target_type,
    target_id,
    metadata
  )
  values (
    v_integration,
    v_organization,
    v_actor_type,
    v_actor_member,
    v_action,
    v_target_type,
    v_target_id,
    v_metadata
  );

  return new;
end;
$$;

create trigger site_integrations_audit
after insert or update on public.site_integrations
for each row execute function public.site_integration_audit_trigger();

create trigger site_integration_revisions_audit
after insert or update on public.site_integration_revisions
for each row execute function public.site_integration_audit_trigger();

create trigger site_integration_tenant_enablements_audit
after insert or update on public.site_integration_tenant_enablements
for each row execute function public.site_integration_audit_trigger();

create trigger site_integration_kill_switches_audit
after insert or update on public.site_integration_kill_switches
for each row execute function public.site_integration_audit_trigger();

create trigger site_integration_canary_runs_audit
after insert on public.site_integration_canary_runs
for each row execute function public.site_integration_audit_trigger();

revoke all on function public.site_integration_validate_spec(jsonb)
  from public, anon, authenticated;
revoke all on function public.site_integration_revisions_guard_mutation()
  from public, anon, authenticated;
revoke all on function public.site_integration_kill_switches_guard_mutation()
  from public, anon, authenticated;
revoke all on function public.site_integration_canary_runs_reject_mutation()
  from public, anon, authenticated;
revoke all on function public.site_integration_events_reject_mutation()
  from public, anon, authenticated;
revoke all on function public.site_integration_audit_trigger()
  from public, anon, authenticated;

alter table public.site_integrations enable row level security;
alter table public.site_integration_revisions enable row level security;
alter table public.site_integration_tenant_enablements enable row level security;
alter table public.site_integration_kill_switches enable row level security;
alter table public.site_integration_canary_runs enable row level security;
alter table public.site_integration_events enable row level security;

create policy site_integrations_staff_select
on public.site_integrations
for select
to authenticated
using (app.current_staff_member_id() is not null);

create policy site_integration_revisions_staff_select
on public.site_integration_revisions
for select
to authenticated
using (app.current_staff_member_id() is not null);

create policy site_integration_tenant_enablements_staff_select
on public.site_integration_tenant_enablements
for select
to authenticated
using (
  app.current_staff_member_id() is not null
  and organization_id = app.current_staff_organization_id()
);

create policy site_integration_kill_switches_staff_select
on public.site_integration_kill_switches
for select
to authenticated
using (
  app.current_staff_member_id() is not null
  and (
    organization_id is null
    or organization_id = app.current_staff_organization_id()
  )
);

create policy site_integration_canary_runs_admin_select
on public.site_integration_canary_runs
for select
to authenticated
using (
  app.current_staff_member_id() is not null
  and app.current_staff_role() in ('owner', 'admin')
  and (
    organization_id is null
    or organization_id = app.current_staff_organization_id()
  )
);

create policy site_integration_events_admin_select
on public.site_integration_events
for select
to authenticated
using (
  app.current_staff_member_id() is not null
  and app.current_staff_role() in ('owner', 'admin')
  and (
    organization_id is null
    or organization_id = app.current_staff_organization_id()
  )
);

revoke all on public.site_integrations from public, anon, authenticated;
revoke all on public.site_integration_revisions from public, anon, authenticated;
revoke all on public.site_integration_tenant_enablements from public, anon, authenticated;
revoke all on public.site_integration_kill_switches from public, anon, authenticated;
revoke all on public.site_integration_canary_runs from public, anon, authenticated;
revoke all on public.site_integration_events from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant select on public.site_integrations to authenticated;
    grant select on public.site_integration_revisions to authenticated;
    grant select on public.site_integration_tenant_enablements to authenticated;
    grant select on public.site_integration_kill_switches to authenticated;
    grant select on public.site_integration_canary_runs to authenticated;
    grant select on public.site_integration_events to authenticated;
  end if;

  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all privileges on public.site_integrations to service_role;
    grant all privileges on public.site_integration_revisions to service_role;
    grant all privileges on public.site_integration_tenant_enablements to service_role;
    grant all privileges on public.site_integration_kill_switches to service_role;
    grant all privileges on public.site_integration_canary_runs to service_role;
    grant all privileges on public.site_integration_events to service_role;
  end if;
end
$$;
