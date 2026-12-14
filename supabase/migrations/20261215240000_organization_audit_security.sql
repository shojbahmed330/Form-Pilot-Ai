-- Task 20 continuation: organization audit trail and Owner/Admin security &
-- retention settings. Audit rows are written only by trusted triggers/RPCs and
-- are immutable. Settings are server-validated; invitation limits are enforced
-- by staff_create_invitation.

create table public.organization_audit_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations (id) on delete restrict,
  actor_member_id uuid
    references public.organization_members (id) on delete set null,
  actor_type text not null default 'system'
    check (actor_type in ('staff', 'customer', 'system')),
  action text not null check (length(btrim(action)) > 0),
  target_type text not null check (length(btrim(target_type)) > 0),
  target_id text,
  metadata jsonb not null default '{}'::jsonb
    check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now()
);

comment on table public.organization_audit_events is
  'Append-only organization audit trail. Owner/Admin read own organization; writes occur only through trusted triggers/RPCs. Never store tokens or secrets in metadata.';

create index organization_audit_events_org_created_idx
  on public.organization_audit_events (organization_id, created_at desc);

create table public.organization_settings (
  organization_id uuid primary key
    references public.organizations (id) on delete cascade,
  invitations_enabled boolean not null default true,
  invitation_max_expiry_days integer not null default 30
    check (invitation_max_expiry_days between 1 and 30),
  audit_retention_days integer not null default 365
    check (audit_retention_days between 30 and 3650),
  updated_by_member_id uuid
    references public.organization_members (id) on delete set null,
  updated_at timestamptz not null default now()
);

comment on table public.organization_settings is
  'Organization security/retention preferences. Invitation settings are enforced by RPC. audit_retention_days is a stored policy preference; audited rows remain immutable and are not auto-purged yet.';

create trigger organization_settings_set_updated_at
before update on public.organization_settings
for each row execute function public.set_updated_at();

create or replace function public.organization_audit_events_reject_mutation()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
begin
  raise exception 'audit_event_immutable';
end;
$$;

create trigger organization_audit_events_immutable
before update or delete on public.organization_audit_events
for each row execute function public.organization_audit_events_reject_mutation();

create or replace function public.organization_audit_trigger()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_org uuid;
  v_actor uuid := app.current_staff_member_id();
  v_actor_type text := 'system';
  v_action text;
  v_target_type text;
  v_target_id text;
  v_metadata jsonb := '{}'::jsonb;
  v_tenant uuid;
  v_customer uuid;
