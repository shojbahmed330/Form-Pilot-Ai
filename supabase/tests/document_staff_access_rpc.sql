-- Local rollback-only test for the trusted staff document-read RPC.

begin;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin bypassrls;
  end if;
end
$$;

grant usage on schema public to service_role;

insert into public.organizations (id, name, status)
values
  ('bbbb1111-1111-4111-8111-111111111111', 'Org One', 'active'),
  ('bbbb2222-2222-4222-8222-222222222222', 'Org Two', 'active');

insert into public.shops (id, organization_id, name, status)
values
  ('bbbb3333-3333-4333-8333-333333333333', 'bbbb1111-1111-4111-8111-111111111111', 'Shop One', 'active'),
  ('bbbb4444-4444-4444-8444-444444444444', 'bbbb2222-2222-4222-8222-222222222222', 'Shop Two', 'active');

insert into public.customer_identities (id, status)
values ('bbbb5555-5555-4555-8555-555555555555', 'active');

insert into public.shop_customer_links (customer_id, tenant_id, shop_id, status)
values
  (
    'bbbb5555-5555-4555-8555-555555555555',
    'bbbb1111-1111-4111-8111-111111111111',
    'bbbb3333-3333-4333-8333-333333333333',
    'active'
  ),
  (
    'bbbb5555-5555-4555-8555-555555555555',
    'bbbb2222-2222-4222-8222-222222222222',
    'bbbb4444-4444-4444-8444-444444444444',
    'active'
  );

insert into public.shop_access_grants (
  id, customer_id, tenant_id, shop_id, purposes, status, granted_at
)
values (
  'bbbb6666-6666-4666-8666-666666666666',
  'bbbb5555-5555-4555-8555-555555555555',
  'bbbb1111-1111-4111-8111-111111111111',
  'bbbb3333-3333-4333-8333-333333333333',
  array['documents.read']::text[],
  'active',
  '2026-12-01T10:00:00.000Z'
);

insert into public.organization_members (id, organization_id, auth_user_id, role, status)
values
  (
    'bbbb7777-7777-4777-8777-777777777777',
    'bbbb1111-1111-4111-8111-111111111111',
    'cccc1111-1111-4111-8111-111111111111',
    'owner',
    'active'
  ),
  (
    'bbbb8888-8888-4888-8888-888888888888',
    'bbbb1111-1111-4111-8111-111111111111',
    'cccc2222-2222-4222-8222-222222222222',
    'operator',
    'active'
  ),
  (
    'bbbb9999-9999-4999-8999-999999999999',
    'bbbb1111-1111-4111-8111-111111111111',
    'cccc3333-3333-4333-8333-333333333333',
    'operator',
    'active'
  ),
  (
    'bbbbaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'bbbb2222-2222-4222-8222-222222222222',
    'cccc4444-4444-4444-8444-444444444444',
    'owner',
    'active'
  );

insert into public.customer_assignments (
  organization_id, customer_id, member_id, assignment_role
)
values (
  'bbbb1111-1111-4111-8111-111111111111',
  'bbbb5555-5555-4555-8555-555555555555',
  'bbbb8888-8888-4888-8888-888888888888',
  'operator'
);

set local role service_role;

select public.document_staff_can_read(
  'bbbb5555-5555-4555-8555-555555555555',
  'cccc1111-1111-4111-8111-111111111111',
  'bbbb1111-1111-4111-8111-111111111111'
) as owner_allowed;

select public.document_staff_can_read(
  'bbbb5555-5555-4555-8555-555555555555',
  'cccc2222-2222-4222-8222-222222222222',
  'bbbb1111-1111-4111-8111-111111111111'
) as assigned_operator_allowed;

select public.document_staff_can_read(
  'bbbb5555-5555-4555-8555-555555555555',
  'cccc3333-3333-4333-8333-333333333333',
  'bbbb1111-1111-4111-8111-111111111111'
) as unassigned_operator_allowed;

select public.document_staff_can_read(
  'bbbb5555-5555-4555-8555-555555555555',
  'cccc4444-4444-4444-8444-444444444444',
  'bbbb2222-2222-4222-8222-222222222222'
) as other_org_allowed;

reset role;

do $$
begin
  if public.document_staff_can_read(
    'bbbb5555-5555-4555-8555-555555555555',
    'cccc1111-1111-4111-8111-111111111111',
    'bbbb1111-1111-4111-8111-111111111111'
  ) is not true then
    raise exception 'owner should be allowed';
  end if;

  if public.document_staff_can_read(
    'bbbb5555-5555-4555-8555-555555555555',
    'cccc2222-2222-4222-8222-222222222222',
    'bbbb1111-1111-4111-8111-111111111111'
  ) is not true then
    raise exception 'assigned operator should be allowed';
  end if;

  if public.document_staff_can_read(
    'bbbb5555-5555-4555-8555-555555555555',
    'cccc3333-3333-4333-8333-333333333333',
    'bbbb1111-1111-4111-8111-111111111111'
  ) is not false then
    raise exception 'unassigned operator must be denied';
  end if;

  if public.document_staff_can_read(
    'bbbb5555-5555-4555-8555-555555555555',
    'cccc4444-4444-4444-8444-444444444444',
    'bbbb2222-2222-4222-8222-222222222222'
  ) is not false then
    raise exception 'other-org member must be denied without a grant';
  end if;

  if public.document_staff_can_read(
    'bbbb5555-5555-4555-8555-555555555555',
    'cccc9999-9999-4999-8999-999999999999',
    'bbbb1111-1111-4111-8111-111111111111'
  ) is not false then
    raise exception 'unknown auth user must be denied';
  end if;
end
$$;

-- Revoked grant denies even the owner.
update public.shop_access_grants
set status = 'revoked', revoked_at = now()
where id = 'bbbb6666-6666-4666-8666-666666666666';

do $$
begin
  if public.document_staff_can_read(
    'bbbb5555-5555-4555-8555-555555555555',
    'cccc1111-1111-4111-8111-111111111111',
    'bbbb1111-1111-4111-8111-111111111111'
  ) is not false then
    raise exception 'revoked grant must deny';
  end if;
end
$$;

-- Expired grant denies.
update public.shop_access_grants
set status = 'active',
    revoked_at = null,
    granted_at = '2020-01-01T00:00:00.000Z',
    expires_at = '2021-01-01T00:00:00.000Z'
where id = 'bbbb6666-6666-4666-8666-666666666666';

do $$
begin
  if public.document_staff_can_read(
    'bbbb5555-5555-4555-8555-555555555555',
    'cccc1111-1111-4111-8111-111111111111',
    'bbbb1111-1111-4111-8111-111111111111'
  ) is not false then
    raise exception 'expired grant must deny';
  end if;
end
$$;

-- Restore grant and verify a pending deletion blocks access.
update public.shop_access_grants
set granted_at = '2026-12-01T10:00:00.000Z',
    expires_at = null
where id = 'bbbb6666-6666-4666-8666-666666666666';

insert into public.customer_deletion_requests (
  customer_id, initiated_by, state, requested_at, deadline_at
)
values (
  'bbbb5555-5555-4555-8555-555555555555',
  'customer',
  'requested',
  now(),
  now() + interval '7 days'
);

do $$
begin
  if public.document_staff_can_read(
    'bbbb5555-5555-4555-8555-555555555555',
    'cccc1111-1111-4111-8111-111111111111',
    'bbbb1111-1111-4111-8111-111111111111'
  ) is not false then
    raise exception 'pending deletion must deny';
  end if;
end
$$;

rollback;
