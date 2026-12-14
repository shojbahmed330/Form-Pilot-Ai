-- Local rollback-only test for customer notifications, trigger creation, and read RPCs.

begin;

insert into public.organizations (id, name, slug)
values ('aaaaaaaa-5555-4555-8555-555555555555', 'Notification Org', 'notification-org');

insert into public.organization_members (
  id, organization_id, auth_user_id, display_name, role, status
)
values
  ('eeeeeeee-5555-4555-8555-555555555551','aaaaaaaa-5555-4555-8555-555555555555','55555555-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Owner','owner','active'),
  ('eeeeeeee-5555-4555-8555-555555555552','aaaaaaaa-5555-4555-8555-555555555555','55555555-bbbb-4bbb-8bbb-bbbbbbbbbbbb','Operator','operator','active'),
  ('eeeeeeee-5555-4555-8555-555555555553','aaaaaaaa-5555-4555-8555-555555555555','55555555-cccc-4ccc-8ccc-cccccccccccc','Reviewer','reviewer','active');

insert into public.customer_identities (id, status)
values
  ('55551111-1111-4111-8111-111111111111', 'active'),
  ('55552222-2222-4222-8222-222222222222', 'active');

insert into public.customer_auth_identities (customer_id, auth_user_id)
values
  ('55551111-1111-4111-8111-111111111111', '55555555-dddd-4ddd-8ddd-dddddddddddd'),
  ('55552222-2222-4222-8222-222222222222', '55555555-eeee-4eee-8eee-eeeeeeeeeeee');

insert into public.customer_assignments (
  id, organization_id, customer_id, member_id, assignment_role
)
values
  ('5555f111-1111-4111-8111-111111111111','aaaaaaaa-5555-4555-8555-555555555555','55551111-1111-4111-8111-111111111111','eeeeeeee-5555-4555-8555-555555555552','operator'),
  ('5555f222-2222-4222-8222-222222222222','aaaaaaaa-5555-4555-8555-555555555555','55551111-1111-4111-8111-111111111111','eeeeeeee-5555-4555-8555-555555555553','reviewer');

-- An unrelated customer notification to verify tenant/customer scoping.
insert into public.customer_notifications (id, customer_id, kind, title, body)
values (
  '5555b222-2222-4222-8222-222222222222',
  '55552222-2222-4222-8222-222222222222',
  'account',
  'Other customer notice',
  'Not yours'
);

set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '55555555-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'role', 'authenticated')::text,
  true
);

do $$
declare
  v_app jsonb;
  v_id uuid;
begin
  v_app := public.staff_create_application(
    '55551111-1111-4111-8111-111111111111',
    'Certificates',
    'Example Authority'
  );
  v_id := (v_app ->> 'application_id')::uuid;

  if exists (
    select 1 from public.customer_notifications
    where source_id = v_id
  ) then
    raise exception 'draft should not create a notification';
  end if;

  perform public.staff_submit_application_for_review(v_id);

  reset role;
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', '55555555-cccc-4ccc-8ccc-cccccccccccc', 'role', 'authenticated')::text,
    true
  );
  set local role authenticated;

  perform public.staff_record_application_review(v_id, 'approved', 'Verified');
end
$$;

reset role;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '55555555-dddd-4ddd-8ddd-dddddddddddd', 'role', 'authenticated')::text,
  true
);
set local role authenticated;

do $$
declare
  v_result jsonb;
  v_notification_id uuid;
begin
  if (
    select count(*)
    from public.customer_notifications
    where kind = 'application_status'
      and title = 'Application ready for your approval'
      and read_at is null
  ) <> 1 then
    raise exception 'customer approval notification missing';
  end if;

  if exists (
    select 1 from public.customer_notifications
    where title = 'Other customer notice'
  ) then
    raise exception 'other customer notification leaked';
  end if;

  select id into v_notification_id
  from public.customer_notifications
  where kind = 'application_status';

  v_result := public.customer_mark_notification_read(v_notification_id);
  if (v_result ->> 'read')::boolean is not true then
    raise exception 'mark notification read failed';
  end if;

  if not exists (
    select 1 from public.customer_notifications
    where id = v_notification_id and read_at is not null
  ) then
    raise exception 'read_at was not set';
  end if;

  v_result := public.customer_mark_all_notifications_read();
  if (v_result ->> 'marked_read')::integer <> 0 then
    raise exception 'mark all should report zero newly read';
  end if;

  -- Another customer's notification cannot be marked read by id.
  begin
    perform public.customer_mark_notification_read(
      '5555b222-2222-4222-8222-222222222222'
    );
    raise exception 'other_customer_notification_must_fail';
  exception
    when others then
      if sqlerrm not like '%notification_not_found%' then raise; end if;
  end;
end
$$;

reset role;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '55555555-eeee-4eee-8eee-eeeeeeeeeeee', 'role', 'authenticated')::text,
  true
);
set local role authenticated;

do $$
begin
  if (select count(*) from public.customer_notifications) <> 1 then
    raise exception 'second customer should only see own notification';
  end if;
end
$$;

reset role;
rollback;
