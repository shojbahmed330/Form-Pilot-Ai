-- Owner Decision #3: Global Website Registry governance hierarchy.
-- Super Admin = platform-wide authority (platform creator).
-- Business Owner = customer business owner; Business Admin/Operator = delegated staff.
-- Global platform approval and Business-level approval are separate layers.

create table public.platform_super_admins (
  auth_user_id uuid primary key,
  display_name text,
  status text not null default 'active' check (status in ('active', 'revoked')),
  note text check (note is null or length(note) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger platform_super_admins_set_updated_at
before update on public.platform_super_admins
for each row execute function public.set_updated_at();

create or replace function app.is_platform_super_admin()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select exists (
    select 1 from public.platform_super_admins
    where auth_user_id = nullif(app.claim_text('sub'), '')::uuid
      and status = 'active'
  );
$$;

alter table public.website_registry_audit_events
  add column if not exists actor_auth_user_id uuid,
  add column if not exists actor_role text,
  add column if not exists business_id uuid
    references public.organizations (id) on delete set null,
  add column if not exists reason text
    check (reason is null or length(reason) <= 500);

alter table public.website_registry_requests
  add column if not exists organization_id uuid
    references public.organizations (id) on delete set null;

create table public.business_website_approvals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations (id) on delete cascade,
  website_entry_id uuid not null
    references public.website_registry_entries (id) on delete restrict,
  status text not null default 'active' check (status in ('active', 'revoked', 'suspended')),
  requested_by_member_id uuid
    references public.organization_members (id) on delete set null,
  requested_by_auth_user_id uuid,
  approved_by_member_id uuid
    references public.organization_members (id) on delete set null,
  approved_by_auth_user_id uuid,
  approved_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz,
  revoked_reason text
    check (revoked_reason is null or length(revoked_reason) <= 500),
  notes text check (notes is null or length(notes) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint business_website_approvals_org_entry_key unique (organization_id, website_entry_id),
  constraint business_website_approvals_revoked_shape
    check (status <> 'revoked' or revoked_at is not null),
  constraint business_website_approvals_expiry_order
    check (expires_at is null or expires_at > created_at)
);

create index business_website_approvals_entry_idx
  on public.business_website_approvals (website_entry_id);
create index business_website_approvals_org_idx
  on public.business_website_approvals (organization_id, status);

create trigger business_website_approvals_set_updated_at
before update on public.business_website_approvals
for each row execute function public.set_updated_at();

create table public.organization_member_permissions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations (id) on delete cascade,
  member_id uuid not null,
  permission text not null
    check (permission in ('website.request', 'website.business_approve')),
  status text not null default 'active' check (status in ('active', 'revoked')),
  granted_by_member_id uuid
    references public.organization_members (id) on delete set null,
  granted_by_auth_user_id uuid,
  granted_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoke_reason text check (revoke_reason is null or length(revoke_reason) <= 500),
  constraint organization_member_permissions_member_fk
    foreign key (organization_id, member_id)
    references public.organization_members (organization_id, id)
    on delete cascade,
  constraint organization_member_permissions_org_member_permission_key
    unique (organization_id, member_id, permission),
  constraint organization_member_permissions_revoked_shape
    check (status <> 'revoked' or revoked_at is not null)
);

alter table public.platform_super_admins enable row level security;
alter table public.business_website_approvals enable row level security;
alter table public.organization_member_permissions enable row level security;

create policy platform_super_admins_self_select
on public.platform_super_admins for select to authenticated
using (auth_user_id = nullif(app.claim_text('sub'), '')::uuid);

create policy business_website_approvals_staff_select
on public.business_website_approvals for select to authenticated
using (
  app.current_staff_organization_id() = organization_id
  and app.current_staff_member_id() is not null
);

create policy organization_member_permissions_staff_select
on public.organization_member_permissions for select to authenticated
using (
  app.current_staff_organization_id() = organization_id
  and app.current_staff_member_id() is not null
);

revoke all on public.platform_super_admins from public, anon, authenticated;
revoke all on public.business_website_approvals from public, anon, authenticated;
revoke all on public.organization_member_permissions from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant select on public.platform_super_admins to authenticated;
    grant select on public.business_website_approvals to authenticated;
    grant select on public.organization_member_permissions to authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all privileges on public.platform_super_admins to service_role;
    grant all privileges on public.business_website_approvals to service_role;
    grant all privileges on public.organization_member_permissions to service_role;
  end if;
end
$$;

-- Only service role can bootstrap/revoke platform Super Admin identities.
create or replace function public.platform_super_admin_grant(
  p_auth_user_id uuid,
  p_display_name text,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_row public.platform_super_admins;
begin
  if p_auth_user_id is null then
    raise exception 'platform_super_admin_invalid';
  end if;
  insert into public.platform_super_admins (auth_user_id, display_name, status, note)
  values (p_auth_user_id, nullif(btrim(coalesce(p_display_name, '')), ''), 'active', nullif(btrim(coalesce(p_note, '')), ''))
  on conflict (auth_user_id) do update
  set display_name = coalesce(excluded.display_name, platform_super_admins.display_name),
      status = 'active',
      note = coalesce(excluded.note, platform_super_admins.note)
  returning * into v_row;

  insert into public.website_registry_audit_events (
    action, actor_type, actor_auth_user_id, actor_role, metadata, reason
  )
  values (
    'platform_super_admin_granted', 'system', p_auth_user_id, 'service_role',
    jsonb_build_object('auth_user_id', p_auth_user_id), nullif(btrim(coalesce(p_note, '')), '')
  );
  return to_jsonb(v_row);
end;
$$;

create or replace function public.platform_super_admin_revoke(
  p_auth_user_id uuid,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_row public.platform_super_admins;
begin
  update public.platform_super_admins
  set status = 'revoked',
      note = coalesce(nullif(btrim(coalesce(p_reason, '')), ''), note)
  where auth_user_id = p_auth_user_id
  returning * into v_row;
  if v_row.auth_user_id is null then
    raise exception 'platform_super_admin_not_found';
  end if;

  insert into public.website_registry_audit_events (
    action, actor_type, actor_auth_user_id, actor_role, metadata, reason
  )
  values (
    'platform_super_admin_revoked', 'system', p_auth_user_id, 'service_role',
    jsonb_build_object('auth_user_id', p_auth_user_id), nullif(btrim(coalesce(p_reason, '')), '')
  );
  return to_jsonb(v_row);
end;
$$;

revoke all on function public.platform_super_admin_grant(uuid, text, text) from public, anon, authenticated;
revoke all on function public.platform_super_admin_revoke(uuid, text) from public, anon, authenticated;

create or replace function public.platform_current_super_admin()
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select jsonb_build_object(
    'is_super_admin', app.is_platform_super_admin(),
    'auth_user_id', nullif(app.claim_text('sub'), '')::uuid,
    'display_name', (
      select display_name from public.platform_super_admins
      where auth_user_id = nullif(app.claim_text('sub'), '')::uuid
        and status = 'active'
      limit 1
    )
  );
$$;

-- Global registry management is Super Admin only. Business Owners grant only
-- business-level use within their own Business.
create or replace function public.website_registry_require_admin()
returns uuid
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if not app.is_platform_super_admin() then
    raise exception 'website_registry_super_admin_required';
  end if;
  return app.current_staff_member_id();
end;
$$;

-- Update audit triggers to capture actor auth user, role, business and reason.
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
    entry_id, hostname, action, actor_type, actor_member_id, actor_auth_user_id,
    actor_role, metadata, reason
  )
  values (
    new.id, new.canonical_domain, v_action, 'staff',
    app.current_staff_member_id(),
    nullif(app.claim_text('sub'), '')::uuid,
    case when app.is_platform_super_admin() then 'super_admin' else coalesce(app.current_staff_role(), 'staff') end,
    v_metadata,
    null
  );
  return new;
end;
$$;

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
    entry_id, hostname, action, actor_type, actor_member_id, actor_auth_user_id,
    actor_role, metadata
  )
  values (
    new.entry_id, new.hostname, v_action, 'staff',
    app.current_staff_member_id(),
    nullif(app.claim_text('sub'), '')::uuid,
    case when app.is_platform_super_admin() then 'super_admin' else coalesce(app.current_staff_role(), 'staff') end,
    jsonb_build_object(
      'old_status', v_old_status,
      'status', new.status,
      'https_verified', new.https_verified
    )
  );
  return new;
end;
$$;

-- Business-level allowlist check requires BOTH global approval and active business approval.
create or replace function public.business_website_is_host_allowed(
  p_organization_id uuid,
  p_hostname text
)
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
    join public.business_website_approvals b
      on b.website_entry_id = e.id
     and b.organization_id = p_organization_id
    join public.organizations o
      on o.id = b.organization_id
     and o.status = 'active'
    where h.hostname = lower(rtrim(btrim(coalesce(p_hostname, '')), '.'))
      and h.status = 'approved'
      and h.https_verified = true
      and e.status = 'approved'
      and e.ownership_verified = true
      and e.https_verified = true
      and e.tos_status = 'approved'
      and b.status = 'active'
      and b.revoked_at is null
      and (b.expires_at is null or b.expires_at > now())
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
  v_allowed boolean := false;
  v_entry uuid;
begin
  if v_host is null or v_host = '' or v_purpose is null or v_purpose !~ '^[a-z][a-z0-9_]{1,63}$' then
    raise exception 'website_registry_usage_invalid';
  end if;

  if p_tenant_id is not null then
    v_allowed := public.business_website_is_host_allowed(p_tenant_id, v_host);
  end if;

  select h.entry_id into v_entry
  from public.website_registry_hostnames h
  where h.hostname = v_host
  limit 1;

  insert into public.website_registry_audit_events (
    entry_id, hostname, action, actor_type, actor_role, business_id, metadata, reason
  )
  values (
    v_entry, v_host,
    case when v_allowed then 'usage_allowed' else 'usage_denied' end,
    'system', 'system', p_tenant_id,
    jsonb_build_object('purpose', v_purpose, 'tenant_id', p_tenant_id, 'job_id', p_job_id),
    v_purpose
  );

  return v_allowed;
end;
$$;

-- Business approval & permission RPCs.
create or replace function public.website_registry_require_business_member()
returns table (member_id uuid, organization_id uuid, role text, auth_user_id uuid)
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if app.current_staff_member_id() is null or app.current_staff_organization_id() is null then
    raise exception 'website_business_auth_required';
  end if;
  return query
  select app.current_staff_member_id(), app.current_staff_organization_id(), app.current_staff_role(),
         nullif(app.claim_text('sub'), '')::uuid;
end;
$$;

create or replace function public.staff_business_website_approve(
  p_website_entry_id uuid,
  p_notes text default null,
  p_expires_at timestamptz default null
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
  v_auth uuid := nullif(app.claim_text('sub'), '')::uuid;
  v_entry public.website_registry_entries;
  v_row public.business_website_approvals;
begin
  if v_member is null or v_org is null then
    raise exception 'website_business_auth_required';
  end if;
  if v_role not in ('owner', 'admin', 'operator') then
    raise exception 'website_business_permission_required';
  end if;
  if v_role <> 'owner' and not exists (
    select 1 from public.organization_member_permissions p
    where p.organization_id = v_org
      and p.member_id = v_member
      and p.permission = 'website.business_approve'
      and p.status = 'active'
      and p.revoked_at is null
  ) then
    raise exception 'website_business_permission_required';
  end if;
  if p_expires_at is not null and p_expires_at <= now() then
    raise exception 'website_business_expiry_invalid';
  end if;

  select * into v_entry from public.website_registry_entries where id = p_website_entry_id;
  if v_entry.id is null then
    raise exception 'website_registry_entry_not_found';
  end if;
  if v_entry.status <> 'approved'
     or not v_entry.ownership_verified
     or not v_entry.https_verified
     or v_entry.tos_status <> 'approved'
     or not exists (
       select 1 from public.website_registry_hostnames h
       where h.entry_id = v_entry.id and h.status = 'approved' and h.https_verified = true
     ) then
    raise exception 'website_registry_not_globally_eligible';
  end if;

  insert into public.business_website_approvals (
    organization_id, website_entry_id, status, requested_by_member_id, requested_by_auth_user_id,
    approved_by_member_id, approved_by_auth_user_id, approved_at, expires_at, notes
  )
  values (
    v_org, p_website_entry_id, 'active', v_member, v_auth,
    v_member, v_auth, now(), p_expires_at, nullif(btrim(coalesce(p_notes, '')), '')
  )
  on conflict (organization_id, website_entry_id) do update
  set status = 'active',
      revoked_at = null,
      revoked_reason = null,
      approved_by_member_id = v_member,
      approved_by_auth_user_id = v_auth,
      approved_at = now(),
      expires_at = p_expires_at,
      notes = coalesce(nullif(btrim(coalesce(p_notes, '')), ''), business_website_approvals.notes)
  returning * into v_row;

  insert into public.website_registry_audit_events (
    entry_id, hostname, action, actor_type, actor_member_id, actor_auth_user_id,
    actor_role, business_id, metadata, reason
  )
  values (
    p_website_entry_id, v_entry.canonical_domain, 'business_website_approved', 'staff',
    v_member, v_auth, v_role, v_org,
    jsonb_build_object('approval_id', v_row.id, 'expires_at', v_row.expires_at),
    nullif(btrim(coalesce(p_notes, '')), '')
  );

  return to_jsonb(v_row);
end;
$$;

create or replace function public.staff_business_website_revoke(
  p_website_entry_id uuid,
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
  v_auth uuid := nullif(app.claim_text('sub'), '')::uuid;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_row public.business_website_approvals;
  v_domain text;
begin
  if v_member is null or v_org is null then
    raise exception 'website_business_auth_required';
  end if;
  if v_role not in ('owner', 'admin', 'operator') then
    raise exception 'website_business_permission_required';
  end if;
  if v_role <> 'owner' and not exists (
    select 1 from public.organization_member_permissions p
    where p.organization_id = v_org and p.member_id = v_member
      and p.permission = 'website.business_approve'
      and p.status = 'active' and p.revoked_at is null
  ) then
    raise exception 'website_business_permission_required';
  end if;
  if v_reason is null or length(v_reason) > 500 then
    raise exception 'website_business_reason_invalid';
  end if;

  update public.business_website_approvals
  set status = 'revoked', revoked_at = now(), revoked_reason = v_reason
  where organization_id = v_org and website_entry_id = p_website_entry_id
  returning * into v_row;
  if v_row.id is null then
    raise exception 'website_business_approval_not_found';
  end if;

  select canonical_domain into v_domain from public.website_registry_entries where id = p_website_entry_id;
  insert into public.website_registry_audit_events (
    entry_id, hostname, action, actor_type, actor_member_id, actor_auth_user_id,
    actor_role, business_id, metadata, reason
  )
  values (
    p_website_entry_id, v_domain, 'business_website_revoked', 'staff',
    v_member, v_auth, v_role, v_org,
    jsonb_build_object('approval_id', v_row.id), v_reason
  );
  return to_jsonb(v_row);
end;
$$;

create or replace function public.staff_organization_permission_grant(
  p_member_id uuid,
  p_permission text,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_owner_member uuid := app.current_staff_member_id();
  v_org uuid := app.current_staff_organization_id();
  v_role text := app.current_staff_role();
  v_auth uuid := nullif(app.claim_text('sub'), '')::uuid;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_row public.organization_member_permissions;
begin
  if v_owner_member is null or v_org is null or v_role <> 'owner' then
    raise exception 'website_business_owner_required';
  end if;
  if p_permission not in ('website.request', 'website.business_approve') then
    raise exception 'organization_permission_invalid';
  end if;
  if not exists (
    select 1 from public.organization_members m
    where m.id = p_member_id and m.organization_id = v_org
      and m.status = 'active' and m.role in ('admin', 'operator')
  ) then
    raise exception 'organization_permission_member_invalid';
  end if;
  if v_reason is not null and length(v_reason) > 500 then
    raise exception 'organization_permission_reason_invalid';
  end if;

  insert into public.organization_member_permissions (
    organization_id, member_id, permission, status,
    granted_by_member_id, granted_by_auth_user_id, granted_at
  )
  values (v_org, p_member_id, p_permission, 'active', v_owner_member, v_auth, now())
  on conflict (organization_id, member_id, permission) do update
  set status = 'active',
      revoked_at = null,
      revoke_reason = null,
      granted_by_member_id = v_owner_member,
      granted_by_auth_user_id = v_auth,
      granted_at = now()
  returning * into v_row;

  insert into public.website_registry_audit_events (
    action, actor_type, actor_member_id, actor_auth_user_id, actor_role,
    business_id, metadata, reason
  )
  values (
    'organization_permission_granted', 'staff', v_owner_member, v_auth, v_role,
    v_org, jsonb_build_object('member_id', p_member_id, 'permission', p_permission), v_reason
  );
  return to_jsonb(v_row);
end;
$$;

create or replace function public.staff_organization_permission_revoke(
  p_member_id uuid,
  p_permission text,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_owner_member uuid := app.current_staff_member_id();
  v_org uuid := app.current_staff_organization_id();
  v_role text := app.current_staff_role();
  v_auth uuid := nullif(app.claim_text('sub'), '')::uuid;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_row public.organization_member_permissions;
begin
  if v_owner_member is null or v_org is null or v_role <> 'owner' then
    raise exception 'website_business_owner_required';
  end if;
  update public.organization_member_permissions
  set status = 'revoked', revoked_at = now(), revoke_reason = v_reason
  where organization_id = v_org and member_id = p_member_id and permission = p_permission
  returning * into v_row;
  if v_row.id is null then
    raise exception 'organization_permission_not_found';
  end if;

  insert into public.website_registry_audit_events (
    action, actor_type, actor_member_id, actor_auth_user_id, actor_role,
    business_id, metadata, reason
  )
  values (
    'organization_permission_revoked', 'staff', v_owner_member, v_auth, v_role,
    v_org, jsonb_build_object('member_id', p_member_id, 'permission', p_permission), v_reason
  );
  return to_jsonb(v_row);
end;
$$;

-- Staff website request stores requesting Business and writes an audit event.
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
  v_org uuid := app.current_staff_organization_id();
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
    requested_by_member_id, requested_by_auth_user_id, organization_id,
    requested_domain, requested_url, category_key, country_code, reason
  )
  values (
    v_member, v_auth, v_org, v_domain, nullif(btrim(coalesce(p_url, '')), ''),
    v_category, v_country, v_reason
  )
  returning * into v_row;

  insert into public.website_registry_audit_events (
    hostname, action, actor_type, actor_member_id, actor_auth_user_id,
    actor_role, business_id, metadata, reason
  )
  values (
    v_domain, 'website_request_submitted', 'staff', v_member, v_auth,
    coalesce(app.current_staff_role(), 'staff'), v_org,
    jsonb_build_object('request_id', v_row.id), v_reason
  );

  return jsonb_build_object('ok', true, 'request_id', v_row.id, 'status', v_row.status);
end;
$$;

-- Customer request audit event.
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

  insert into public.website_registry_audit_events (
    hostname, action, actor_type, actor_auth_user_id, actor_role, metadata, reason
  )
  values (
    v_domain, 'website_request_submitted', 'customer', v_auth, 'customer',
    jsonb_build_object('request_id', v_row.id, 'customer_id', v_customer), v_reason
  );

  return jsonb_build_object('ok', true, 'request_id', v_row.id, 'status', v_row.status);
end;
$$;

-- Review of requests by Super Admin records business/requesting org metadata.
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
  v_auth uuid := nullif(app.claim_text('sub'), '')::uuid;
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
    hostname, action, actor_type, actor_member_id, actor_auth_user_id,
    actor_role, business_id, metadata, reason
  )
  values (
    v_row.requested_domain, 'request_reviewed', 'staff', v_member, v_auth,
    'super_admin', v_row.organization_id,
    jsonb_build_object('request_id', v_row.id, 'status', v_row.status),
    nullif(btrim(coalesce(p_note, '')), '')
  );

  return to_jsonb(v_row);
end;
$$;

create or replace function public.staff_website_registry_list_platform_audit()
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if not app.is_platform_super_admin() then
    raise exception 'website_registry_super_admin_required';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(e) order by e.created_at desc)
    from (
      select * from public.website_registry_audit_events
      order by created_at desc limit 500
    ) e
  ), '[]'::jsonb);
