-- Step 3 (local-safe): versioned consent policies/records and AI run audit
-- metadata. Consent is purpose-specific and revocable; customer/assisted
-- capture and AI audit writes occur only through trusted RPCs/triggers.
-- Hosted apply requires separate owner approval.

create table public.consent_policies (
  id uuid primary key default gen_random_uuid(),
  purpose text not null
    check (
      purpose in (
        'document_storage',
        'ai_extraction',
        'ai_form_filling',
        'external_submission',
        'credential_handoff',
        'analytics',
        'marketing'
      )
    ),
  version text not null check (length(btrim(version)) between 1 and 120),
  locale text not null check (locale ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$'),
  title text not null check (length(btrim(title)) between 1 and 200),
  text_md text not null check (length(btrim(text_md)) between 1 and 50000),
  text_hash text not null check (text_hash ~ '^[0-9a-f]{64}$'),
  effective_from timestamptz not null,
  retired_at timestamptz,
  created_at timestamptz not null default now(),
  constraint consent_policies_purpose_version_locale_key
    unique (purpose, version, locale),
  constraint consent_policies_id_purpose_key
    unique (id, purpose),
  constraint consent_policies_retired_after_effective
    check (retired_at is null or retired_at >= effective_from)
);

comment on table public.consent_policies is
  'Immutable versioned consent policy text. Material changes require a new version; only retirement timestamp may change.';
comment on column public.consent_policies.text_md is
  'Exact policy text shown to the customer; stored with its SHA-256 hash.';

create index consent_policies_purpose_effective_idx
  on public.consent_policies (purpose, effective_from desc);

create table public.consents (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null
    references public.organizations (id) on delete restrict,
  customer_id uuid not null
    references public.customer_identities (id) on delete restrict,
  purpose text not null
    check (
      purpose in (
        'document_storage',
        'ai_extraction',
        'ai_form_filling',
        'external_submission',
        'credential_handoff',
        'analytics',
        'marketing'
      )
    ),
  policy_version_id uuid not null,
  status text not null default 'granted'
    check (status in ('granted', 'revoked', 'expired')),
  capture_method text not null
    check (capture_method in ('portal', 'assisted_signed', 'guardian')),
  customer_user_id uuid,
  captured_by_member_id uuid
    references public.organization_members (id) on delete restrict,
  evidence_document_id uuid,
  ip_hash text check (ip_hash is null or ip_hash ~ '^[0-9a-f]{64}$'),
  user_agent_hash text check (user_agent_hash is null or user_agent_hash ~ '^[0-9a-f]{64}$'),
  signature_hash text check (signature_hash is null or signature_hash ~ '^[0-9a-f]{64}$'),
  policy_text_hash text not null check (policy_text_hash ~ '^[0-9a-f]{64}$'),
  granted_at timestamptz not null default now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  constraint consents_policy_fk
    foreign key (policy_version_id, purpose)
    references public.consent_policies (id, purpose)
    on delete restrict,
  constraint consents_evidence_document_fk
    foreign key (customer_id, evidence_document_id)
    references public.customer_documents (customer_id, id)
    on delete restrict,
  constraint consents_expiry_after_grant
    check (expires_at is null or expires_at > granted_at),
  constraint consents_revoked_after_grant
    check (revoked_at is null or revoked_at >= granted_at),
  constraint consents_created_after_grant
    check (created_at >= granted_at),
  constraint consents_revoked_requires_time
    check (status <> 'revoked' or revoked_at is not null),
  constraint consents_non_revoked_has_no_revoked_at
    check (status = 'revoked' or revoked_at is null),
  constraint consents_portal_capture_shape
    check (
      capture_method <> 'portal'
      or (
        customer_user_id is not null
        and captured_by_member_id is null
        and evidence_document_id is null
        and signature_hash is null
      )
    ),
  constraint consents_assisted_capture_evidence
    check (
      capture_method = 'portal'
      or (
        captured_by_member_id is not null
        and evidence_document_id is not null
        and signature_hash is not null
      )
    )
);

comment on table public.consents is
  'Versioned, purpose-specific, revocable customer consent records. Direct writes are denied; writes occur only through trusted customer/service RPCs.';
comment on column public.consents.customer_user_id is
  'Authenticated customer principal (Auth user UUID) for portal consent. Not a raw credential.';
comment on column public.consents.evidence_document_id is
  'Signed evidence document for assisted/guardian capture, constrained to the same customer.';

create index consents_tenant_customer_purpose_status_idx
  on public.consents (tenant_id, customer_id, purpose, status);
create index consents_policy_version_idx
  on public.consents (policy_version_id);
create unique index consents_one_granted_per_purpose_idx
  on public.consents (tenant_id, customer_id, purpose)
  where status = 'granted';

alter table public.customer_identities
  add column if not exists consent_epoch integer not null default 0
  check (consent_epoch >= 0);

comment on column public.customer_identities.consent_epoch is
  'Monotonic counter incremented on consent grant/revoke/expiry for revocation-race checks.';

-- Policy rows are immutable except for the one-way retirement timestamp.
create or replace function public.consent_policies_reject_mutation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'consent_policy_immutable';
  end if;

  if new.id is distinct from old.id
     or new.purpose is distinct from old.purpose
     or new.version is distinct from old.version
     or new.locale is distinct from old.locale
     or new.title is distinct from old.title
     or new.text_md is distinct from old.text_md
     or new.text_hash is distinct from old.text_hash
     or new.effective_from is distinct from old.effective_from
     or new.created_at is distinct from old.created_at then
    raise exception 'consent_policy_immutable';
  end if;

  if old.retired_at is not null and new.retired_at is distinct from old.retired_at then
    raise exception 'consent_policy_immutable';
  end if;

  return new;
end;
$$;

create trigger consent_policies_guard
before update or delete on public.consent_policies
for each row execute function public.consent_policies_reject_mutation();

-- Consent lifecycle guard: immutable terms; only status/revoked_at may change,
-- and revoked/expired rows cannot be resurrected to granted.
create or replace function public.consents_guard_mutation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'consent_immutable';
  end if;

  if new.id is distinct from old.id
     or new.tenant_id is distinct from old.tenant_id
     or new.customer_id is distinct from old.customer_id
     or new.purpose is distinct from old.purpose
     or new.policy_version_id is distinct from old.policy_version_id
     or new.capture_method is distinct from old.capture_method
     or new.customer_user_id is distinct from old.customer_user_id
     or new.captured_by_member_id is distinct from old.captured_by_member_id
     or new.evidence_document_id is distinct from old.evidence_document_id
     or new.ip_hash is distinct from old.ip_hash
     or new.user_agent_hash is distinct from old.user_agent_hash
     or new.signature_hash is distinct from old.signature_hash
     or new.policy_text_hash is distinct from old.policy_text_hash
     or new.granted_at is distinct from old.granted_at
     or new.expires_at is distinct from old.expires_at
     or new.created_at is distinct from old.created_at then
    raise exception 'consent_immutable';
  end if;

  if old.status = 'revoked' and new.status <> 'revoked' then
    raise exception 'consent_immutable';
  end if;

  if old.status = 'expired' and new.status = 'granted' then
    raise exception 'consent_immutable';
  end if;

  if old.status = 'revoked' and new.status = 'revoked' then
    if new.revoked_at is distinct from old.revoked_at then
      raise exception 'consent_immutable';
    end if;
  end if;

  if new.status = 'revoked' and new.revoked_at is null then
    raise exception 'consent_revoked_at_required';
  end if;

  if new.status <> 'revoked' and new.revoked_at is not null then
    raise exception 'consent_immutable';
  end if;

  return new;
end;
$$;

create trigger consents_guard
before update or delete on public.consents
for each row execute function public.consents_guard_mutation();

-- Append consent grant/revoke/expiry audit events and advance the customer's
-- consent_epoch. Metadata contains references and timestamps only.
create or replace function public.consents_audit_trigger()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_action text;
  v_actor_type text := 'system';
  v_actor_member uuid := null;
begin
  if tg_op = 'INSERT' then
    v_action := 'consent.' || new.status;
  elsif tg_op = 'UPDATE' then
    if old.status is not distinct from new.status then
      return new;
    end if;
    v_action := 'consent.' || new.status;
  else
    return new;
  end if;

  if new.capture_method = 'portal' then
    if app.current_customer_id() = new.customer_id then
      v_actor_type := 'customer';
    end if;
  elsif new.captured_by_member_id is not null then
    v_actor_type := 'staff';
    v_actor_member := new.captured_by_member_id;
  end if;

  insert into public.organization_audit_events (
    organization_id,
    actor_member_id,
    actor_type,
    action,
    target_type,
    target_id,
    metadata
  )
  values (
    new.tenant_id,
    v_actor_member,
    v_actor_type,
    v_action,
    'consent',
    new.id::text,
    jsonb_build_object(
      'consent_id', new.id,
      'customer_id', new.customer_id,
      'purpose', new.purpose,
      'policy_version_id', new.policy_version_id,
      'capture_method', new.capture_method,
      'status', new.status,
      'granted_at', new.granted_at,
      'expires_at', new.expires_at,
      'revoked_at', new.revoked_at
    )
  );

  if tg_op = 'INSERT' then
    if new.status = 'granted' then
      update public.customer_identities
      set consent_epoch = consent_epoch + 1
      where id = new.customer_id;
    end if;
  elsif tg_op = 'UPDATE' then
    if old.status = 'granted' and new.status in ('revoked', 'expired') then
      update public.customer_identities
      set consent_epoch = consent_epoch + 1
      where id = new.customer_id;
    end if;
  end if;

  return new;
end;
$$;

create trigger consents_audit
after insert or update on public.consents
for each row execute function public.consents_audit_trigger();

-- AI run audit metadata: references, hashes, and budgets only. No raw document
-- text, prompts, PII, credentials, or provider secrets may be stored here.
create table public.ai_runs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null
    references public.organizations (id) on delete restrict,
  customer_id uuid not null
    references public.customer_identities (id) on delete restrict,
  application_id uuid not null,
  job_id uuid not null,
  purpose text not null
    check (purpose in ('extract', 'map', 'suggest_requirements')),
  provider text not null check (length(btrim(provider)) between 1 and 64),
  model text not null check (length(btrim(model)) between 1 and 200),
  prompt_version text not null check (length(btrim(prompt_version)) between 1 and 120),
  input_refs_json jsonb not null,
  output_sha256 text,
  status text not null
    check (status in ('succeeded', 'failed', 'rejected')),
  consent_id uuid not null
    references public.consents (id) on delete restrict,
  token_count integer check (token_count is null or token_count >= 0),
  cost_cents integer check (cost_cents is null or cost_cents >= 0),
  duration_ms integer check (duration_ms is null or duration_ms >= 0),
  worker_id text not null check (length(btrim(worker_id)) between 1 and 120),
  error_code text
    check (error_code is null or error_code ~ '^[a-z][a-z0-9_]{0,63}$'),
  created_at timestamptz not null default now(),
  constraint ai_runs_application_fk
    foreign key (customer_id, application_id)
    references public.applications (customer_id, id)
    on delete restrict,
  constraint ai_runs_output_sha256_format
    check (output_sha256 is null or output_sha256 ~ '^[0-9a-f]{64}$'),
  constraint ai_runs_succeeded_requires_output
    check (status <> 'succeeded' or output_sha256 is not null),
  constraint ai_runs_input_refs_valid
    check (
      jsonb_typeof(input_refs_json) = 'object'
      and input_refs_json ->> 'input_sha256' ~ '^[0-9a-f]{64}$'
      and (
        input_refs_json
          - 'input_sha256'
          - 'document_version_ids'
          - 'requirement_set_id'
          - 'form_template_version_id'
          - 'profile_version_id'
      ) = '{}'::jsonb
      and (
        not (input_refs_json ? 'document_version_ids')
        or jsonb_typeof(input_refs_json -> 'document_version_ids') = 'array'
      )
      and (
        not (input_refs_json ? 'requirement_set_id')
        or input_refs_json ->> 'requirement_set_id'
          ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      )
      and (
        not (input_refs_json ? 'form_template_version_id')
        or input_refs_json ->> 'form_template_version_id'
          ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      )
      and (
        not (input_refs_json ? 'profile_version_id')
        or input_refs_json ->> 'profile_version_id'
          ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      )
    )
);