begin
  if v_actor is not null then
    v_actor_type := 'staff';
  elsif app.current_customer_id() is not null then
    v_actor_type := 'customer';
  end if;

  if tg_table_name = 'organization_members' then
    v_target_type := 'organization_member';
    if tg_op = 'INSERT' then
      v_org := new.organization_id;
      v_target_id := new.id::text;
      v_action := 'member.added';
      v_metadata := jsonb_build_object('role', new.role, 'status', new.status);
    elsif tg_op = 'UPDATE' then
      v_org := new.organization_id;
      v_target_id := new.id::text;
      if old.role is distinct from new.role then
        v_action := 'member.role_changed';
        v_metadata := jsonb_build_object('old_role', old.role, 'new_role', new.role);
      elsif old.status is distinct from new.status then
        v_action := 'member.status_changed';
        v_metadata := jsonb_build_object('old_status', old.status, 'new_status', new.status);
      else
        return new;
      end if;
    else
      v_org := old.organization_id;
      v_target_id := old.id::text;
      v_action := 'member.deleted';
      v_metadata := jsonb_build_object('role', old.role, 'status', old.status);
    end if;

  elsif tg_table_name = 'organization_invitations' then
    v_target_type := 'organization_invitation';
    if tg_op = 'INSERT' then
      v_org := new.organization_id;
      v_target_id := new.id::text;
      v_action := 'invitation.created';
      v_metadata := jsonb_build_object('role', new.role, 'expires_at', new.expires_at);
    elsif tg_op = 'UPDATE' then
      if old.status is not distinct from new.status then
        return new;
      end if;
      v_org := new.organization_id;
      v_target_id := new.id::text;
      v_action := 'invitation.' || new.status;
      v_metadata := jsonb_build_object('old_status', old.status, 'new_status', new.status);
    else
      v_org := old.organization_id;
      v_target_id := old.id::text;
      v_action := 'invitation.deleted';
      v_metadata := jsonb_build_object('old_status', old.status);
    end if;

  elsif tg_table_name = 'customer_assignments' then
    v_target_type := 'customer_assignment';
    if tg_op = 'INSERT' then
      v_org := new.organization_id;
      v_target_id := new.id::text;
      v_action := 'assignment.created';
      v_metadata := jsonb_build_object(
        'customer_id', new.customer_id,
        'member_id', new.member_id,
        'assignment_role', new.assignment_role
      );
    elsif tg_op = 'DELETE' then
      v_org := old.organization_id;
      v_target_id := old.id::text;
      v_action := 'assignment.removed';
      v_metadata := jsonb_build_object(
        'customer_id', old.customer_id,
        'member_id', old.member_id,
        'assignment_role', old.assignment_role
      );
    else
      return new;
    end if;

  elsif tg_table_name = 'organizations' then
    v_target_type := 'organization';
    if tg_op = 'UPDATE' then
      if old.name is not distinct from new.name and old.slug is not distinct from new.slug then
        return new;
      end if;
      v_org := new.id;
      v_target_id := new.id::text;
      v_action := 'organization.updated';
      v_metadata := jsonb_build_object(
        'old_name', old.name,
        'new_name', new.name,
        'old_slug', old.slug,
        'new_slug', new.slug
      );
    else
      return new;
    end if;

  elsif tg_table_name = 'application_reviews' then
    if tg_op <> 'INSERT' then
      return new;
    end if;
    select a.tenant_id, a.customer_id
    into v_tenant, v_customer
    from public.applications a
    where a.id = new.application_id;
    if v_tenant is null then
      return new;
    end if;
    v_org := v_tenant;
    v_target_type := 'application';
    v_target_id := new.application_id::text;
    v_action := 'application.reviewed';
    v_metadata := jsonb_build_object(
      'review_id', new.id,
      'customer_id', v_customer,
      'decision', new.decision
    );

  elsif tg_table_name = 'application_customer_approvals' then
    if tg_op <> 'INSERT' then
      return new;
    end if;
    select a.tenant_id, a.customer_id
    into v_tenant, v_customer
    from public.applications a
    where a.id = new.application_id;
    if v_tenant is null then
      return new;
    end if;
    v_org := v_tenant;
    v_target_type := 'application';
    v_target_id := new.application_id::text;
    v_action := 'application.customer_responded';
    v_metadata := jsonb_build_object(
      'approval_id', new.id,
      'customer_id', v_customer,
      'decision', new.decision,
      'snapshot_id', new.snapshot_id
    );

  else
    return new;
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
    v_org,
    v_actor,
    v_actor_type,
    v_action,
    v_target_type,
    v_target_id,
    v_metadata
  );

  return new;
end;
$$;

create trigger organization_members_audit
after insert or update or delete on public.organization_members
for each row execute function public.organization_audit_trigger();

create trigger organization_invitations_audit
after insert or update or delete on public.organization_invitations
for each row execute function public.organization_audit_trigger();

create trigger customer_assignments_audit
after insert or delete on public.customer_assignments
for each row execute function public.organization_audit_trigger();

create trigger organizations_audit
after update on public.organizations
for each row execute function public.organization_audit_trigger();

create trigger application_reviews_audit
after insert on public.application_reviews
for each row execute function public.organization_audit_trigger();

create trigger application_customer_approvals_audit
after insert on public.application_customer_approvals
for each row execute function public.organization_audit_trigger();

alter table public.organization_audit_events enable row level security;
alter table public.organization_settings enable row level security;

create policy organization_audit_events_admin_select
on public.organization_audit_events
for select
to authenticated
using (
  app.current_staff_member_id() is not null
  and organization_id = app.current_staff_organization_id()
  and app.current_staff_role() in ('owner', 'admin')
);

create policy organization_settings_admin_select
on public.organization_settings
for select
to authenticated
using (
  app.current_staff_member_id() is not null
  and organization_id = app.current_staff_organization_id()
  and app.current_staff_role() in ('owner', 'admin')
);

