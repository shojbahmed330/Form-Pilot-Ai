-- Local rollback-only test for staff management RPCs.

begin;

insert into public.organizations (id, name, slug)
values ('aaaaaaaa-1111-4111-8111-111111111111', 'Alpha Agency', 'alpha');

insert into public.organization_members (
  id, organization_id, auth_user_id, display_name, role, status
)
values
  (
    'eeeeeeee-1111-4111-8111-111111111111',
    'aaaaaaaa-1111-4111-8111-111111111111',
    '11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'Owner',
    'owner',
    'active'
  ),
  (
    'eeeeeeee-2222-4222-8222-222222222222',
    'aaaaaaaa-1111-4111-8111-111111111111',
    '22222222-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'Admin',
    'admin',
    'active'
  ),
  (
    'eeeeeeee-3333-4333-8333-333333333333',
    'aaaaaaaa-1111-4111-8111-111111111111',
    '33333333-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'Operator',
    'operator',
    'active'
  );

set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'role', 'authenticated')::text,
  true
);

do $$
declare
  v_result jsonb;
begin
  v_result := public.staff_update_member_role(
    'eeeeeeee-3333-4333-8333-333333333333',
    'reviewer'
  );
  if v_result ->> 'role' <> 'reviewer' then
    raise exception 'role update failed';
  end if;

  v_result := public.staff_update_organization('Alpha Updated', 'alpha-updated');
  if v_result ->> 'slug' <> 'alpha-updated' then
    raise exception 'organization update failed';
  end if;

  begin
    perform public.staff_remove_member('eeeeeeee-1111-4111-8111-111111111111');
    raise exception 'self_remove_must_fail';
  exception
    when others then
      if sqlerrm not like '%cannot_remove_self%' then raise; end if;
  end;

  begin
    perform public.staff_update_member_role(
      'eeeeeeee-1111-4111-8111-111111111111',
      'admin'
    );
    raise exception 'last_owner_must_fail';
  exception
    when others then
      if sqlerrm not like '%cannot_demote_self%' then raise; end if;
  end;
end
$$;

reset role;

-- Admin cannot manage owner or promote to owner.
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '22222222-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'role', 'authenticated')::text,
  true
);

do $$
begin
  begin
    perform public.staff_remove_member('eeeeeeee-1111-4111-8111-111111111111');
    raise exception 'admin_owner_remove_must_fail';
  exception
    when others then
      if sqlerrm not like '%admin_cannot_manage_owner%' then raise; end if;
  end;

  begin
    perform public.staff_update_member_role(
      'eeeeeeee-3333-4333-8333-333333333333',
      'owner'
    );
    raise exception 'admin_owner_promote_must_fail';
  exception
    when others then
      if sqlerrm not like '%admin_cannot_manage_owner%' then raise; end if;
  end;
end
$$;

reset role;

-- Operator cannot manage staff.
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '33333333-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'role', 'authenticated')::text,
  true
);

do $$
begin
  begin
    perform public.staff_update_organization('Nope', 'nope');
    raise exception 'operator_must_fail';
  exception
    when others then
      if sqlerrm not like '%staff_admin_required%' then raise; end if;
  end;
end
$$;

reset role;
rollback;
