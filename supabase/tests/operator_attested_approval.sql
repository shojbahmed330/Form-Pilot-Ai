-- Local rollback-only test for operator-attested customer approval.

begin;

insert into public.customer_identities (id, status)
values ('91011111-1111-4111-8111-111111111111', 'active');

insert into public.organizations (id, name, slug)
values ('91012222-2222-4222-8222-222222222222', 'Approval Agency', 'approval-agency');

insert into public.organization_members (
  id, organization_id, auth_user_id, display_name, role, status
)
values
  (
    '91013333-3333-4333-8333-333333333333',
    '91012222-2222-4222-8222-222222222222',
    '91017777-7777-4777-8777-777777777771',
    'Operator One',
    'operator',
    'active'
  ),
  (
    '91014444-4444-4444-8444-444444444444',
    '91012222-2222-4222-8222-222222222222',
    '91017777-7777-4777-8777-777777777772',
    'Reviewer One',
    'reviewer',
    'active'
  );

insert into public.customer_assignments (
  id, organization_id, customer_id, member_id, assignment_role
)
values (
  '91015555-5555-4555-8555-555555555555',
  '91012222-2222-4222-8222-222222222222',
  '91011111-1111-4111-8111-111111111111',
  '91013333-3333-4333-8333-333333333333',
  'operator'
);

insert into public.applications (
  id, customer_id, tenant_id, title, destination_name, status
)
values (
  '91016666-6666-4666-8666-666666666666',
  '91011111-1111-4111-8111-111111111111',
  '91012222-2222-4222-8222-222222222222',
  'Assisted Approval App',
  'Example University',
  'awaiting_customer_approval'
);

insert into public.application_snapshots (
  id, application_id, customer_id, snapshot_number, title, destination_name
)
values (
  '91018888-8888-4888-8888-888888888888',
  '91016666-6666-4666-8666-666666666666',
  '91011111-1111-4111-8111-111111111111',
  1,
  'Assisted Approval App',
  'Example University'
);

set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', '91017777-7777-4777-8777-777777777771',
    'role', 'authenticated'
  )::text,
  true
);

do $$
declare
  v_result jsonb;
begin
  v_result := public.staff_record_assisted_customer_approval(
    '91016666-6666-4666-8666-666666666666',
    'Customer reviewed on operator screen and approved'
  );

  if not coalesce((v_result ->> 'status') = 'approved', false)
     or v_result ->> 'approval_method' <> 'operator_attested'
     or v_result ->> 'snapshot_id' <> '91018888-8888-4888-8888-888888888888' then
    raise exception 'assisted approval returned unexpected payload: %', v_result;
  end if;

  if not exists (
    select 1
    from public.application_customer_approvals
    where id = (v_result ->> 'approval_id')::uuid
      and application_id = '91016666-6666-4666-8666-666666666666'
      and decision = 'approved'
      and snapshot_id = '91018888-8888-4888-8888-888888888888'
      and approval_method = 'operator_attested'
      and recorded_by_member_id = '91013333-3333-4333-8333-333333333333'
  ) then
    raise exception 'operator-attested approval row missing required fields';
  end if;

  if (
    select status from public.applications
    where id = '91016666-6666-4666-8666-666666666666'
  ) <> 'approved' then
    raise exception 'application did not move to approved';
  end if;

  if not exists (
    select 1
    from public.application_status_history
    where application_id = '91016666-6666-4666-8666-666666666666'
      and to_status = 'approved'
      and actor_type = 'staff'
      and note = 'Customer approved (operator-attested)'
  ) then
    raise exception 'status history missing operator-attested approval entry';
  end if;

  begin
    perform public.staff_record_assisted_customer_approval(
      '91016666-6666-4666-8666-666666666666',
      'Duplicate'
    );
    raise exception 'second assisted approval must fail';
  exception
    when others then
      if sqlerrm not like '%application_not_awaiting_customer_approval%' then raise; end if;
  end;
end
$$;

reset role;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', '91017777-7777-4777-8777-777777777772',
    'role', 'authenticated'
  )::text,
  true
);

do $$
begin
  if has_function_privilege(
    'anon',
    'public.staff_record_assisted_customer_approval(uuid, text)',
    'EXECUTE'
  ) then
    raise exception 'anon must not execute assisted approval RPC';
  end if;
end
$$;

reset role;
rollback;
