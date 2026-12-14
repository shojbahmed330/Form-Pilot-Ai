-- Local rollback-only RLS test for organization/member/assignment foundation.

begin;

insert into public.organizations (id, name, slug)
values
  ('aaaaaaaa-1111-4111-8111-111111111111', 'Alpha Agency', 'alpha'),
  ('bbbbbbbb-2222-4222-8222-222222222222', 'Beta Agency', 'beta');

insert into public.shops (id, organization_id, name)
values
  (
    'cccccccc-1111-4111-8111-111111111111',
    'aaaaaaaa-1111-4111-8111-111111111111',
    'Alpha Main'
  ),
  (
    'dddddddd-2222-4222-8222-222222222222',
    'bbbbbbbb-2222-4222-8222-222222222222',
    'Beta Main'
  );

insert into public.organization_members (
  id, organization_id, auth_user_id, display_name, role, status
)
values
  (
    'eeeeeeee-1111-4111-8111-111111111111',
    'aaaaaaaa-1111-4111-8111-111111111111',
    '11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'Alpha Owner',
    'owner',
    'active'
  ),
  (
    'eeeeeeee-2222-4222-8222-222222222222',
    'aaaaaaaa-1111-4111-8111-111111111111',
    '22222222-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'Alpha Operator',
    'operator',
    'active'
  ),
  (
    'eeeeeeee-3333-4333-8333-333333333333',
    'bbbbbbbb-2222-4222-8222-222222222222',
    '33333333-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'Beta Owner',
    'owner',
    'active'
  );

insert into public.customer_identities (id, status)
values
  ('11111111-1111-4111-8111-111111111111', 'active'),
  ('22222222-2222-4222-8222-222222222222', 'active');

insert into public.customer_assignments (
  id, organization_id, customer_id, member_id, assignment_role
)
values
  (
    'f1111111-1111-4111-8111-111111111111',
    'aaaaaaaa-1111-4111-8111-111111111111',
    '11111111-1111-4111-8111-111111111111',
    'eeeeeeee-2222-4222-8222-222222222222',
    'operator'
  ),
  (
    'f2222222-2222-4222-8222-222222222222',
    'aaaaaaaa-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222',
    'eeeeeeee-2222-4222-8222-222222222222',
    'operator'
  );

insert into public.organization_invitations (
  id, organization_id, email, role, token_hash, expires_at
)
values (
  '99999999-1111-4111-8111-111111111111',
  'aaaaaaaa-1111-4111-8111-111111111111',
  'new-staff@example.test',
  'reviewer',
  'hashed-token',
  now() + interval '7 days'
);

set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'role', 'authenticated')::text,
  true
);

do $$
begin
  if app.current_staff_role() <> 'owner' then
    raise exception 'Owner membership did not resolve';
  end if;

  if (select count(*) from public.organizations) <> 1 then
    raise exception 'Staff must see only their own organization';
  end if;

  if (select count(*) from public.customer_assignments) <> 2 then
    raise exception 'Owner must see organization assignments';
  end if;

  if (select count(*) from public.organization_invitations) <> 1 then
    raise exception 'Owner must see organization invitations';
  end if;
end
$$;

reset role;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '22222222-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'role', 'authenticated')::text,
  true
);

do $$
begin
  if app.current_staff_role() <> 'operator' then
    raise exception 'Operator membership did not resolve';
  end if;

  if (select count(*) from public.customer_assignments) <> 2 then
    raise exception 'Operator should see own assignments';
  end if;

  if (select count(*) from public.organization_invitations) <> 0 then
    raise exception 'Operator must not see invitations';
  end if;

  if exists (select 1 from public.organizations where slug = 'beta') then
    raise exception 'Staff must not see another organization';
  end if;
end
$$;

reset role;
rollback;