comment on table public.ai_runs is
  'Append-only AI run audit metadata. Stores provider/model/prompt version, outcome, hashes, and references only; never raw document text or PII.';

create index ai_runs_tenant_created_idx
  on public.ai_runs (tenant_id, created_at desc);
create index ai_runs_customer_application_idx
  on public.ai_runs (customer_id, application_id, created_at desc);
create index ai_runs_job_idx
  on public.ai_runs (job_id);
create index ai_runs_consent_idx
  on public.ai_runs (consent_id);

-- Defense-in-depth: every AI run insert (even service-role) must be backed by
-- an active purpose-matched consent and active tenant/customer.
create or replace function public.ai_runs_validate_before_insert()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_consent_purpose text;
begin
  v_consent_purpose := case new.purpose
    when 'extract' then 'ai_extraction'
    else 'ai_form_filling'
  end;

  if not exists (
    select 1 from public.organizations o
    where o.id = new.tenant_id and o.status = 'active'
  ) then
    raise exception 'ai_run_tenant_inactive';
  end if;

  if not exists (
    select 1 from public.customer_identities ci
    where ci.id = new.customer_id and ci.status = 'active'
  ) or public.customer_deletion_is_pending(new.customer_id) then
    raise exception 'ai_run_customer_inactive';
  end if;

  if not exists (
    select 1
    from public.consents c
    join public.consent_policies p on p.id = c.policy_version_id
    where c.id = new.consent_id
      and c.tenant_id = new.tenant_id
      and c.customer_id = new.customer_id
      and c.purpose = v_consent_purpose
      and c.status = 'granted'
      and c.revoked_at is null
      and c.granted_at <= now()
      and (c.expires_at is null or c.expires_at > now())
      and p.purpose = v_consent_purpose
      and p.effective_from <= now()
      and (p.retired_at is null or p.retired_at > now())
      and c.policy_text_hash = p.text_hash
  ) then
    raise exception 'consent_required';
  end if;

  return new;
