-- Local rollback-only test for staff customer link/grant RPCs and customer business directory.

begin;

-- account_type=staff avoids the signup trigger creating a different customer row.
insert into auth.users (id, email, raw_user_meta_data)
values (
  'e2000000-0000-4000-8000-000000000001',
  'customer-link@example.test',
  '{"account_type":"staff"}'::jsonb
);

insert into public.customer_identities (id, status)
values ('a2000000-0000-4000-8000-000000000001', 'active');

insert into public.customer_auth_identities (customer_id, auth_user_id)
values ('a2000000-0000-4000-8000-000000000001', 'e2000000-0000-4000-8000-000000000001');

insert into public.organizations (id, name, slug)
values
  ('b2000000-0000-4000-8000-000000000001', 'Link Org One', 'link-org-one'),
  ('b2000000-0000-4000-8000-000000000002', 'Link Org Two', 'link-org-two');

insert into public.shops (id, organization_id, name, status)
values
  ('c2000000-0000-4000-8000-000000000001', 'b2000000-0000-4000-8000-000000000001', 'Link Shop One', 'active'),
  ('c2000000-0000-4000-8000-000000000002', 'b2000000-0000-4000-8000-000000000002', 'Link Shop Two', 'active');

insert into public.organization_members (
  id, organization_id, auth_user_id, display_name, role, status
)
values
  ('d2000000-0000-4000-8000-000000000001', 'b2000000-0000-4000-8000-000000000001', 'e2000000-0000-4000-8000-000000000010', 'Link Owner', 'owner', 'active'),
  ('d2000000-0000-4000-8000-000000000002', 'b2000000-0000-4000-8000-000000000001', 'e2000000-0000-4000-8000-000000000011', 'Link Operator', 'operator', 'active');

set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'e2000000-0000-4000-8000-000000000010', 'role', 'authenticated')::text,
  true
);

do $$
declare
  v_json jsonb;
  v_second jsonb;
  v_first_grant_id uuid;
  v_second_grant_id uuid;
begin
  -- Owner links the customer and grants scoped access.
  v_json := public.staff_link_customer_by_email(
    'CUSTOMER-LINK@example.test',
    'c2000000-0000-4000-8000-000000000001',
    array['applications.manage', 'profile.read', 'documents.read', 'profile.read'],
    'LINK-001'
  );
  v_first_grant_id := (v_json ->> 'grant_id')::uuid;

  if (v_json ->> 'customer_id')::uuid <> 'a2000000-0000-4000-8000-000000000001' then
    raise exception 'linked customer id mismatch';
  end if;
  if not ((v_json -> 'purposes') ? 'applications.manage') then
    raise exception 'grant purposes missing applications.manage';
  end if;

  if not exists (
    select 1 from public.staff_list_linked_customers()
    where customer_id = 'a2000000-0000-4000-8000-000000000001'
      and shop_id = 'c2000000-0000-4000-8000-000000000001'
      and shop_name = 'Link Shop One'
      and local_customer_number = 'LINK-001'
      and grant_id = v_first_grant_id
      and 'documents.read' = any(grant_purposes)
  ) then
    raise exception 'linked customer/grant was not returned by staff_list_linked_customers';
  end if;

  -- Re-linking rotates the active grant and preserves the local number.
  v_second := public.staff_link_customer_by_email(
    'customer-link@example.test',
    'c2000000-0000-4000-8000-000000000001',
    array['profile.read', 'applications.manage'],
    null
  );
  v_second_grant_id := (v_second ->> 'grant_id')::uuid;

  if v_second_grant_id = v_first_grant_id then
    raise exception 're-link should create a new grant id';
  end if;

  if (select count(*) from public.staff_list_linked_customers()
      where customer_id = 'a2000000-0000-4000-8000-000000000001') <> 1 then
    raise exception 'expected one linked customer row after re-link';
  end if;

  if not exists (
    select 1 from public.staff_list_linked_customers()
    where customer_id = 'a2000000-0000-4000-8000-000000000001'
      and local_customer_number = 'LINK-001'
      and grant_id = v_second_grant_id
      and grant_purposes <@ array['profile.read', 'applications.manage']
      and 'applications.manage' = any(grant_purposes)
  ) then
    raise exception 're-link did not keep local number or update grant';
  end if;

  -- Validation errors.
  begin
    perform public.staff_link_customer_by_email('missing@example.test', 'c2000000-0000-4000-8000-000000000001', array['profile.read']);
    raise exception 'missing customer must fail';
  exception when others then
    if sqlerrm not like '%customer_not_found%' then raise; end if;
  end;

  begin
    perform public.staff_link_customer_by_email('customer-link@example.test', 'c2000000-0000-4000-8000-000000000001', array['applications.manage']);
    raise exception 'profile.read must be required';
  exception when others then
    if sqlerrm not like '%customer_grant_profile_read_required%' then raise; end if;
  end;

  begin
    perform public.staff_link_customer_by_email('customer-link@example.test', 'c2000000-0000-4000-8000-000000000001', array['profile.read', 'bogus']);
    raise exception 'invalid purpose must fail';
  exception when others then
    if sqlerrm not like '%customer_grant_purposes_invalid%' then raise; end if;
  end;

  begin
    perform public.staff_link_customer_by_email('customer-link@example.test', 'c2000000-0000-4000-8000-000000000002', array['profile.read']);
    raise exception 'other organization shop must fail';
  exception when others then
    if sqlerrm not like '%shop_not_found%' then raise; end if;
  end;

  -- Revoke the active grant; linked list should hide the customer afterwards.
  v_json := public.staff_revoke_customer_grant(v_second_grant_id, 'Customer requested removal');
  if v_json ->> 'status' <> 'revoked' then
    raise exception 'grant should be revoked';
  end if;

  begin
    perform public.staff_revoke_customer_grant(v_second_grant_id, 'again');
    raise exception 'already revoked grant must fail';
  exception when others then
    if sqlerrm not like '%grant_not_active%' then raise; end if;
  end;

  if exists (
    select 1 from public.staff_list_linked_customers()
    where customer_id = 'a2000000-0000-4000-8000-000000000001'
  ) then
    raise exception 'customer without active grant should not be listed';
  end if;