end;
$$;

-- Privilege grants.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.platform_current_super_admin() to authenticated;
    grant execute on function public.staff_business_website_approve(uuid, text, timestamptz) to authenticated;
    grant execute on function public.staff_business_website_revoke(uuid, text) to authenticated;
    grant execute on function public.staff_organization_permission_grant(uuid, text, text) to authenticated;
    grant execute on function public.staff_organization_permission_revoke(uuid, text, text) to authenticated;
    grant execute on function public.staff_website_registry_list_platform_audit() to authenticated;
    grant execute on function public.staff_website_registry_upsert_entry(uuid, text, text, text, text, text, text, text, boolean, text, text, boolean, text, text, text, text, text[]) to authenticated;
    grant execute on function public.staff_website_registry_set_entry_status(uuid, text) to authenticated;
    grant execute on function public.staff_website_registry_upsert_hostname(uuid, text, boolean, boolean) to authenticated;
    grant execute on function public.staff_website_registry_set_hostname_status(uuid, text) to authenticated;
    grant execute on function public.staff_website_registry_upsert_country(text, text, text) to authenticated;
    grant execute on function public.staff_website_registry_upsert_category(text, text, text, integer) to authenticated;
    grant execute on function public.staff_website_registry_review_request(uuid, text, text) to authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.platform_super_admin_grant(uuid, text, text) to service_role;
    grant execute on function public.platform_super_admin_revoke(uuid, text) to service_role;
    grant execute on function public.platform_current_super_admin() to service_role;
    grant execute on function app.is_platform_super_admin() to service_role;
    grant execute on function public.website_registry_require_admin() to service_role;
    grant execute on function public.business_website_is_host_allowed(uuid, text) to service_role;
    grant execute on function public.website_registry_record_usage(text, text, uuid, uuid) to service_role;
  end if;
end
$$;

revoke all on function public.platform_super_admin_grant(uuid, text, text) from public, anon, authenticated;
revoke all on function public.platform_super_admin_revoke(uuid, text) from public, anon, authenticated;
revoke all on function public.business_website_is_host_allowed(uuid, text) from public, anon, authenticated;
revoke all on function public.website_registry_require_admin() from public, anon, authenticated;
revoke all on function public.website_registry_record_usage(text, text, uuid, uuid) from public, anon, authenticated;
revoke all on function public.platform_current_super_admin() from public, anon;
revoke all on function public.staff_business_website_approve(uuid, text, timestamptz) from public, anon;
revoke all on function public.staff_business_website_revoke(uuid, text) from public, anon;
revoke all on function public.staff_organization_permission_grant(uuid, text, text) from public, anon;
revoke all on function public.staff_organization_permission_revoke(uuid, text, text) from public, anon;
revoke all on function public.staff_website_registry_list_platform_audit() from public, anon;
revoke all on function public.website_registry_require_business_member() from public, anon, authenticated;