end;
$$;

create trigger ai_runs_validate_before_insert
before insert on public.ai_runs
for each row execute function public.ai_runs_validate_before_insert();

create or replace function public.ai_runs_reject_mutation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  raise exception 'ai_run_immutable';
end;
$$;

create trigger ai_runs_immutable
before update or delete on public.ai_runs
for each row execute function public.ai_runs_reject_mutation();

-- Emit organization audit event for every recorded AI run, with redacted
-- metadata only.
create or replace function public.ai_runs_audit_trigger()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  insert into public.organization_audit_events (
    organization_id,
    actor_member_id,
    actor_type,
    action,
    target_type,
    target_id,
    metadata
  )
  values (
    new.tenant_id,
    null,
    'system',
    'ai.run_recorded',
    'ai_run',
    new.id::text,
    jsonb_build_object(
      'ai_run_id', new.id,
      'consent_id', new.consent_id,
      'customer_id', new.customer_id,
      'application_id', new.application_id,
      'job_id', new.job_id,
      'purpose', new.purpose,
      'provider', new.provider,
      'model', new.model,
      'prompt_version', new.prompt_version,
      'status', new.status,
      'input_sha256', new.input_refs_json ->> 'input_sha256',
      'output_sha256', new.output_sha256,
      'document_version_ids', new.input_refs_json -> 'document_version_ids',
      'token_count', new.token_count,
      'cost_cents', new.cost_cents,
      'duration_ms', new.duration_ms
    )
  );

  return new;
