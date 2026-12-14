-- Local rollback-only RLS test for customer applications/status history.

begin;

insert into public.customer_identities (id, status)
values
  ('11111111-1111-4111-8111-111111111111', 'active'),
  ('22222222-2222-4222-8222-222222222222', 'active');

insert into public.applications (
  id, customer_id, title, destination_name, status
)
values
  (
    'a1111111-1111-4111-8111-111111111111',
    '11111111-1111-4111-8111-111111111111',
    'Own application',
    'Example University',
    'in_preparation'
  ),
  (
    'a2222222-2222-4222-8222-222222222222',
    '22222222-2222-4222-8222-222222222222',
    'Other application',
    'Other Destination',
    'draft'
  );

insert into public.application_status_history (
  id, application_id, customer_id, from_status, to_status, note, actor_type
)
values
  (
    'b1111111-1111-4111-8111-111111111111',
    'a1111111-1111-4111-8111-111111111111',
    '11111111-1111-4111-8111-111111111111',
    null,
    'draft',
    'Created',
    'staff'
  ),
  (
    'b2222222-2222-4222-8222-222222222222',
    'a2222222-2222-4222-8222-222222222222',
    '22222222-2222-4222-8222-222222222222',
    null,
    'draft',
    'Created',
    'staff'
  );

set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'role', 'authenticated'
  )::text,
  true
);

-- Map the auth subject to customer 111 using the deletion/mapping table.
reset role;
insert into public.customer_auth_identities (customer_id, auth_user_id)
values ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
set local role authenticated;

do $$
begin
  if app.current_customer_id() <> '11111111-1111-4111-8111-111111111111'::uuid then
    raise exception 'Auth subject did not resolve to the mapped customer';
  end if;

  if (select count(*) from public.applications) <> 1 then
    raise exception 'Customer must see only their own application';
  end if;

  if not exists (
    select 1 from public.applications
    where id = 'a1111111-1111-4111-8111-111111111111'
  ) then
    raise exception 'Customer must see their own application';
  end if;

  if exists (
    select 1 from public.applications
    where id = 'a2222222-2222-4222-8222-222222222222'
  ) then
    raise exception 'Customer must not see another application';
  end if;

  if (select count(*) from public.application_status_history) <> 1 then
    raise exception 'Customer must see only their own status history';
  end if;
end
$$;

reset role;
rollback;