end
$$;

-- Operator can link a customer; the linking operator is auto-assigned and
-- sees the customer in staff_list_linked_customers. Revoke stays admin-only.
select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'e2000000-0000-4000-8000-000000000011', 'role', 'authenticated')::text,
  true
);
do $$
declare
  v_json jsonb;
begin
  v_json := public.staff_link_customer_by_email(
    'customer-link@example.test',
    'c2000000-0000-4000-8000-000000000001',
    array['profile.read', 'applications.manage'],
    'LINK-OP-001'
  );

  if v_json ->> 'customer_id' <> 'a2000000-0000-4000-8000-000000000001' then
    raise exception 'operator link returned wrong customer';
  end if;
  if v_json ->> 'assignment_id' is null then
    raise exception 'operator link must auto-create an assignment';
  end if;

  if not exists (
    select 1 from public.customer_assignments
    where id = (v_json ->> 'assignment_id')::uuid
      and organization_id = 'b2000000-0000-4000-8000-000000000001'
      and customer_id = 'a2000000-0000-4000-8000-000000000001'
      and member_id = 'd2000000-0000-4000-8000-000000000002'
      and assignment_role = 'operator'
  ) then
    raise exception 'operator auto-assignment does not match the linking member';
  end if;

  if not exists (
    select 1 from public.staff_list_linked_customers()
    where customer_id = 'a2000000-0000-4000-8000-000000000001'
      and local_customer_number = 'LINK-OP-001'
      and 'applications.manage' = any(grant_purposes)
  ) then
    raise exception 'operator cannot see the customer it just linked';
  end if;

  begin
    perform public.staff_revoke_customer_grant((v_json ->> 'grant_id')::uuid, 'operator attempt');
    raise exception 'operator must not revoke grants';
  exception when others then
    if sqlerrm not like '%staff_admin_required%' then raise; end if;
  end;
end
$$;

-- Customer sees the linked organization in its business directory.
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'e2000000-0000-4000-8000-000000000001',
    'role', 'customer',
    'customer_id', 'a2000000-0000-4000-8000-000000000001'
  )::text,
  true
);
do $$
begin
  if (select count(*) from public.customer_list_business_directory()) <> 1 then
    raise exception 'expected one linked business in customer directory';
  end if;
  if not exists (
    select 1 from public.customer_list_business_directory()
    where tenant_id = 'b2000000-0000-4000-8000-000000000001'
      and organization_name = 'Link Org One'
  ) then
    raise exception 'customer business directory missing organization name';
  end if;
end
$$;

reset role;

do $$
begin
  if not exists (
    select 1 from public.shop_customer_links
    where customer_id = 'a2000000-0000-4000-8000-000000000001'
      and tenant_id = 'b2000000-0000-4000-8000-000000000001'
      and shop_id = 'c2000000-0000-4000-8000-000000000001'
      and status = 'active'
      and local_customer_number = 'LINK-OP-001'
  ) then
    raise exception 'customer link was not persisted correctly';
  end if;

  if (select count(*) from public.shop_access_grants
      where customer_id = 'a2000000-0000-4000-8000-000000000001'
        and tenant_id = 'b2000000-0000-4000-8000-000000000001'
        and status = 'revoked'
        and revoked_at is not null) <> 2 then
    raise exception 'expected both grants revoked after re-link and revoke';
  end if;

  if (select count(*) from public.shop_access_grants
      where customer_id = 'a2000000-0000-4000-8000-000000000001'
        and tenant_id = 'b2000000-0000-4000-8000-000000000001'
        and status = 'active'
        and 'applications.manage' = any(purposes)) <> 1 then
    raise exception 'expected one active operator-linked grant';
  end if;

  if (select count(*) from public.organization_audit_events
      where organization_id = 'b2000000-0000-4000-8000-000000000001'
        and action = 'customer.access_granted'
        and target_id = 'a2000000-0000-4000-8000-000000000001') <> 3 then
    raise exception 'expected three customer.access_granted audit events';
  end if;

  if not exists (
    select 1 from public.organization_audit_events
    where organization_id = 'b2000000-0000-4000-8000-000000000001'
      and action = 'customer.access_revoked'
      and target_id = 'a2000000-0000-4000-8000-000000000001'
  ) then
    raise exception 'customer.access_revoked audit event missing';
  end if;
end
$$;

rollback;
