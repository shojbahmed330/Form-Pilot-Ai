-- Local rollback-only test for staff application workflow.

begin;

insert into public.organizations (id, name, slug)
values ('aaaaaaaa-1111-4111-8111-111111111111', 'Alpha Agency', 'alpha');

insert into public.organization_members (
  id, organization_id, auth_user_id, display_name, role, status
)
values
  ('eeeeeeee-1111-4111-8111-111111111111','aaaaaaaa-1111-4111-8111-111111111111','11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Owner','owner','active'),
  ('eeeeeeee-2222-4222-8222-222222222222','aaaaaaaa-1111-4111-8111-111111111111','22222222-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Operator','operator','active'),
  ('eeeeeeee-3333-4333-8333-333333333333','aaaaaaaa-1111-4111-8111-111111111111','33333333-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Reviewer','reviewer','active');

insert into public.customer_identities (id, status)
values ('11111111-1111-4111-8111-111111111111', 'active');

insert into public.customer_assignments (
  id, organization_id, customer_id, member_id, assignment_role
)
values
  ('f1111111-1111-4111-8111-111111111111','aaaaaaaa-1111-4111-8111-111111111111','11111111-1111-4111-8111-111111111111','eeeeeeee-2222-4222-8222-222222222222','operator'),
  ('f2222222-2222-4222-8222-222222222222','aaaaaaaa-1111-4111-8111-111111111111','11111111-1111-4111-8111-111111111111','eeeeeeee-3333-4333-8333-333333333333','reviewer');

set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '22222222-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'role', 'authenticated')::text,
  true
);

do $$
declare
  v_app jsonb;
  v_id uuid;
begin
  v_app := public.staff_create_application(
    '11111111-1111-4111-8111-111111111111',
    'University application',
    'Example University'
  );
  v_id := (v_app ->> 'application_id')::uuid;

  v_app := public.staff_submit_application_for_review(v_id);
  if v_app ->> 'status' <> 'awaiting_internal_review' then
    raise exception 'submit for review failed';
  end if;

  -- Operator cannot record internal review.
  begin
    perform public.staff_record_application_review(v_id, 'approved', 'ok');
    raise exception 'operator_review_must_fail';
  exception
    when others then
      if sqlerrm not like '%reviewer_role_required%' then raise; end if;
  end;

  -- Reviewer approves the assigned application.
  reset role;
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', '33333333-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'role', 'authenticated')::text,
    true
  );
  set local role authenticated;

  v_app := public.staff_record_application_review(v_id, 'approved', 'Looks good');
  if v_app ->> 'status' <> 'awaiting_customer_approval' then
    raise exception 'reviewer approval failed';
  end if;

  if (select count(*) from public.application_status_history where application_id = v_id) <> 3 then
    raise exception 'history rows missing';
  end if;

  if (select count(*) from public.application_reviews where application_id = v_id) <> 1 then
    raise exception 'review row missing';
  end if;
end
$$;

reset role;
rollback;
