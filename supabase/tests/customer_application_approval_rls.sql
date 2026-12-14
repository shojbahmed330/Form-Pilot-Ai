-- Local rollback-only test for customer application approval.

begin;

insert into public.customer_identities (id, status)
values
  ('11111111-1111-4111-8111-111111111111', 'active'),
  ('22222222-2222-4222-8222-222222222222', 'active');

insert into public.applications (id, customer_id, title, destination_name, status)
values
  ('a1111111-1111-4111-8111-111111111111','11111111-1111-4111-8111-111111111111','Own app','Dest','awaiting_customer_approval'),
  ('a2222222-2222-4222-8222-222222222222','22222222-2222-4222-8222-222222222222','Other app','Dest','awaiting_customer_approval');

insert into public.application_snapshots (
  id, application_id, customer_id, snapshot_number, title, destination_name
)
values (
  '5a111111-1111-4111-8111-111111111111',
  'a1111111-1111-4111-8111-111111111111',
  '11111111-1111-4111-8111-111111111111',
  1,
  'Own app',
  'Dest'
);

insert into public.customer_auth_identities (customer_id, auth_user_id)
values ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'role', 'authenticated')::text,
  true
);

do $$
declare
  v_result jsonb;
begin
  v_result := public.customer_respond_application_approval(
    'a1111111-1111-4111-8111-111111111111',
    'approved',
    'Looks good'
  );
  if v_result ->> 'status' <> 'approved' then
    raise exception 'approval failed';
  end if;

  if (select count(*) from public.application_customer_approvals) <> 1 then
    raise exception 'customer approval row missing';
  end if;

  if not exists (
    select 1 from public.application_status_history
    where application_id = 'a1111111-1111-4111-8111-111111111111'
      and to_status = 'approved'
      and actor_type = 'customer'
  ) then
    raise exception 'customer history missing';
  end if;

  begin
    perform public.customer_respond_application_approval(
      'a2222222-2222-4222-8222-222222222222',
      'approved',
      'nope'
    );
    raise exception 'other_customer_must_fail';
  exception
    when others then
      if sqlerrm not like '%application_not_found%' then raise; end if;
  end;
end
$$;

reset role;
rollback;
