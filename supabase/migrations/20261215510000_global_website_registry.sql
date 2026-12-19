-- Global Website Registry (local-only migration, not covered by hosted approval
-- of 20261215490000/20261215500000).
--
-- Maintainable, country-independent, category-based allowlist of legitimate
-- form-filling websites. Default deny: automation is allowed only when the
-- exact hostname is explicitly approved (no wildcard subdomains), the entry is
-- approved, ownership/HTTPS verified, and ToS review is approved.

create table public.website_registry_categories (
  key text primary key check (key ~ '^[a-z][a-z0-9_]{1,63}$'),
  name text not null check (length(btrim(name)) between 1 and 120),
  description text check (description is null or length(description) <= 500),
  sort_order integer not null default 100,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

insert into public.website_registry_categories (key, name, description, sort_order)
values
  ('government', 'Government Websites', 'Verified government portals and public services worldwide.', 10),
  ('government_jobs', 'Government Job Portals', 'Public-sector recruitment and government job application portals.', 20),
  ('private_jobs', 'Private Job Portals', 'Verified private recruitment and employment application portals.', 30),
  ('universities', 'Public and Private Universities', 'University admission, registration, examination and student services.', 40),
  ('schools_colleges', 'Schools and Colleges', 'School and college admission and registration portals.', 50),
  ('education_boards', 'Education Boards', 'Education board registration, examination and result portals.', 60),
  ('scholarships', 'Scholarship and Fellowship Websites', 'Scholarship, fellowship and funding application portals.', 70),
  ('immigration_visa', 'Immigration and Visa Application Portals', 'Legitimate immigration and visa application forms with strict confirmation.', 80),
  ('healthcare_insurance', 'Healthcare and Insurance Registration', 'Healthcare and insurance registration/application forms.', 90),
  ('business_professional', 'Business and Professional Registration', 'Business, licensing and professional registration forms.', 100),
  ('other', 'Other Verified Websites', 'Other verified websites providing legitimate form-filling workflows.', 110)
on conflict (key) do nothing;

create table public.website_registry_countries (
  code text primary key check (code ~ '^[A-Z]{2}$'),
  name text not null check (length(btrim(name)) between 1 and 120),
  region text check (region is null or length(region) <= 120),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

insert into public.website_registry_countries (code, name, region)
values
  ('BD', 'Bangladesh', 'South Asia'),
  ('IN', 'India', 'South Asia'),
  ('PK', 'Pakistan', 'South Asia'),
  ('LK', 'Sri Lanka', 'South Asia'),
  ('NP', 'Nepal', 'South Asia'),
  ('SG', 'Singapore', 'Southeast Asia'),
  ('MY', 'Malaysia', 'Southeast Asia'),
  ('AE', 'United Arab Emirates', 'Middle East'),
  ('GB', 'United Kingdom', 'Europe'),
  ('DE', 'Germany', 'Europe'),
  ('FR', 'France', 'Europe'),
  ('US', 'United States', 'North America'),
  ('CA', 'Canada', 'North America'),
  ('AU', 'Australia', 'Oceania'),
  ('JP', 'Japan', 'East Asia')
on conflict (code) do nothing;

create table public.website_registry_entries (
  id uuid primary key default gen_random_uuid(),
  canonical_domain text not null unique
    check (
      length(canonical_domain) <= 253
      and canonical_domain ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$'
    ),
  category_key text not null
    references public.website_registry_categories (key) on delete restrict,
  country_code text not null check (country_code ~ '^[A-Z]{2}$'),
  region text check (region is null or length(region) <= 120),
  display_name text not null check (length(btrim(display_name)) between 1 and 200),
  official_url text not null check (official_url ~ '^https://' and length(official_url) <= 2000),
  description text check (description is null or length(description) <= 2000),
  status text not null default 'draft'
    check (status in ('draft', 'in_review', 'approved', 'suspended', 'removed')),
  ownership_verified boolean not null default false,
  ownership_verified_at timestamptz,
  ownership_verification_method text
    check (ownership_verification_method is null or length(ownership_verification_method) <= 200),
  ownership_evidence_url text
    check (ownership_evidence_url is null or ownership_evidence_url ~ '^https?://'),
  https_verified boolean not null default false,
  https_verified_at timestamptz,
  tos_status text not null default 'unreviewed'
    check (tos_status in ('unreviewed', 'approved', 'prohibited')),
  tos_url text check (tos_url is null or tos_url ~ '^https?://'),
  tos_reviewed_at timestamptz,
  tos_reviewed_by_member_id uuid
    references public.organization_members (id) on delete set null,
  risk_tier text not null default 'standard'
    check (risk_tier in ('standard', 'high')),
  requires_explicit_confirmation boolean not null default true,
  notes text check (notes is null or length(notes) <= 2000),
  created_by_member_id uuid
    references public.organization_members (id) on delete set null,
  reviewed_by_member_id uuid
    references public.organization_members (id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint website_registry_entries_explicit_confirmation check (requires_explicit_confirmation)
);

comment on table public.website_registry_entries is
  'Global Website Registry entries. Only approved entries with verified ownership, HTTPS, ToS approval and explicitly approved hostnames may be automated.';

create table public.website_registry_hostnames (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null
    references public.website_registry_entries (id) on delete cascade,
  hostname text not null
    check (
      length(hostname) <= 253
      and hostname ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$'
    ),
  is_primary boolean not null default false,
  https_verified boolean not null default false,
  https_verified_at timestamptz,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'suspended', 'removed')),
  approved_by_member_id uuid
    references public.organization_members (id) on delete set null,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint website_registry_hostnames_entry_hostname_key unique (entry_id, hostname),
  constraint website_registry_hostnames_hostname_key unique (hostname)
);

comment on table public.website_registry_hostnames is
  'Explicitly listed and individually approved hostnames. Subdomains are never trusted automatically.';

create table public.website_registry_requests (
  id uuid primary key default gen_random_uuid(),
  requested_by_member_id uuid
    references public.organization_members (id) on delete set null,
  requested_by_auth_user_id uuid,
  requested_by_customer_id uuid
    references public.customer_identities (id) on delete set null,
  requested_domain text not null
    check (
      length(requested_domain) <= 253
      and requested_domain ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$'
    ),
  requested_url text check (requested_url is null or requested_url ~ '^https://'),
  category_key text
    references public.website_registry_categories (key) on delete set null,
  country_code text check (country_code is null or country_code ~ '^[A-Z]{2}$'),
  reason text not null check (length(btrim(reason)) between 1 and 1000),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'duplicate')),
  reviewed_by_member_id uuid
    references public.organization_members (id) on delete set null,
  review_note text check (review_note is null or length(review_note) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index website_registry_requests_status_idx
  on public.website_registry_requests (status, created_at desc);

create table public.website_registry_audit_events (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid,
  hostname text,
  action text not null check (action ~ '^[a-z][a-z0-9_]{1,63}$'),
  actor_type text not null default 'system'
    check (actor_type in ('staff', 'customer', 'system')),
  actor_member_id uuid
    references public.organization_members (id) on delete set null,
  metadata jsonb not null default '{}'::jsonb
    check (jsonb_typeof(metadata) = 'object' and pg_column_size(metadata) <= 8192),
  created_at timestamptz not null default now()
);

comment on table public.website_registry_audit_events is
  'Append-only audit of domain approval, changes, review decisions and automation usage attempts.';

create index website_registry_audit_entry_idx
  on public.website_registry_audit_events (entry_id, created_at desc);
create index website_registry_audit_hostname_idx
  on public.website_registry_audit_events (hostname, created_at desc);

create or replace function public.website_registry_audit_reject_mutation()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
begin
  raise exception 'website_registry_audit_immutable';
end;
$$;

create trigger website_registry_audit_immutable
before update or delete on public.website_registry_audit_events
for each row execute function public.website_registry_audit_reject_mutation();

create trigger website_registry_entries_set_updated_at
before update on public.website_registry_entries
for each row execute function public.set_updated_at();

create trigger website_registry_hostnames_set_updated_at
before update on public.website_registry_hostnames
for each row execute function public.set_updated_at();

create trigger website_registry_requests_set_updated_at
before update on public.website_registry_requests
for each row execute function public.set_updated_at();

create or replace function public.website_registry_hostname_guard()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_domain text;
begin
  select canonical_domain into v_domain
  from public.website_registry_entries
  where id = new.entry_id;

  if v_domain is null then
    raise exception 'website_registry_entry_missing';
  end if;

  if new.hostname <> v_domain and new.hostname not like '%.' || v_domain then
    raise exception 'website_registry_hostname_outside_domain';
  end if;

  if new.status = 'approved' and not new.https_verified then
    raise exception 'website_registry_https_required';
  end if;

  return new;
end;
$$;

create trigger website_registry_hostname_guard_trigger
before insert or update on public.website_registry_hostnames
for each row execute function public.website_registry_hostname_guard();

create or replace function public.website_registry_entry_audit()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_action text;
  v_metadata jsonb;
begin
  if tg_op = 'INSERT' then
    v_action := 'entry_created';
    v_metadata := jsonb_build_object(
      'canonical_domain', new.canonical_domain,
      'category_key', new.category_key,
      'country_code', new.country_code,
      'status', new.status
    );
  else
    v_action := case
      when new.status is distinct from old.status then 'entry_status_changed'
      when new.tos_status is distinct from old.tos_status then 'entry_tos_changed'
      when new.ownership_verified is distinct from old.ownership_verified
        or new.https_verified is distinct from old.https_verified then 'entry_verification_changed'
      else 'entry_updated'
    end;
    v_metadata := jsonb_build_object(
      'canonical_domain', new.canonical_domain,
      'old_status', old.status,
      'status', new.status,
      'old_tos_status', old.tos_status,
      'tos_status', new.tos_status
    );
  end if;

  insert into public.website_registry_audit_events (
    entry_id, hostname, action, actor_type, actor_member_id, metadata
  )
  values (
    new.id,
    new.canonical_domain,
    v_action,
    case when app.current_staff_member_id() is not null then 'staff' else 'system' end,
    app.current_staff_member_id(),
    v_metadata
  );
  return new;
end;
$$;

create trigger website_registry_entries_audit
after insert or update on public.website_registry_entries
for each row execute function public.website_registry_entry_audit();

create or replace function public.website_registry_hostname_audit()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_action text;
  v_old_status text := null;
begin
  if tg_op = 'INSERT' then
    v_action := 'hostname_added';
  else
    v_old_status := old.status;
    v_action := case
      when new.status is distinct from old.status then 'hostname_status_changed'
      else 'hostname_updated'
    end;
  end if;

  insert into public.website_registry_audit_events (
    entry_id, hostname, action, actor_type, actor_member_id, metadata
  )
  values (
    new.entry_id,
    new.hostname,
    v_action,
    case when app.current_staff_member_id() is not null then 'staff' else 'system' end,
    app.current_staff_member_id(),
    jsonb_build_object(
      'old_status', v_old_status,
      'status', new.status,
      'https_verified', new.https_verified
    )
  );
  return new;
end;
$$;

create trigger website_registry_hostnames_audit
after insert or update on public.website_registry_hostnames
for each row execute function public.website_registry_hostname_audit();

create or replace function public.website_registry_is_host_allowed(p_hostname text)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select exists (
    select 1
    from public.website_registry_hostnames h
    join public.website_registry_entries e on e.id = h.entry_id
    where h.hostname = lower(rtrim(btrim(coalesce(p_hostname, '')), '.'))
      and h.status = 'approved'
      and h.https_verified = true
      and e.status = 'approved'
      and e.ownership_verified = true
      and e.https_verified = true
      and e.tos_status = 'approved'
  );
$$;

create or replace function public.website_registry_record_usage(
  p_hostname text,
  p_purpose text,
  p_tenant_id uuid default null,
  p_job_id uuid default null
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_host text := lower(rtrim(btrim(coalesce(p_hostname, '')), '.'));
  v_purpose text := lower(nullif(btrim(coalesce(p_purpose, '')), ''));
  v_allowed boolean;
  v_entry uuid;
begin
  if v_host is null or v_host = '' or v_purpose is null or v_purpose !~ '^[a-z][a-z0-9_]{1,63}$' then
    raise exception 'website_registry_usage_invalid';
  end if;

  v_allowed := public.website_registry_is_host_allowed(v_host);

  select h.entry_id into v_entry
  from public.website_registry_hostnames h
  where h.hostname = v_host
  limit 1;

  insert into public.website_registry_audit_events (
    entry_id, hostname, action, actor_type, metadata
  )
  values (
    v_entry,
    v_host,
    case when v_allowed then 'usage_allowed' else 'usage_denied' end,
    'system',
    jsonb_build_object('purpose', v_purpose, 'tenant_id', p_tenant_id, 'job_id', p_job_id)
  );

  return v_allowed;
end;
$$;

create or replace function public.website_registry_require_admin()
returns uuid
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_member uuid := app.current_staff_member_id();
  v_role text := app.current_staff_role();
begin
  if v_member is null or v_role not in ('owner', 'admin') then
    raise exception 'website_registry_admin_required';
  end if;
  return v_member;
end;
$$;

create or replace function public.website_registry_entry_json(p_entry_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select to_jsonb(e) || jsonb_build_object(
    'hostnames',
    coalesce(
      (select jsonb_agg(to_jsonb(h) order by h.is_primary desc, h.hostname)
       from public.website_registry_hostnames h
       where h.entry_id = e.id),
      '[]'::jsonb
    )
  )
  from public.website_registry_entries e
  where e.id = p_entry_id;
$$;

create or replace function public.staff_website_registry_upsert_entry(
  p_entry_id uuid,
  p_canonical_domain text,
  p_category_key text,
  p_country_code text,
  p_region text,
  p_display_name text,
  p_official_url text,
  p_description text,
  p_ownership_verified boolean,
  p_ownership_verification_method text,
  p_ownership_evidence_url text,
  p_https_verified boolean,
  p_tos_status text,
  p_tos_url text,
  p_risk_tier text,
  p_notes text,
  p_hostnames text[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_member uuid := public.website_registry_require_admin();
  v_domain text := lower(rtrim(btrim(coalesce(p_canonical_domain, '')), '.'));
  v_category text := lower(nullif(btrim(coalesce(p_category_key, '')), ''));
  v_country text := upper(nullif(btrim(coalesce(p_country_code, '')), ''));
  v_display text := nullif(btrim(coalesce(p_display_name, '')), '');
  v_url text := nullif(btrim(coalesce(p_official_url, '')), '');
  v_host text;
  v_entry public.website_registry_entries;
  v_existing public.website_registry_entries;
  v_status text;
  v_hostname text;
begin
  if v_domain is null or v_domain !~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$' then
    raise exception 'website_registry_domain_invalid';
  end if;
  if v_category is null or not exists (
    select 1 from public.website_registry_categories where key = v_category and active
  ) then
    raise exception 'website_registry_category_invalid';
  end if;
  if v_country is null or v_country !~ '^[A-Z]{2}$' then
    raise exception 'website_registry_country_invalid';
  end if;
  if v_display is null or length(v_display) > 200 then
    raise exception 'website_registry_display_name_invalid';
  end if;
  if v_url is null or v_url !~ '^https://' or length(v_url) > 2000 then
    raise exception 'website_registry_url_invalid';
  end if;
  v_host := lower(split_part(split_part(v_url, '://', 2), '/', 1));
  if v_host <> v_domain and v_host not like '%.' || v_domain then
    raise exception 'website_registry_url_outside_domain';
  end if;
  if p_tos_status not in ('unreviewed', 'approved', 'prohibited') then
    raise exception 'website_registry_tos_invalid';
  end if;
  if p_risk_tier not in ('standard', 'high') then
    raise exception 'website_registry_risk_invalid';
  end if;

  if p_entry_id is not null then
    select * into v_existing from public.website_registry_entries where id = p_entry_id for update;
    if v_existing.id is null then
      raise exception 'website_registry_entry_not_found';
    end if;
  end if;

  v_status := case
    when coalesce(p_ownership_verified, false)
      or coalesce(p_https_verified, false)
      or p_tos_status <> 'unreviewed' then 'in_review'
    else 'draft'
  end;

  if v_existing.id is not null then
    if v_existing.status = 'approved' and (
      not coalesce(p_ownership_verified, false)
      or not coalesce(p_https_verified, false)
      or p_tos_status <> 'approved'
    ) then
      v_status := 'in_review';
    elsif v_existing.status in ('approved', 'suspended', 'removed') then
      v_status := v_existing.status;
    end if;

    update public.website_registry_entries
    set canonical_domain = v_domain,
        category_key = v_category,
        country_code = v_country,
        region = nullif(btrim(coalesce(p_region, '')), ''),
        display_name = v_display,
        official_url = v_url,
        description = nullif(btrim(coalesce(p_description, '')), ''),
        status = v_status,
        ownership_verified = coalesce(p_ownership_verified, false),
        ownership_verified_at = case when coalesce(p_ownership_verified, false) then coalesce(ownership_verified_at, now()) else null end,
        ownership_verification_method = nullif(btrim(coalesce(p_ownership_verification_method, '')), ''),
        ownership_evidence_url = nullif(btrim(coalesce(p_ownership_evidence_url, '')), ''),
        https_verified = coalesce(p_https_verified, false),
        https_verified_at = case when coalesce(p_https_verified, false) then coalesce(https_verified_at, now()) else null end,
        tos_status = p_tos_status,
        tos_url = nullif(btrim(coalesce(p_tos_url, '')), ''),
        tos_reviewed_at = case when p_tos_status <> 'unreviewed' then now() else null end,
        tos_reviewed_by_member_id = case when p_tos_status <> 'unreviewed' then v_member else null end,
        risk_tier = p_risk_tier,
        notes = nullif(btrim(coalesce(p_notes, '')), '')
    where id = v_existing.id
    returning * into v_entry;
  else
    insert into public.website_registry_entries (
      canonical_domain, category_key, country_code, region, display_name, official_url,
      description, status, ownership_verified, ownership_verified_at,
      ownership_verification_method, ownership_evidence_url, https_verified, https_verified_at,
      tos_status, tos_url, tos_reviewed_at, tos_reviewed_by_member_id, risk_tier, notes,
      created_by_member_id
    )
    values (
      v_domain, v_category, v_country, nullif(btrim(coalesce(p_region, '')), ''), v_display, v_url,
      nullif(btrim(coalesce(p_description, '')), ''), v_status,
      coalesce(p_ownership_verified, false),
      case when coalesce(p_ownership_verified, false) then now() else null end,
      nullif(btrim(coalesce(p_ownership_verification_method, '')), ''),
      nullif(btrim(coalesce(p_ownership_evidence_url, '')), ''),
      coalesce(p_https_verified, false),
      case when coalesce(p_https_verified, false) then now() else null end,
      p_tos_status, nullif(btrim(coalesce(p_tos_url, '')), ''),
      case when p_tos_status <> 'unreviewed' then now() else null end,
      case when p_tos_status <> 'unreviewed' then v_member else null end,
      p_risk_tier, nullif(btrim(coalesce(p_notes, '')), ''), v_member
    )
    returning * into v_entry;
  end if;

  if p_hostnames is not null then
    foreach v_hostname in array p_hostnames loop
      v_hostname := lower(rtrim(btrim(v_hostname), '.'));
      if v_hostname is null or v_hostname = '' then continue; end if;
      if v_hostname <> v_domain and v_hostname not like '%.' || v_domain then
        raise exception 'website_registry_hostname_outside_domain';
      end if;
      insert into public.website_registry_hostnames (
        entry_id, hostname, is_primary, https_verified, https_verified_at, status
      )
      values (
        v_entry.id, v_hostname, v_hostname = v_domain, coalesce(p_https_verified, false),
        case when coalesce(p_https_verified, false) then now() else null end, 'pending'
      )
      on conflict (entry_id, hostname) do nothing;
    end loop;
  end if;

  return public.website_registry_entry_json(v_entry.id);
end;
$$;

create or replace function public.staff_website_registry_set_entry_status(
  p_entry_id uuid,
  p_status text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_member uuid := public.website_registry_require_admin();
  v_entry public.website_registry_entries;
begin
  if p_status not in ('draft', 'in_review', 'approved', 'suspended', 'removed') then
    raise exception 'website_registry_status_invalid';
  end if;
  select * into v_entry from public.website_registry_entries where id = p_entry_id for update;
  if v_entry.id is null then
    raise exception 'website_registry_entry_not_found';
  end if;
  if p_status = 'approved' then
    if not v_entry.ownership_verified or not v_entry.https_verified or v_entry.tos_status <> 'approved' then
      raise exception 'website_registry_verification_incomplete';
    end if;
    if not exists (
      select 1 from public.website_registry_hostnames h
      where h.entry_id = p_entry_id and h.status = 'approved' and h.https_verified = true
    ) then
      raise exception 'website_registry_approved_hostname_required';
    end if;
  end if;

  update public.website_registry_entries
  set status = p_status,
      reviewed_by_member_id = case when p_status in ('approved','suspended','removed') then v_member else reviewed_by_member_id end,
      reviewed_at = case when p_status in ('approved','suspended','removed') then now() else reviewed_at end
  where id = p_entry_id;

  return public.website_registry_entry_json(p_entry_id);
end;
$$;

create or replace function public.staff_website_registry_upsert_hostname(
  p_entry_id uuid,
  p_hostname text,
  p_https_verified boolean default false,
  p_is_primary boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_hostname text := lower(rtrim(btrim(coalesce(p_hostname, '')), '.'));
  v_existing public.website_registry_hostnames;
  v_row public.website_registry_hostnames;
begin
  perform public.website_registry_require_admin();
  if not exists (select 1 from public.website_registry_entries where id = p_entry_id) then
    raise exception 'website_registry_entry_not_found';
  end if;
  if v_hostname is null or v_hostname !~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$' then
    raise exception 'website_registry_hostname_invalid';
  end if;

  select * into v_existing
  from public.website_registry_hostnames
  where entry_id = p_entry_id and hostname = v_hostname
  for update;

  if v_existing.id is not null then
    update public.website_registry_hostnames
    set https_verified = coalesce(p_https_verified, false),
        https_verified_at = case when coalesce(p_https_verified, false) then coalesce(https_verified_at, now()) else null end,
        is_primary = coalesce(p_is_primary, is_primary),
        status = case when v_existing.status = 'approved' and not coalesce(p_https_verified, false) then 'pending' else v_existing.status end
    where id = v_existing.id
    returning * into v_row;
  else
    insert into public.website_registry_hostnames (
      entry_id, hostname, is_primary, https_verified, https_verified_at, status
    )
    values (
      p_entry_id, v_hostname, coalesce(p_is_primary, false), coalesce(p_https_verified, false),
      case when coalesce(p_https_verified, false) then now() else null end, 'pending'
    )
    returning * into v_row;
  end if;

  return to_jsonb(v_row);
end;
$$;

create or replace function public.staff_website_registry_set_hostname_status(
  p_hostname_id uuid,
  p_status text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_member uuid := public.website_registry_require_admin();
  v_row public.website_registry_hostnames;
begin
  if p_status not in ('pending', 'approved', 'suspended', 'removed') then
    raise exception 'website_registry_hostname_status_invalid';
  end if;
  select * into v_row from public.website_registry_hostnames where id = p_hostname_id for update;
  if v_row.id is null then
    raise exception 'website_registry_hostname_not_found';
  end if;
  if p_status = 'approved' and not v_row.https_verified then
    raise exception 'website_registry_https_required';
  end if;
  update public.website_registry_hostnames
  set status = p_status,
      approved_by_member_id = case when p_status = 'approved' then v_member else approved_by_member_id end,
      approved_at = case when p_status = 'approved' then now() else approved_at end
  where id = p_hostname_id
  returning * into v_row;
  return to_jsonb(v_row);
end;
$$;

create or replace function public.staff_website_registry_upsert_country(
  p_code text,
  p_name text,
  p_region text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_row public.website_registry_countries;
begin
  perform public.website_registry_require_admin();
  if p_code is null or upper(btrim(p_code)) !~ '^[A-Z]{2}$' then
    raise exception 'website_registry_country_invalid';
  end if;
  if p_name is null or length(btrim(p_name)) not between 1 and 120 then
    raise exception 'website_registry_country_invalid';
  end if;
  insert into public.website_registry_countries (code, name, region)
  values (upper(btrim(p_code)), btrim(p_name), nullif(btrim(coalesce(p_region, '')), ''))
  on conflict (code) do update
  set name = excluded.name, region = excluded.region
  returning * into v_row;
  return to_jsonb(v_row);
end;
$$;

create or replace function public.staff_website_registry_upsert_category(
  p_key text,
  p_name text,
  p_description text,
  p_sort_order integer default 100
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_row public.website_registry_categories;
begin
  perform public.website_registry_require_admin();
  if p_key is null or lower(btrim(p_key)) !~ '^[a-z][a-z0-9_]{1,63}$' then
    raise exception 'website_registry_category_invalid';
  end if;
  if p_name is null or length(btrim(p_name)) not between 1 and 120 then
    raise exception 'website_registry_category_invalid';
  end if;
  insert into public.website_registry_categories (key, name, description, sort_order, active)
  values (lower(btrim(p_key)), btrim(p_name), nullif(btrim(coalesce(p_description, '')), ''), coalesce(p_sort_order, 100), true)
  on conflict (key) do update
  set name = excluded.name, description = excluded.description, sort_order = excluded.sort_order, active = true
  returning * into v_row;
  return to_jsonb(v_row);
end;
$$;

create or replace function public.customer_website_registry_request(
  p_domain text,
  p_url text,
  p_category_key text,
  p_country_code text,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_customer uuid := app.current_customer_id();
  v_auth uuid := nullif(app.claim_text('sub'), '')::uuid;
  v_domain text := lower(rtrim(btrim(coalesce(p_domain, '')), '.'));
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_category text := lower(nullif(btrim(coalesce(p_category_key, '')), ''));
  v_country text := upper(nullif(btrim(coalesce(p_country_code, '')), ''));
  v_row public.website_registry_requests;
begin
  if v_customer is null or app.current_role() <> 'customer' then
    return jsonb_build_object('ok', false, 'reason', 'unauthenticated');
  end if;
  if public.customer_deletion_is_pending(v_customer) then
    return jsonb_build_object('ok', false, 'reason', 'deletion_pending');
  end if;
  if v_domain is null or v_domain !~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_domain');
  end if;
  if p_url is not null and btrim(p_url) <> '' and (btrim(p_url) !~ '^https://' or length(btrim(p_url)) > 2000) then
    return jsonb_build_object('ok', false, 'reason', 'invalid_url');
  end if;
  if v_category is not null and not exists (select 1 from public.website_registry_categories where key = v_category and active) then
    return jsonb_build_object('ok', false, 'reason', 'invalid_category');
  end if;
  if v_country is not null and v_country !~ '^[A-Z]{2}$' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_country');
  end if;
  if v_reason is null or length(v_reason) > 1000 then
    return jsonb_build_object('ok', false, 'reason', 'invalid_reason');
  end if;

  insert into public.website_registry_requests (
    requested_by_customer_id, requested_by_auth_user_id, requested_domain, requested_url,
    category_key, country_code, reason
  )
  values (v_customer, v_auth, v_domain, nullif(btrim(coalesce(p_url, '')), ''), v_category, v_country, v_reason)
  returning * into v_row;

  return jsonb_build_object('ok', true, 'request_id', v_row.id, 'status', v_row.status);
end;
$$;

create or replace function public.staff_website_registry_request(
  p_domain text,
  p_url text,
  p_category_key text,
  p_country_code text,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_member uuid := app.current_staff_member_id();
  v_auth uuid := nullif(app.claim_text('sub'), '')::uuid;
  v_domain text := lower(rtrim(btrim(coalesce(p_domain, '')), '.'));
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_category text := lower(nullif(btrim(coalesce(p_category_key, '')), ''));
  v_country text := upper(nullif(btrim(coalesce(p_country_code, '')), ''));
  v_row public.website_registry_requests;
begin
  if v_member is null then
    return jsonb_build_object('ok', false, 'reason', 'unauthenticated');
  end if;
  if v_domain is null or v_domain !~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_domain');
  end if;
  if p_url is not null and btrim(p_url) <> '' and (btrim(p_url) !~ '^https://' or length(btrim(p_url)) > 2000) then
    return jsonb_build_object('ok', false, 'reason', 'invalid_url');
  end if;
  if v_category is not null and not exists (select 1 from public.website_registry_categories where key = v_category and active) then
    return jsonb_build_object('ok', false, 'reason', 'invalid_category');
  end if;
  if v_country is not null and v_country !~ '^[A-Z]{2}$' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_country');
  end if;
  if v_reason is null or length(v_reason) > 1000 then
    return jsonb_build_object('ok', false, 'reason', 'invalid_reason');
  end if;

  insert into public.website_registry_requests (
    requested_by_member_id, requested_by_auth_user_id, requested_domain, requested_url,
    category_key, country_code, reason
  )
  values (v_member, v_auth, v_domain, nullif(btrim(coalesce(p_url, '')), ''), v_category, v_country, v_reason)
  returning * into v_row;

  return jsonb_build_object('ok', true, 'request_id', v_row.id, 'status', v_row.status);
end;
$$;

create or replace function public.staff_website_registry_review_request(
  p_request_id uuid,
  p_status text,
  p_note text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_member uuid := public.website_registry_require_admin();
  v_row public.website_registry_requests;
begin
  if p_status not in ('pending', 'approved', 'rejected', 'duplicate') then
    raise exception 'website_registry_request_status_invalid';
  end if;
  select * into v_row from public.website_registry_requests where id = p_request_id for update;
  if v_row.id is null then
    raise exception 'website_registry_request_not_found';
  end if;
  update public.website_registry_requests
  set status = p_status,
      reviewed_by_member_id = case when p_status <> 'pending' then v_member else reviewed_by_member_id end,
      review_note = nullif(btrim(coalesce(p_note, '')), '')
  where id = p_request_id
  returning * into v_row;

  insert into public.website_registry_audit_events (
    entry_id, hostname, action, actor_type, actor_member_id, metadata
  )
  values (
    null, v_row.requested_domain, 'request_reviewed', 'staff', v_member,
    jsonb_build_object('request_id', v_row.id, 'status', v_row.status)
  );

  return to_jsonb(v_row);
end;
$$;

alter table public.website_registry_categories enable row level security;
alter table public.website_registry_countries enable row level security;
alter table public.website_registry_entries enable row level security;
alter table public.website_registry_hostnames enable row level security;
alter table public.website_registry_requests enable row level security;
alter table public.website_registry_audit_events enable row level security;

create policy website_registry_categories_staff_select on public.website_registry_categories
for select to authenticated using (app.current_staff_member_id() is not null);
create policy website_registry_countries_staff_select on public.website_registry_countries
for select to authenticated using (app.current_staff_member_id() is not null);
create policy website_registry_entries_staff_select on public.website_registry_entries
for select to authenticated using (app.current_staff_member_id() is not null);
create policy website_registry_hostnames_staff_select on public.website_registry_hostnames
for select to authenticated using (app.current_staff_member_id() is not null);
create policy website_registry_requests_staff_select on public.website_registry_requests
for select to authenticated using (app.current_staff_member_id() is not null);
create policy website_registry_requests_customer_select on public.website_registry_requests
for select to authenticated using (
  app.current_role() = 'customer'
  and requested_by_customer_id = app.current_customer_id()
  and not public.customer_deletion_is_pending(requested_by_customer_id)
);
create policy website_registry_audit_admin_select on public.website_registry_audit_events
for select to authenticated using (
  app.current_staff_member_id() is not null
  and app.current_staff_role() in ('owner', 'admin')
);

revoke all on public.website_registry_categories from public, anon, authenticated;
revoke all on public.website_registry_countries from public, anon, authenticated;
revoke all on public.website_registry_entries from public, anon, authenticated;
revoke all on public.website_registry_hostnames from public, anon, authenticated;
revoke all on public.website_registry_requests from public, anon, authenticated;
revoke all on public.website_registry_audit_events from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant select on public.website_registry_categories to authenticated;
    grant select on public.website_registry_countries to authenticated;
    grant select on public.website_registry_entries to authenticated;
    grant select on public.website_registry_hostnames to authenticated;
    grant select on public.website_registry_requests to authenticated;
    grant select on public.website_registry_audit_events to authenticated;
    grant execute on function public.customer_website_registry_request(text, text, text, text, text) to authenticated;
    grant execute on function public.staff_website_registry_request(text, text, text, text, text) to authenticated;
    grant execute on function public.staff_website_registry_upsert_entry(uuid, text, text, text, text, text, text, text, boolean, text, text, boolean, text, text, text, text, text[]) to authenticated;
    grant execute on function public.staff_website_registry_set_entry_status(uuid, text) to authenticated;
    grant execute on function public.staff_website_registry_upsert_hostname(uuid, text, boolean, boolean) to authenticated;
    grant execute on function public.staff_website_registry_set_hostname_status(uuid, text) to authenticated;
    grant execute on function public.staff_website_registry_upsert_country(text, text, text) to authenticated;
    grant execute on function public.staff_website_registry_upsert_category(text, text, text, integer) to authenticated;
    grant execute on function public.staff_website_registry_review_request(uuid, text, text) to authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all privileges on public.website_registry_categories to service_role;
    grant all privileges on public.website_registry_countries to service_role;
    grant all privileges on public.website_registry_entries to service_role;
    grant all privileges on public.website_registry_hostnames to service_role;
    grant all privileges on public.website_registry_requests to service_role;
    grant all privileges on public.website_registry_audit_events to service_role;
    grant execute on function public.website_registry_is_host_allowed(text) to service_role;
    grant execute on function public.website_registry_record_usage(text, text, uuid, uuid) to service_role;
    grant execute on function public.website_registry_require_admin() to service_role;
    grant execute on function public.website_registry_entry_json(uuid) to service_role;
  end if;
end;
$$;

revoke all on function public.website_registry_is_host_allowed(text) from public, anon, authenticated;
revoke all on function public.website_registry_record_usage(text, text, uuid, uuid) from public, anon, authenticated;
revoke all on function public.website_registry_require_admin() from public, anon, authenticated;
revoke all on function public.website_registry_entry_json(uuid) from public, anon, authenticated;
revoke all on function public.website_registry_entry_audit() from public, anon, authenticated;
revoke all on function public.website_registry_hostname_audit() from public, anon, authenticated;
revoke all on function public.website_registry_hostname_guard() from public, anon, authenticated;
revoke all on function public.website_registry_audit_reject_mutation() from public, anon, authenticated;

-- Initial Bangladesh entries (verified HTTPS reachability + official-source
-- ownership review on 2026-12-20). They remain in_review with tos_status
-- unreviewed and version-pending hostnames, so default-deny still blocks
-- automation until an Owner/Admin completes ToS and explicit hostname approval.
do $$
declare
  v_entry uuid;
  v_source text := 'https://bangladesh.gov.bd/';
begin
  insert into public.website_registry_entries (
    canonical_domain, category_key, country_code, region, display_name, official_url,
    description, status, ownership_verified, ownership_verification_method,
    ownership_evidence_url, https_verified, tos_status, risk_tier, notes
  )
  values (
    'bangladesh.gov.bd', 'government', 'BD', 'South Asia',
    'Bangladesh National Web Portal', 'https://bangladesh.gov.bd/',
    'Official National Web Portal of the Government of Bangladesh.',
    'in_review', true, 'official_source_review', v_source, true, 'unreviewed', 'standard',
    'HTTPS verified 2026-12-20; ToS review and explicit hostname approval required before automation.'
  )
  returning id into v_entry;
  insert into public.website_registry_hostnames (entry_id, hostname, is_primary, https_verified, https_verified_at, status)
  values (v_entry, 'bangladesh.gov.bd', true, true, now(), 'pending'),
         (v_entry, 'www.bangladesh.gov.bd', false, true, now(), 'pending');

  insert into public.website_registry_entries (
    canonical_domain, category_key, country_code, region, display_name, official_url,
    description, status, ownership_verified, ownership_verification_method,
    ownership_evidence_url, https_verified, tos_status, risk_tier, notes
  )
  values (
    'mopa.gov.bd', 'government', 'BD', 'South Asia',
    'Ministry of Public Administration', 'https://mopa.gov.bd/',
    'Official Ministry of Public Administration portal.',
    'in_review', true, 'official_source_review', v_source, true, 'unreviewed', 'standard',
    'HTTPS verified 2026-12-20; ToS review and explicit hostname approval required before automation.'
  )
  returning id into v_entry;
  insert into public.website_registry_hostnames (entry_id, hostname, is_primary, https_verified, https_verified_at, status)
  values (v_entry, 'mopa.gov.bd', true, true, now(), 'pending');

  insert into public.website_registry_entries (
    canonical_domain, category_key, country_code, region, display_name, official_url,
    description, status, ownership_verified, ownership_verification_method,
    ownership_evidence_url, https_verified, tos_status, risk_tier, notes
  )
  values (
    'bpsc.gov.bd', 'government_jobs', 'BD', 'South Asia',
    'Bangladesh Public Service Commission (BPSC)', 'https://bpsc.gov.bd/',
    'Official BPSC notices, circulars and BCS/non-cadre recruitment information.',
    'in_review', true, 'official_source_review', v_source, true, 'unreviewed', 'high',
    'High-risk recruitment site: strict confirmation required; HTTPS verified 2026-12-20; ToS/hostname approval pending.'
  )
  returning id into v_entry;
  insert into public.website_registry_hostnames (entry_id, hostname, is_primary, https_verified, https_verified_at, status)
  values (v_entry, 'bpsc.gov.bd', true, true, now(), 'pending');

  insert into public.website_registry_entries (
    canonical_domain, category_key, country_code, region, display_name, official_url,
    description, status, ownership_verified, ownership_verification_method,
    ownership_evidence_url, https_verified, tos_status, risk_tier, notes
  )
  values (
    'alljobs.teletalk.com.bd', 'government_jobs', 'BD', 'South Asia',
    'Teletalk Alljobs (Government Job Applications)', 'https://alljobs.teletalk.com.bd/',
    'Official Teletalk portal for online applications to government jobs.',
    'in_review', true, 'official_source_review', 'https://bangladesh.gov.bd/', true, 'unreviewed', 'high',
    'High-risk recruitment site: strict confirmation required; HTTPS verified 2026-12-20; ToS/hostname approval pending.'
  )
  returning id into v_entry;
  insert into public.website_registry_hostnames (entry_id, hostname, is_primary, https_verified, https_verified_at, status)
  values (v_entry, 'alljobs.teletalk.com.bd', true, true, now(), 'pending');

  insert into public.website_registry_entries (
    canonical_domain, category_key, country_code, region, display_name, official_url,
    description, status, ownership_verified, ownership_verification_method,
    ownership_evidence_url, https_verified, tos_status, risk_tier, notes
  )
  values (
    'bdjobs.com', 'private_jobs', 'BD', 'South Asia',
    'BDJobs', 'https://bdjobs.com/h/',
    'Verified private job application portal in Bangladesh.',
    'in_review', true, 'official_source_review', 'https://bdjobs.com/', true, 'unreviewed', 'standard',
    'HTTPS verified 2026-12-20; ToS review and explicit hostname approval required before automation.'
  )
  returning id into v_entry;
  insert into public.website_registry_hostnames (entry_id, hostname, is_primary, https_verified, https_verified_at, status)
  values (v_entry, 'bdjobs.com', true, true, now(), 'pending'),
         (v_entry, 'www.bdjobs.com', false, true, now(), 'pending');

  insert into public.website_registry_entries (
    canonical_domain, category_key, country_code, region, display_name, official_url,
    description, status, ownership_verified, ownership_verification_method,
    ownership_evidence_url, https_verified, tos_status, risk_tier, notes
  )
  values (
    'banbeis.gov.bd', 'education_boards', 'BD', 'South Asia',
    'BANBEIS', 'https://banbeis.gov.bd/',
    'Bangladesh Bureau of Educational Information and Statistics.',
    'in_review', true, 'official_source_review', 'https://shed.gov.bd/', true, 'unreviewed', 'standard',
    'HTTPS verified 2026-12-20; ToS review and explicit hostname approval required before automation.'
  )
  returning id into v_entry;
  insert into public.website_registry_hostnames (entry_id, hostname, is_primary, https_verified, https_verified_at, status)
  values (v_entry, 'banbeis.gov.bd', true, true, now(), 'pending');

  insert into public.website_registry_entries (
    canonical_domain, category_key, country_code, region, display_name, official_url,
    description, status, ownership_verified, ownership_verification_method,
    ownership_evidence_url, https_verified, tos_status, risk_tier, notes
  )
  values (
    'dshe.gov.bd', 'education_boards', 'BD', 'South Asia',
    'Directorate of Secondary and Higher Education (DSHE)', 'https://dshe.gov.bd/',
    'Official DSHE portal for secondary and higher secondary education.',
    'in_review', true, 'official_source_review', 'https://shed.gov.bd/', true, 'unreviewed', 'standard',
    'HTTPS verified 2026-12-20; ToS review and explicit hostname approval required before automation.'
  )
  returning id into v_entry;
  insert into public.website_registry_hostnames (entry_id, hostname, is_primary, https_verified, https_verified_at, status)
  values (v_entry, 'dshe.gov.bd', true, true, now(), 'pending');

  insert into public.website_registry_entries (
    canonical_domain, category_key, country_code, region, display_name, official_url,
    description, status, ownership_verified, ownership_verification_method,
    ownership_evidence_url, https_verified, tos_status, risk_tier, notes
  )
  values (
    'shed.gov.bd', 'education_boards', 'BD', 'South Asia',
    'Secondary and Higher Education Division', 'https://shed.gov.bd/',
    'Official Secondary and Higher Education Division portal.',
    'in_review', true, 'official_source_review', 'https://shed.gov.bd/', true, 'unreviewed', 'standard',
    'HTTPS verified 2026-12-20; ToS review and explicit hostname approval required before automation.'
  )
  returning id into v_entry;
  insert into public.website_registry_hostnames (entry_id, hostname, is_primary, https_verified, https_verified_at, status)
  values (v_entry, 'shed.gov.bd', true, true, now(), 'pending');

  insert into public.website_registry_entries (
    canonical_domain, category_key, country_code, region, display_name, official_url,
    description, status, ownership_verified, ownership_verification_method,
    ownership_evidence_url, https_verified, tos_status, risk_tier, notes
  )
  values (
    'educationboardresults.gov.bd', 'education_boards', 'BD', 'South Asia',
    'Education Board Results', 'https://educationboardresults.gov.bd/v2/home',
    'Official results portal for Bangladesh education boards.',
    'in_review', true, 'official_source_review', 'https://shed.gov.bd/', true, 'unreviewed', 'standard',
    'HTTPS verified 2026-12-20; bot challenge observed; never bypass challenges; ToS/hostname approval pending.'
  )
  returning id into v_entry;
  insert into public.website_registry_hostnames (entry_id, hostname, is_primary, https_verified, https_verified_at, status)
  values (v_entry, 'educationboardresults.gov.bd', true, true, now(), 'pending'),
         (v_entry, 'www.educationboardresults.gov.bd', false, true, now(), 'pending');

  insert into public.website_registry_entries (
    canonical_domain, category_key, country_code, region, display_name, official_url,
    description, status, ownership_verified, ownership_verification_method,
    ownership_evidence_url, https_verified, tos_status, risk_tier, notes
  )
  values (
    'dhakaeducationboard.gov.bd', 'education_boards', 'BD', 'South Asia',
    'Dhaka Education Board', 'https://dhakaeducationboard.gov.bd/site/',
    'Official Dhaka Intermediate and Secondary Education Board portal.',
    'in_review', true, 'official_source_review', 'https://educationboardresults.gov.bd/', true, 'unreviewed', 'standard',
    'HTTPS verified 2026-12-20; bot challenge observed; never bypass challenges; ToS/hostname approval pending.'
  )
  returning id into v_entry;
  insert into public.website_registry_hostnames (entry_id, hostname, is_primary, https_verified, https_verified_at, status)
  values (v_entry, 'dhakaeducationboard.gov.bd', true, true, now(), 'pending'),
         (v_entry, 'www.dhakaeducationboard.gov.bd', false, true, now(), 'pending');

  insert into public.website_registry_entries (
    canonical_domain, category_key, country_code, region, display_name, official_url,
    description, status, ownership_verified, ownership_verification_method,
    ownership_evidence_url, https_verified, tos_status, risk_tier, notes
  )
  values (
    'rajshahieducationboard.gov.bd', 'education_boards', 'BD', 'South Asia',
    'Rajshahi Education Board', 'https://rajshahieducationboard.gov.bd/',
    'Official Rajshahi Intermediate and Secondary Education Board portal.',
    'in_review', true, 'official_source_review', 'https://educationboardresults.gov.bd/', true, 'unreviewed', 'standard',
    'HTTPS verified 2026-12-20; ToS review and explicit hostname approval required before automation.'
  )
  returning id into v_entry;
  insert into public.website_registry_hostnames (entry_id, hostname, is_primary, https_verified, https_verified_at, status)
  values (v_entry, 'rajshahieducationboard.gov.bd', true, true, now(), 'pending');

  insert into public.website_registry_entries (
    canonical_domain, category_key, country_code, region, display_name, official_url,
    description, status, ownership_verified, ownership_verification_method,
    ownership_evidence_url, https_verified, tos_status, risk_tier, notes
  )
  values (
    'dinajpureducationboard.gov.bd', 'education_boards', 'BD', 'South Asia',
    'Dinajpur Education Board', 'https://dinajpureducationboard.gov.bd/',
    'Official Dinajpur Intermediate and Secondary Education Board portal.',
    'in_review', true, 'official_source_review', 'https://educationboardresults.gov.bd/', true, 'unreviewed', 'standard',
    'HTTPS verified 2026-12-20; ToS review and explicit hostname approval required before automation.'
  )
  returning id into v_entry;
  insert into public.website_registry_hostnames (entry_id, hostname, is_primary, https_verified, https_verified_at, status)
  values (v_entry, 'dinajpureducationboard.gov.bd', true, true, now(), 'pending');

  insert into public.website_registry_entries (
    canonical_domain, category_key, country_code, region, display_name, official_url,
    description, status, ownership_verified, ownership_verification_method,
    ownership_evidence_url, https_verified, tos_status, risk_tier, notes
  )
  values (
    'bise-ctg.gov.bd', 'education_boards', 'BD', 'South Asia',
    'Chattogram Education Board', 'https://web.bise-ctg.gov.bd/bisectg',
    'Official Chattogram Intermediate and Secondary Education Board portal.',
    'in_review', true, 'official_source_review', 'https://educationboardresults.gov.bd/', true, 'unreviewed', 'standard',
    'HTTPS verified 2026-12-20; explicit hostnames only (no wildcard subdomains).'
  )
  returning id into v_entry;
  insert into public.website_registry_hostnames (entry_id, hostname, is_primary, https_verified, https_verified_at, status)
  values (v_entry, 'bise-ctg.gov.bd', true, true, now(), 'pending'),
         (v_entry, 'www.bise-ctg.gov.bd', false, true, now(), 'pending'),
         (v_entry, 'web.bise-ctg.gov.bd', false, true, now(), 'pending');

  insert into public.website_registry_entries (
    canonical_domain, category_key, country_code, region, display_name, official_url,
    description, status, ownership_verified, ownership_verification_method,
    ownership_evidence_url, https_verified, tos_status, risk_tier, notes
  )
  values (
    'comillaboard.gov.bd', 'education_boards', 'BD', 'South Asia',
    'Cumilla Education Board', 'https://web.comillaboard.gov.bd/bisecb',
    'Official Cumilla Intermediate and Secondary Education Board portal.',
    'in_review', true, 'official_source_review', 'https://educationboardresults.gov.bd/', true, 'unreviewed', 'standard',
    'HTTPS verified 2026-12-20; explicit hostnames only (no wildcard subdomains).'
  )
  returning id into v_entry;
  insert into public.website_registry_hostnames (entry_id, hostname, is_primary, https_verified, https_verified_at, status)
  values (v_entry, 'comillaboard.gov.bd', true, true, now(), 'pending'),
         (v_entry, 'web.comillaboard.gov.bd', false, true, now(), 'pending');

  insert into public.website_registry_entries (
    canonical_domain, category_key, country_code, region, display_name, official_url,
    description, status, ownership_verified, ownership_verification_method,
    ownership_evidence_url, https_verified, tos_status, risk_tier, notes
  )
  values (
    'jessoreboard.gov.bd', 'education_boards', 'BD', 'South Asia',
    'Jashore Education Board', 'https://jessoreboard.gov.bd/website/',
    'Official Jashore Intermediate and Secondary Education Board portal.',
    'in_review', true, 'official_source_review', 'https://educationboardresults.gov.bd/', true, 'unreviewed', 'standard',
    'HTTPS verified 2026-12-20; ToS review and explicit hostname approval required before automation.'
  )
  returning id into v_entry;
  insert into public.website_registry_hostnames (entry_id, hostname, is_primary, https_verified, https_verified_at, status)
  values (v_entry, 'jessoreboard.gov.bd', true, true, now(), 'pending'),
         (v_entry, 'www.jessoreboard.gov.bd', false, true, now(), 'pending');

  insert into public.website_registry_entries (
    canonical_domain, category_key, country_code, region, display_name, official_url,
    description, status, ownership_verified, ownership_verification_method,
    ownership_evidence_url, https_verified, tos_status, risk_tier, notes
  )
  values (
    'barisalboard.gov.bd', 'education_boards', 'BD', 'South Asia',
    'Barishal Education Board', 'https://www.barisalboard.gov.bd/',
    'Official Barishal Intermediate and Secondary Education Board portal.',
    'in_review', true, 'official_source_review', 'https://educationboardresults.gov.bd/', true, 'unreviewed', 'standard',
    'HTTPS verified 2026-12-20; ToS review and explicit hostname approval required before automation.'
  )
  returning id into v_entry;
  insert into public.website_registry_hostnames (entry_id, hostname, is_primary, https_verified, https_verified_at, status)
  values (v_entry, 'barisalboard.gov.bd', true, true, now(), 'pending'),
         (v_entry, 'www.barisalboard.gov.bd', false, true, now(), 'pending');

  insert into public.website_registry_entries (
    canonical_domain, category_key, country_code, region, display_name, official_url,
    description, status, ownership_verified, ownership_verification_method,
    ownership_evidence_url, https_verified, tos_status, risk_tier, notes
  )
  values (
    'sylhetboard.gov.bd', 'education_boards', 'BD', 'South Asia',
    'Sylhet Education Board', 'https://sylhetboard.gov.bd/',
    'Official Sylhet Intermediate and Secondary Education Board portal.',
    'in_review', true, 'official_source_review', 'https://educationboardresults.gov.bd/', true, 'unreviewed', 'standard',
    'HTTPS verified 2026-12-20; ToS review and explicit hostname approval required before automation.'
  )
  returning id into v_entry;
  insert into public.website_registry_hostnames (entry_id, hostname, is_primary, https_verified, https_verified_at, status)
  values (v_entry, 'sylhetboard.gov.bd', true, true, now(), 'pending'),
         (v_entry, 'www.sylhetboard.gov.bd', false, true, now(), 'pending');

  insert into public.website_registry_entries (
    canonical_domain, category_key, country_code, region, display_name, official_url,
    description, status, ownership_verified, ownership_verification_method,
    ownership_evidence_url, https_verified, tos_status, risk_tier, notes
  )
  values (
    'mymensingheducationboard.gov.bd', 'education_boards', 'BD', 'South Asia',
    'Mymensingh Education Board', 'https://www.mymensingheducationboard.gov.bd/',
    'Official Mymensingh Intermediate and Secondary Education Board portal.',
    'in_review', true, 'official_source_review', 'https://educationboardresults.gov.bd/', true, 'unreviewed', 'standard',
    'HTTPS verified 2026-12-20; bot challenge observed; never bypass challenges; ToS/hostname approval pending.'
  )
  returning id into v_entry;
  insert into public.website_registry_hostnames (entry_id, hostname, is_primary, https_verified, https_verified_at, status)
  values (v_entry, 'mymensingheducationboard.gov.bd', true, true, now(), 'pending'),
         (v_entry, 'www.mymensingheducationboard.gov.bd', false, true, now(), 'pending');

  insert into public.website_registry_entries (
    canonical_domain, category_key, country_code, region, display_name, official_url,
    description, status, ownership_verified, ownership_verification_method,
    ownership_evidence_url, https_verified, tos_status, risk_tier, notes
  )
  values
    ('du.ac.bd', 'universities', 'BD', 'South Asia', 'University of Dhaka', 'https://du.ac.bd/', 'Official University of Dhaka portal.', 'in_review', true, 'official_source_review', 'https://www.ugc-universities.gov.bd/public-universities/', true, 'unreviewed', 'standard', 'HTTPS verified 2026-12-20; ToS/hostname approval pending.'),
    ('ru.ac.bd', 'universities', 'BD', 'South Asia', 'University of Rajshahi', 'https://www.ru.ac.bd/', 'Official University of Rajshahi portal.', 'in_review', true, 'official_source_review', 'https://www.ugc-universities.gov.bd/public-universities/', true, 'unreviewed', 'standard', 'HTTPS verified 2026-12-20; ToS/hostname approval pending.'),
    ('cu.ac.bd', 'universities', 'BD', 'South Asia', 'University of Chittagong', 'https://cu.ac.bd/', 'Official University of Chittagong portal.', 'in_review', true, 'official_source_review', 'https://www.ugc-universities.gov.bd/public-universities/', true, 'unreviewed', 'standard', 'HTTPS verified 2026-12-20; ToS/hostname approval pending.'),
    ('juniv.edu', 'universities', 'BD', 'South Asia', 'Jahangirnagar University', 'https://www.juniv.edu/', 'Official Jahangirnagar University portal.', 'in_review', true, 'official_source_review', 'https://www.ugc-universities.gov.bd/public-universities/', true, 'unreviewed', 'standard', 'HTTPS verified 2026-12-20; ToS/hostname approval pending.'),
    ('aiub.edu', 'universities', 'BD', 'South Asia', 'American International University-Bangladesh', 'https://www.aiub.edu/', 'Official AIUB portal (private university).', 'in_review', true, 'official_source_review', 'https://www.aiub.edu/', true, 'unreviewed', 'standard', 'HTTPS verified 2026-12-20; ToS/hostname approval pending.');

  insert into public.website_registry_hostnames (entry_id, hostname, is_primary, https_verified, https_verified_at, status)
  select e.id, h.hostname, h.is_primary, true, now(), 'pending'
  from public.website_registry_entries e
  join (values
    ('du.ac.bd', 'du.ac.bd', true),
    ('du.ac.bd', 'www.du.ac.bd', false),
    ('ru.ac.bd', 'ru.ac.bd', true),
    ('ru.ac.bd', 'www.ru.ac.bd', false),
    ('cu.ac.bd', 'cu.ac.bd', true),
    ('cu.ac.bd', 'www.cu.ac.bd', false),
    ('juniv.edu', 'juniv.edu', true),
    ('juniv.edu', 'www.juniv.edu', false),
    ('aiub.edu', 'aiub.edu', true),
    ('aiub.edu', 'www.aiub.edu', false)
  ) as h(domain, hostname, is_primary) on h.domain = e.canonical_domain;
end;
$$;