create or replace function public.staff_update_organization_settings(
  p_invitations_enabled boolean,
  p_invitation_max_expiry_days integer,
  p_audit_retention_days integer
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_org uuid := public.staff_assert_admin();
  v_actor uuid := app.current_staff_member_id();
begin
  if p_invitations_enabled is null then
    raise exception 'settings_values_required';
  end if;

  if p_invitation_max_expiry_days is null
     or p_invitation_max_expiry_days < 1
     or p_invitation_max_expiry_days > 30 then
    raise exception 'invitation_expiry_invalid';
  end if;

  if p_audit_retention_days is null
     or p_audit_retention_days < 30
     or p_audit_retention_days > 3650 then
    raise exception 'audit_retention_invalid';
  end if;

  insert into public.organization_settings (
    organization_id,
    invitations_enabled,
    invitation_max_expiry_days,
    audit_retention_days,
    updated_by_member_id
  )
  values (
    v_org,
    p_invitations_enabled,
    p_invitation_max_expiry_days,
    p_audit_retention_days,
    v_actor
  )
  on conflict (organization_id) do update
    set invitations_enabled = excluded.invitations_enabled,
        invitation_max_expiry_days = excluded.invitation_max_expiry_days,
        audit_retention_days = excluded.audit_retention_days,
        updated_by_member_id = excluded.updated_by_member_id;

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
    v_org,
    v_actor,
    'staff',
    'security_settings.updated',
    'organization',
    v_org::text,
    jsonb_build_object(
      'invitations_enabled', p_invitations_enabled,
      'invitation_max_expiry_days', p_invitation_max_expiry_days,
      'audit_retention_days', p_audit_retention_days
    )
  );

  return jsonb_build_object(
    'organization_id', v_org,
    'invitations_enabled', p_invitations_enabled,
    'invitation_max_expiry_days', p_invitation_max_expiry_days,
    'audit_retention_days', p_audit_retention_days
  );
end;
$$;

create or replace function public.staff_create_invitation(
  p_email text,
  p_role text,
  p_expires_days integer default 7
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_org uuid := public.staff_assert_admin();
  v_actor_role text := app.current_staff_role();
  v_email text := lower(nullif(btrim(p_email), ''));
  v_token text;
  v_id uuid;
  v_expires_at timestamptz;
  v_invitations_enabled boolean := true;
  v_max_expiry_days integer := 30;
begin
  if v_email is null or position('@' in v_email) <= 1 then
    raise exception 'invitation_email_invalid';
  end if;

  if p_role not in ('owner', 'admin', 'operator', 'reviewer') then
    raise exception 'invalid_staff_role';
  end if;

  if v_actor_role = 'admin' and p_role = 'owner' then
    raise exception 'admin_cannot_manage_owner';
  end if;

  select s.invitations_enabled, s.invitation_max_expiry_days
  into v_invitations_enabled, v_max_expiry_days
  from public.organization_settings s
  where s.organization_id = v_org;

  if not found then
    v_invitations_enabled := true;
    v_max_expiry_days := 30;
  end if;

  if not v_invitations_enabled then
    raise exception 'invitations_disabled';
  end if;

  if p_expires_days is null or p_expires_days < 1 or p_expires_days > 30 then
    raise exception 'invitation_expiry_invalid';
  end if;

  if p_expires_days > v_max_expiry_days then
    raise exception 'invitation_expiry_exceeds_max';
  end if;

  v_expires_at := now() + make_interval(days => p_expires_days);
  v_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');

  insert into public.organization_invitations (
    organization_id,
    email,
    role,
    status,
    token_hash,
    invited_by_member_id,
    expires_at
  )
  values (
    v_org,
    v_email,
    p_role,
    'pending',
    encode(sha256(convert_to(v_token, 'UTF8')), 'hex'),
    app.current_staff_member_id(),
    v_expires_at
  )
  returning id into v_id;

  return jsonb_build_object(
    'invitation_id', v_id,
    'email', v_email,
    'role', p_role,
    'expires_at', v_expires_at,
    'token', v_token
  );
end;
$$;

revoke all on function public.organization_audit_events_reject_mutation() from public;
revoke all on function public.organization_audit_trigger() from public;
revoke all on function public.staff_update_organization_settings(boolean, integer, integer) from public;
revoke all on function public.staff_create_invitation(text, text, integer) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant select on public.organization_audit_events to authenticated;
    grant select on public.organization_settings to authenticated;
    grant execute on function public.staff_update_organization_settings(boolean, integer, integer) to authenticated;
    grant execute on function public.staff_create_invitation(text, text, integer) to authenticated;
  end if;
end
$$;
