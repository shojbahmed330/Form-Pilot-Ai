-- Local rollback-only test for customer_activity view RLS scoping.

begin;

insert into public.customer_identities (id, status)
values
  ('11111111-1111-4111-8111-111111111111', 'active'),
  ('22222222-2222-4222-8222-222222222222', 'active');

insert into public.customer_auth_identities (customer_id, auth_user_id)
values ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

insert into public.applications (id, customer_id, title, destination_name, status)
values
  ('a1111111-1111-4111-8111-111111111111','11111111-1111-4111-8111-111111111111','Own app','Dest','draft'),
  ('a2222222-2222-4222-8222-222222222222','22222222-2222-4222-8222-222222222222','Other app','Dest','draft');

insert into public.application_status_history (id, application_id, customer_id, to_status, actor_type)
values
  ('b1111111-1111-4111-8111-111111111111','a1111111-1111-4111-8111-111111111111','11111111-1111-4111-8111-111111111111','draft','staff'),
  ('b2222222-2222-4222-8222-222222222222','a2222222-2222-4222-8222-222222222222','22222222-2222-4222-8222-222222222222','draft','staff');

set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'role', 'authenticated')::text,
  true
);

do $$
begin
  if (select count(*) from public.customer_activity) <> 1 then
    raise exception 'customer must see only own activity';
  end if;

  if exists (
    select 1 from public.customer_activity
    where source_id = 'b2222222-2222-4222-8222-222222222222'
  ) then
    raise exception 'other customer activity leaked';
  end if;
end
$$;

reset role;
rollback;
