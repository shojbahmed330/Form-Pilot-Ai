-- Local rollback-only test for immutable application snapshots and approval binding.

begin;

insert into public.organizations (id, name, slug)
values ('aaaaaaaa-4444-4444-8444-444444444444', 'Snapshot Org', 'snapshot-org');

insert into public.organization_members (
  id, organization_id, auth_user_id, display_name, role, status
)
values
  ('eeeeeeee-4444-4444-8444-444444444441','aaaaaaaa-4444-4444-8444-444444444444','44444444-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Owner','owner','active'),
  ('eeeeeeee-4444-4444-8444-444444444442','aaaaaaaa-4444-4444-8444-444444444444','44444444-bbbb-4bbb-8bbb-bbbbbbbbbbbb','Operator','operator','active'),
  ('eeeeeeee-4444-4444-8444-444444444443','aaaaaaaa-4444-4444-8444-444444444444','44444444-cccc-4ccc-8ccc-cccccccccccc','Reviewer','reviewer','active');

insert into public.customer_identities (id, status)
values
  ('44441111-1111-4111-8111-111111111111', 'active'),
  ('44442222-2222-4222-8222-222222222222', 'active');

insert into public.customer_auth_identities (customer_id, auth_user_id)
values ('44441111-1111-4111-8111-111111111111', '44444444-dddd-4ddd-8ddd-dddddddddddd');

insert into public.customer_assignments (
  id, organization_id, customer_id, member_id, assignment_role
)
values
  ('4444f111-1111-4111-8111-111111111111','aaaaaaaa-4444-4444-8444-444444444444','44441111-1111-4111-8111-111111111111','eeeeeeee-4444-4444-8444-444444444442','operator'),
  ('4444f222-2222-4222-8222-222222222222','aaaaaaaa-4444-4444-8444-444444444444','44441111-1111-4111-8111-111111111111','eeeeeeee-4444-4444-8444-444444444443','reviewer');

-- An application awaiting customer approval but without any snapshot must not be approvable.
insert into public.applications (id, customer_id, tenant_id, title, destination_name, status)
values (
  '4444a222-2222-4222-8222-222222222222',
  '44441111-1111-4111-8111-111111111111',
  'aaaaaaaa-4444-4444-8444-444444444444',
  'Unsnapshotted app',
  'Example',
  'awaiting_customer_approval'
);

set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '44444444-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'role', 'authenticated')::text,
  true
);

do $$
declare
  v_app jsonb;
  v_id uuid;
begin
  v_app := public.staff_create_application(
    '44441111-1111-4111-8111-111111111111',
    'Universities',
    'Example University'
  );
  v_id := (v_app ->> 'application_id')::uuid;

  perform public.staff_set_application_field(v_id, 'full_name', 'Ada Applicant');
  perform public.staff_set_application_field(v_id, 'email', 'ada@example.test');
  perform public.staff_submit_application_for_review(v_id);

  reset role;
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', '44444444-cccc-4ccc-8ccc-cccccccccccc', 'role', 'authenticated')::text,
    true
  );
  set local role authenticated;

  v_app := public.staff_record_application_review(v_id, 'approved', 'Verified');
  if v_app ->> 'status' <> 'awaiting_customer_approval' then
    raise exception 'reviewer approval failed';
  end if;
  if nullif(v_app ->> 'snapshot_id', '') is null then
    raise exception 'snapshot_id missing from review result';
  end if;

  if (
    select count(*)
    from public.application_snapshots
    where application_id = v_id
      and snapshot_number = 1
      and title = 'Universities'
      and destination_name = 'Example University'
      and jsonb_array_length(fields) = 2
  ) <> 1 then
    raise exception 'snapshot row missing or incomplete';
  end if;

  -- Customer with an account approves and the approval is bound to the snapshot.
  reset role;
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', '44444444-dddd-4ddd-8ddd-dddddddddddd', 'role', 'authenticated')::text,
    true
  );
  set local role authenticated;

  -- Approval without a snapshot must fail.
  begin
    perform public.customer_respond_application_approval(
      '4444a222-2222-4222-8222-222222222222',
      'approved',
      'No snapshot'
    );
    raise exception 'missing_snapshot_must_fail';
  exception
    when others then
      if sqlerrm not like '%application_snapshot_required%' then raise; end if;
  end;

  v_app := public.customer_respond_application_approval(v_id, 'approved', 'Looks good');
  if v_app ->> 'status' <> 'approved' then
    raise exception 'customer approval failed';
  end if;

  if (
    select count(*)
    from public.application_customer_approvals
    where application_id = v_id
      and snapshot_id = (v_app ->> 'snapshot_id')::uuid
  ) <> 1 then
    raise exception 'approval not bound to snapshot';
  end if;

  if (select count(*) from public.application_snapshots where application_id = v_id) <> 1 then
    raise exception 'customer visible snapshot count wrong';
  end if;
end
$$;

-- Snapshot rows are immutable even for privileged roles.
reset role;
do $$
begin
  begin
    update public.application_snapshots
    set title = 'Tampered'
    where application_id = (
      select id from public.applications where title = 'Universities' limit 1
    );
    raise exception 'snapshot_update_must_fail';
  exception
    when others then
      if sqlerrm not like '%application_snapshot_immutable%' then raise; end if;
  end;

  begin
    delete from public.application_snapshots
    where application_id = (
      select id from public.applications where title = 'Universities' limit 1
    );
    raise exception 'snapshot_delete_must_fail';
  exception
    when others then
      if sqlerrm not like '%application_snapshot_immutable%' then raise; end if;
  end;
end
$$;

-- Another customer must not see the snapshot or approval rows.
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '44444444-eeee-4eee-8eee-eeeeeeeeeeee', 'role', 'authenticated')::text,
  true
);
do $$
begin
  if exists (select 1 from public.application_snapshots) then
    raise exception 'snapshot leaked to unrelated authenticated user';
  end if;
end
$$;

reset role;
rollback;