end;
$$;

create trigger ai_runs_audit
after insert on public.ai_runs
for each row execute function public.ai_runs_audit_trigger();

revoke all on function public.consent_policies_reject_mutation()
  from public, anon, authenticated;
revoke all on function public.consents_guard_mutation()
  from public, anon, authenticated;
revoke all on function public.consents_audit_trigger()
  from public, anon, authenticated;
revoke all on function public.ai_runs_validate_before_insert()
  from public, anon, authenticated;
revoke all on function public.ai_runs_reject_mutation()
  from public, anon, authenticated;
revoke all on function public.ai_runs_audit_trigger()
  from public, anon, authenticated;

alter table public.consent_policies enable row level security;
alter table public.consents enable row level security;
alter table public.ai_runs enable row level security;

-- Versioned policy text is readable by authenticated users; writes remain
-- trusted-only (no insert/update/delete policies).
create policy consent_policies_authenticated_select
on public.consent_policies
for select
to authenticated
using (true);

-- Customers read only their own consent history. Staff read tenant consents
-- only when assigned/owner-admin and holding an active documents.read grant.
create policy consents_customer_select
on public.consents
for select
to authenticated
using (
  app.current_role() = 'customer'
  and customer_id = app.current_customer_id()
  and not public.customer_deletion_is_pending(customer_id)
);

create policy consents_staff_select
on public.consents
for select
to authenticated
using (
  app.current_staff_member_id() is not null
  and tenant_id = app.current_staff_organization_id()
  and not public.customer_deletion_is_pending(customer_id)
  and (
    app.current_staff_role() in ('owner', 'admin')
    or exists (
      select 1
      from public.customer_assignments ca
      where ca.organization_id = app.current_staff_organization_id()
        and ca.customer_id = consents.customer_id
        and ca.member_id = app.current_staff_member_id()
    )
  )
  and public.staff_has_customer_grant(consents.customer_id, 'documents.read')
);

-- AI run metadata is internal audit data readable by Owner/Admin only and is
-- never customer-readable. No write policies: only trusted RPC/service writes.
create policy ai_runs_admin_select
on public.ai_runs
for select
to authenticated
using (
  app.current_staff_member_id() is not null
  and tenant_id = app.current_staff_organization_id()
  and app.current_staff_role() in ('owner', 'admin')
);

revoke all on public.consent_policies from public, anon, authenticated;
revoke all on public.consents from public, anon, authenticated;
revoke all on public.ai_runs from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant select on public.consent_policies to authenticated;
    grant select on public.consents to authenticated;
    grant select on public.ai_runs to authenticated;
  end if;

  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all privileges on public.consent_policies to service_role;
    grant all privileges on public.consents to service_role;
    grant all privileges on public.ai_runs to service_role;
  end if;
end
$$;
