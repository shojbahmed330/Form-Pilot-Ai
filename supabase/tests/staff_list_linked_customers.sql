-- Local rollback-only test for staff_list_linked_customers RPC.

begin;

insert into public.customer_identities (id, status)
values
  ('a1111111-1111-4111-8111-111111111111', 'active'),
  ('a2222222-2222-4222-8222-222222222222', 'active');

insert into public.organizations (id, name, slug)
values
  ('b1111111-1111-4111-8111-111111111111', 'List Org', 'list-org'),
  ('b2222222-2222-4222-8222-222222222222', 'Other Org', 'other-org');

insert into public.shops (id, organization_id, name, status)
values
  ('c1111111-1111-4111-8111-111111111111', 'b1111111-1111-4111-8111-111111111111', 'Main Branch', 'active'),
  ('c2222222-2222-4222-8222-222222222222', 'b2222222-2222-4222-8222-222222222222', 'Other Branch', 'active');

insert into public.organization_members (
  id, organization_id, auth_user_id, display_name, role, status
)
values
  ('d1111111-1111-4111-8111-111111111111', 'b1111111-1111-4111-8111-111111111111', 'e1111111-1111-4111-8111-111111111111', 'Owner One', 'owner', 'active'),
  ('d2222222-2222-4222-8222-222222222222', 'b1111111-1111-4111-8111-111111111111', 'e2222222-2222-4222-8222-222222222222', 'Operator One', 'operator', 'active'),
  ('d3333333-3333-4333-8333-333333333333', 'b1111111-1111-4111-8111-111111111111', 'e3333333-3333-4333-8333-333333333333', 'Reviewer One', 'reviewer', 'active'),
  ('d4444444-4444-4444-8444-444444444444', 'b2222222-2222-4222-8222-222222222222', 'e4444444-4444-4444-8444-444444444444', 'Owner Two', 'owner', 'active');

insert into public.shop_customer_links (
  id, customer_id, tenant_id, shop_id, local_customer_number, status
)
values
  ('f1111111-1111-4111-8111-111111111111', 'a1111111-1111-4111-8111-111111111111', 'b1111111-1111-4111-8111-111111111111', 'c1111111-1111-4111-8111-111111111111', 'FP-0001', 'active'),
  ('f2222222-2222-4222-8222-222222222222', 'a2222222-2222-4222-8222-222222222222', 'b2222222-2222-4222-8222-222222222222', 'c2222222-2222-4222-8222-222222222222', 'OTHER-1', 'active');

insert into public.shop_access_grants (
  id, customer_id, tenant_id, shop_id, purposes, status
)
values
  ('11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'a1111111-1111-4111-8111-111111111111', 'b1111111-1111-4111-8111-111111111111', 'c1111111-1111-4111-8111-111111111111', array['profile.read', 'applications.manage'], 'active'),
  ('22222222-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'a2222222-2222-4222-8222-222222222222', 'b2222222-2222-4222-8222-222222222222', 'c2222222-2222-4222-8222-222222222222', array['profile.read'], 'active');

insert into public.customer_profile_versions (id, customer_id, version, status, created_by)
values ('33333333-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'a1111111-1111-4111-8111-111111111111', 1, 'draft', 'test');

insert into public.customer_profile_fields (customer_id, profile_version_id, field_name, field_value, source, status)
values
  ('a1111111-1111-4111-8111-111111111111', '33333333-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'full_name', 'Shojib Ahmed', 'customer', 'unverified'),
  ('a1111111-1111-4111-8111-111111111111', '33333333-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'email', 'rajshahi.jibon@gmail.com', 'customer', 'unverified'),
  ('a1111111-1111-4111-8111-111111111111', '33333333-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'phone', '+8801700000000', 'customer', 'unverified');

insert into public.customer_assignments (organization_id, customer_id, member_id, assignment_role)
values ('b1111111-1111-4111-8111-111111111111', 'a1111111-1111-4111-8111-111111111111', 'd2222222-2222-4222-8222-222222222222', 'operator');

-- Owner sees the linked customer with profile fields and grant purposes.
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'e1111111-1111-4111-8111-111111111111', 'role', 'authenticated')::text,
  true
);

do $$
declare
  v_row record;
begin
  select * into v_row from public.staff_list_linked_customers();
  if v_row.customer_id <> 'a1111111-1111-4111-8111-111111111111' then
    raise exception 'owner expected linked customer, got %', v_row.customer_id;
  end if;
  if v_row.display_name <> 'Shojib Ahmed' or v_row.email <> 'rajshahi.jibon@gmail.com' or v_row.phone <> '+8801700000000' then
    raise exception 'owner expected profile fields in linked customer row';
  end if;
  if v_row.shop_name <> 'Main Branch' or v_row.local_customer_number <> 'FP-0001' then
    raise exception 'owner expected shop details in linked customer row';
  end if;
  if not ('applications.manage' = any(v_row.grant_purposes)) then
    raise exception 'owner expected grant purposes';
  end if;
  if (select count(*) from public.staff_list_linked_customers()) <> 1 then
    raise exception 'owner should see exactly one linked customer (no cross-org rows)';
  end if;
end
$$;

-- Assigned operator sees the customer.
select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'e2222222-2222-4222-8222-222222222222', 'role', 'authenticated')::text,
  true
);
do $$
begin
  if (select count(*) from public.staff_list_linked_customers()) <> 1 then
    raise exception 'assigned operator should see the linked customer';
  end if;
end
$$;

-- Unassigned operator sees none.
reset role;
delete from public.customer_assignments
where customer_id = 'a1111111-1111-4111-8111-111111111111';
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'e2222222-2222-4222-8222-222222222222', 'role', 'authenticated')::text,
  true
);
do $$
begin
  if (select count(*) from public.staff_list_linked_customers()) <> 0 then
    raise exception 'unassigned operator must not see the linked customer';
  end if;
end
$$;

-- Reviewer is not permitted.
select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'e3333333-3333-4333-8333-333333333333', 'role', 'authenticated')::text,
  true
);
do $$
begin
  begin
    perform * from public.staff_list_linked_customers();
    raise exception 'reviewer should not execute staff_list_linked_customers';
  exception
    when others then
      if sqlerrm not like '%staff_role_not_permitted%' then raise; end if;
  end;
end
$$;

-- Separate organization's owner must not see this customer.
select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'e4444444-4444-4444-8444-444444444444', 'role', 'authenticated')::text,
  true
);
do $$
begin
  if (select count(*) from public.staff_list_linked_customers()) <> 1 then
    raise exception 'other org owner should only see its own linked customer';
  end if;
  if exists (
    select 1 from public.staff_list_linked_customers()
    where customer_id = 'a1111111-1111-4111-8111-111111111111'
  ) then
    raise exception 'cross-org customer leaked';
  end if;
end
$$;

reset role;
rollback;
