-- Local rollback-only test for staff invitation and assignment RPCs.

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
    'Operator',
    'operator',
    'active'
  );

insert into public.customer_identities (id, status)
values ('11111111-1111-4111-8111-111111111111', 'active');

set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'role', 'authenticated')::text,
  true
);

do $$
declare
  v_inv jsonb;
  v_token text;
  v_assign jsonb;
begin
  v_inv := public.staff_create_invitation('new-staff@example.test', 'reviewer', 7);
  v_token := v_inv ->> 'token';
  if v_inv ->> 'role' <> 'reviewer' or length(v_token) < 32 then
    raise exception 'invitation create failed';
  end if;

  v_assign := public.staff_create_assignment(
    '11111111-1111-4111-8111-111111111111',
    'eeeeeeee-2222-4222-8222-222222222222',
    'operator'
  );
  if v_assign ->> 'assignment_id' is null then
    raise exception 'assignment create failed';
  end if;

  v_assign := public.staff_remove_assignment((v_assign ->> 'assignment_id')::uuid);
  if (v_assign ->> 'removed')::boolean is not true then
    raise exception 'assignment remove failed';
  end if;

  -- Accept invitation as a new auth subject with matching email claim.
  reset role;
  perform set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', '33333333-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      'email', 'new-staff@example.test',
      'role', 'authenticated'
    )::text,
    true
  );
  set local role authenticated;

  v_assign := public.staff_accept_invitation(v_token);
  if v_assign ->> 'role' <> 'reviewer' then
    raise exception 'invitation accept failed';
  end if;
end
$$;

reset role;

-- Operator cannot create invitations.
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '22222222-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'role', 'authenticated')::text,
  true
);

do $$
begin
  begin
    perform public.staff_create_invitation('x@example.test', 'reviewer', 7);
    raise exception 'operator_invite_must_fail';
  exception
    when others then
      if sqlerrm not like '%staff_admin_required%' then raise; end if;
  end;
end
$$;

reset role;
rollback;
