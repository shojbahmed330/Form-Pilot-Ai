-- Local rollback-only test for organization audit events and security/retention settings.

begin;

insert into public.organizations (id, name, slug)
values ('aaaaaaaa-6666-4666-8666-666666666666', 'Audit Org', 'audit-org');

insert into public.organization_members (
  id, organization_id, auth_user_id, display_name, role, status
)
values
  ('eeeeeeee-6666-4666-8666-666666666661','aaaaaaaa-6666-4666-8666-666666666666','66666666-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Owner','owner','active'),
  ('eeeeeeee-6666-4666-8666-666666666662','aaaaaaaa-6666-4666-8666-666666666666','66666666-bbbb-4bbb-8bbb-bbbbbbbbbbbb','Admin','admin','active'),
  ('eeeeeeee-6666-4666-8666-666666666663','aaaaaaaa-6666-4666-8666-666666666666','66666666-cccc-4ccc-8ccc-cccccccccccc','Operator','operator','active');

insert into public.customer_identities (id, status)
values ('66661111-1111-4111-8111-111111111111', 'active');

-- Fixture inserts above must already be recorded in the immutable audit trail.
do $$
begin
  if (select count(*) from public.organization_audit_events where action = 'member.added') < 3 then
    raise exception 'member audit events missing';
  end if;
end
$$;

set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '66666666-cccc-4ccc-8ccc-cccccccccccc', 'role', 'authenticated')::text,
  true
);

do $$
begin
  -- Operator cannot read audit events or settings.
  if exists (select 1 from public.organization_audit_events) then
    raise exception 'operator must not read audit events';
  end if;
  if exists (select 1 from public.organization_settings) then
    raise exception 'operator must not read security settings';
  end if;

  begin
    perform public.staff_update_organization_settings(true, 14, 365);
    raise exception 'operator_settings_update_must_fail';
  exception
    when others then
      if sqlerrm not like '%staff_admin_required%' then raise; end if;
  end;
end
$$;

reset role;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '66666666-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'role', 'authenticated')::text,
  true
);
set local role authenticated;

do $$
declare
  v_result jsonb;
begin
  if not exists (
    select 1 from public.organization_audit_events where action = 'member.added'
  ) then
    raise exception 'owner could not read audit events';
  end if;

  v_result := public.staff_update_organization_settings(true, 5, 180);
  if (v_result ->> 'invitation_max_expiry_days')::integer <> 5 then
    raise exception 'settings update failed';
  end if;

  if not exists (
    select 1 from public.organization_settings
    where organization_id = 'aaaaaaaa-6666-4666-8666-666666666666'
      and invitations_enabled = true
      and invitation_max_expiry_days = 5
      and audit_retention_days = 180
  ) then
    raise exception 'settings row missing';
  end if;

  if not exists (
    select 1 from public.organization_audit_events
    where action = 'security_settings.updated'
  ) then
    raise exception 'settings audit event missing';
  end if;

  -- Exceeding configured max expiry fails.
  begin
    perform public.staff_create_invitation('first@example.test', 'reviewer', 7);
    raise exception 'expiry_over_max_must_fail';
  exception
    when others then
      if sqlerrm not like '%invitation_expiry_exceeds_max%' then raise; end if;
  end;

  perform public.staff_create_invitation('allowed@example.test', 'reviewer', 5);

  if not exists (
    select 1 from public.organization_audit_events
    where action = 'invitation.created'
  ) then
    raise exception 'invitation audit event missing';
  end if;

  -- Disabling invitations blocks creation immediately.
  perform public.staff_update_organization_settings(false, 5, 180);
  begin
    perform public.staff_create_invitation('blocked@example.test', 'reviewer', 5);
    raise exception 'disabled_invitations_must_fail';
  exception
    when others then
      if sqlerrm not like '%invitations_disabled%' then raise; end if;
  end;
end
$$;

reset role;

-- Invalid setting values are rejected.
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '66666666-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'role', 'authenticated')::text,
  true
);
set local role authenticated;
do $$
begin
  begin
    perform public.staff_update_organization_settings(true, 0, 365);
    raise exception 'zero_expiry_must_fail';
  exception
    when others then
      if sqlerrm not like '%invitation_expiry_invalid%' then raise; end if;
  end;

  begin
    perform public.staff_update_organization_settings(true, 14, 5);
    raise exception 'short_audit_retention_must_fail';
  exception
    when others then
      if sqlerrm not like '%audit_retention_invalid%' then raise; end if;
  end;
end
$$;
reset role;

-- Audit rows are immutable even for privileged roles.
do $$
begin
  begin
    update public.organization_audit_events set action = 'tampered';
    raise exception 'audit_update_must_fail';
  exception
    when others then
      if sqlerrm not like '%audit_event_immutable%' then raise; end if;
  end;

  begin
    delete from public.organization_audit_events;
    raise exception 'audit_delete_must_fail';
  exception
    when others then
      if sqlerrm not like '%audit_event_immutable%' then raise; end if;
  end;
end
$$;

rollback;
