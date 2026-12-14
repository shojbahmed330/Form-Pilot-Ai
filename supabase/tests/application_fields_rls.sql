-- Local rollback-only test for application field preparation and verification.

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
  v_app_id uuid;
  v_field jsonb;
  v_field_id uuid;
begin
  v_app := public.staff_create_application(
    '11111111-1111-4111-8111-111111111111',
    'University application',
    'Example University'
  );
  v_app_id := (v_app ->> 'application_id')::uuid;

  v_field := public.staff_set_application_field(v_app_id, 'full_name', 'Ada Lovelace');
  v_field_id := (v_field ->> 'field_id')::uuid;

  -- Operator cannot verify.
  begin
    perform public.staff_verify_application_field(v_field_id, 'verified');
    raise exception 'operator_verify_must_fail';
  exception
    when others then
      if sqlerrm not like '%reviewer_role_required%' then raise; end if;
  end;

  perform public.staff_submit_application_for_review(v_app_id);

  reset role;
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', '33333333-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'role', 'authenticated')::text,
    true
  );
  set local role authenticated;

  v_field := public.staff_verify_application_field(v_field_id, 'verified');
  if v_field ->> 'verification_status' <> 'verified' then
    raise exception 'reviewer verification failed';
  end if;

  if (select count(*) from public.application_fields where application_id = v_app_id) <> 1 then
    raise exception 'field count mismatch';
  end if;
end
$$;

reset role;
rollback;
