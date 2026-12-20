-- Decision #3: audited reasons for global registry status decisions.
-- Global approvals/suspensions/removals and hostname decisions must record
-- the acting Super Admin (auth user + role), website, action, timestamp and reason.

create or replace function public.website_registry_entry_audit()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_action text;
  v_metadata jsonb;
  v_reason text := nullif(btrim(coalesce(current_setting('app.website_registry_reason', true), '')), '');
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
    new.id,
    new.canonical_domain,
    v_action,
    case when app.current_staff_member_id() is not null or app.is_platform_super_admin() then 'staff' else 'system' end,
    app.current_staff_member_id(),
    nullif(app.claim_text('sub'), '')::uuid,
    case when app.is_platform_super_admin() then 'super_admin' else nullif(app.current_staff_role(), '') end,
    v_metadata,
    v_reason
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
  v_reason text := nullif(btrim(coalesce(current_setting('app.website_registry_reason', true), '')), '');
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
    actor_role, metadata, reason
  )
  values (
    new.entry_id,
    new.hostname,
    v_action,
    case when app.current_staff_member_id() is not null or app.is_platform_super_admin() then 'staff' else 'system' end,
    app.current_staff_member_id(),
    nullif(app.claim_text('sub'), '')::uuid,
    case when app.is_platform_super_admin() then 'super_admin' else nullif(app.current_staff_role(), '') end,
    jsonb_build_object(
      'old_status', v_old_status,
      'status', new.status,
      'https_verified', new.https_verified
    ),
    v_reason
  );
  return new;
end;
$$;

create or replace function public.staff_website_registry_set_entry_status_reasoned(
  p_entry_id uuid,
  p_status text,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_previous text := coalesce(current_setting('app.website_registry_reason', true), '');
  v_result jsonb;
begin
  perform public.website_registry_require_admin();
  if v_reason is null or length(v_reason) > 500 then
    raise exception 'website_registry_reason_required';
  end if;
  if p_status not in ('draft', 'in_review', 'approved', 'suspended', 'removed') then
    raise exception 'website_registry_status_invalid';
  end if;

  perform set_config('app.website_registry_reason', v_reason, true);
  begin
    v_result := public.staff_website_registry_set_entry_status(p_entry_id, p_status);
  exception
    when others then
      perform set_config('app.website_registry_reason', v_previous, true);
      raise;
  end;
  perform set_config('app.website_registry_reason', v_previous, true);
  return v_result;
end;
$$;

create or replace function public.staff_website_registry_set_hostname_status_reasoned(
  p_hostname_id uuid,
  p_status text,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_previous text := coalesce(current_setting('app.website_registry_reason', true), '');
  v_result jsonb;
begin
  perform public.website_registry_require_admin();
  if v_reason is null or length(v_reason) > 500 then
    raise exception 'website_registry_reason_required';
  end if;
  if p_status not in ('pending', 'approved', 'suspended', 'removed') then
    raise exception 'website_registry_status_invalid';
  end if;

  perform set_config('app.website_registry_reason', v_reason, true);
  begin
    v_result := public.staff_website_registry_set_hostname_status(p_hostname_id, p_status);
  exception
    when others then
      perform set_config('app.website_registry_reason', v_previous, true);
      raise;
  end;
  perform set_config('app.website_registry_reason', v_previous, true);
  return v_result;
end;
$$;

revoke all on function public.staff_website_registry_set_entry_status_reasoned(uuid, text, text) from public, anon;
revoke all on function public.staff_website_registry_set_hostname_status_reasoned(uuid, text, text) from public, anon;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.staff_website_registry_set_entry_status_reasoned(uuid, text, text) to authenticated;
    grant execute on function public.staff_website_registry_set_hostname_status_reasoned(uuid, text, text) to authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.staff_website_registry_set_entry_status_reasoned(uuid, text, text) to service_role;
    grant execute on function public.staff_website_registry_set_hostname_status_reasoned(uuid, text, text) to service_role;
  end if;
end
$$;
