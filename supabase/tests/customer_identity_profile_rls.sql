-- Local-only disposable-database RLS test plan for Phase 2 Task 2.1.
--
-- NOT EXECUTED in this task: the Docker daemon and Supabase CLI are unavailable.
-- Run only against a disposable local database after applying:
--   20261213120000_customer_identity_profile.sql
--   20261213120100_customer_identity_profile_rls.sql
--
-- The RLS migration requires the Supabase roles `authenticated` and
-- `service_role`. For plain PostgreSQL, create those roles before applying it.
--
-- Run as a local superuser (postgres) because the script creates test roles
-- if they do not already exist. It rolls back all test data.

begin;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;

  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin bypassrls;
  end if;
end
$$;

grant usage on schema public, app to authenticated;
grant select on public.customer_identities to authenticated;
grant select on public.shop_customer_links to authenticated;
grant select on public.shop_access_grants to authenticated;
grant select on public.customer_profile_versions to authenticated;
grant select on public.customer_profile_fields to authenticated;
grant execute on function app.claim_text(text) to authenticated;
grant execute on function app.current_tenant_id() to authenticated;
grant execute on function app.current_shop_id() to authenticated;
grant execute on function app.current_customer_id() to authenticated;
grant execute on function app.current_role() to authenticated;
grant execute on function app.has_shop_purpose(uuid, uuid, uuid, text) to authenticated;

-- Fixtures ---------------------------------------------------------------

insert into public.customer_identities (id, status)
values
  ('11111111-1111-4111-8111-111111111111', 'active'),
  ('22222222-2222-4222-8222-222222222222', 'active');

insert into public.shop_customer_links
  (id, customer_id, tenant_id, shop_id, status)
values
  (
    '77777777-7777-4777-8777-777777777777',
    '11111111-1111-4111-8111-111111111111',
    '33333333-3333-4333-8333-333333333333',
    '55555555-5555-4555-8555-555555555555',
    'active'
  ),
  (
    '88888888-8888-4888-8888-888888888888',
    '22222222-2222-4222-8222-222222222222',
    '44444444-4444-4444-8444-444444444444',
    '66666666-6666-4666-8666-666666666666',
    'active'
  );

insert into public.shop_access_grants
  (id, customer_id, tenant_id, shop_id, purposes, status)
values (
  '99999999-9999-4999-8999-999999999999',
  '11111111-1111-4111-8111-111111111111',
  '33333333-3333-4333-8333-333333333333',
  '55555555-5555-4555-8555-555555555555',
  array['profile.read'],
  'active'
);

insert into public.customer_profile_versions
  (id, customer_id, version, status, created_by, created_by_shop_customer_link_id)
values (
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  '11111111-1111-4111-8111-111111111111',
  1,
  'verified',
  'staff',
  '77777777-7777-4777-8777-777777777777'
);

insert into public.customer_profile_fields
  (id, customer_id, profile_version_id, field_name, field_value, source, status)
values (
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  '11111111-1111-4111-8111-111111111111',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'full_name',
  'Test Customer',
  'staff',
  'verified'
);

-- Constraint tests (run as superuser before switching role) -------------

do $$
begin
  begin
    insert into public.shop_customer_links
      (id, customer_id, tenant_id, shop_id, status)
    values (
      'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      'ffffffff-ffff-4fff-8fff-ffffffffffff',
      '33333333-3333-4333-8333-333333333333',
      '55555555-5555-4555-8555-555555555555',
      'active'
    );
    raise exception 'expected foreign key violation for missing customer identity';
  exception when foreign_key_violation then
    null;
  end;

  begin
    insert into public.shop_access_grants
      (id, customer_id, tenant_id, shop_id, purposes, status)
    values (
      'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      '22222222-2222-4222-8222-222222222222',
      '33333333-3333-4333-8333-333333333333',
      '55555555-5555-4555-8555-555555555555',
      array['profile.read'],
      'active'
    );
    raise exception 'expected foreign key violation for missing shop/customer link';
  exception when foreign_key_violation then
    null;
  end;

  begin
    insert into public.customer_profile_versions
      (id, customer_id, version, status, created_by, created_by_shop_customer_link_id)
    values (
      'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      '11111111-1111-4111-8111-111111111111',
      2,
      'draft',
      'staff',
      '88888888-8888-4888-8888-888888888888'
    );
    raise exception 'expected foreign key violation for cross-customer link reference';
  exception when foreign_key_violation then
    null;
  end;

  begin
    insert into public.customer_profile_fields
      (id, customer_id, profile_version_id, field_name, field_value, source, status)
    values (
      'ffffffff-ffff-4fff-8fff-ffffffffffff',
      '22222222-2222-4222-8222-222222222222',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      'email',
      'test@example.test',
      'staff',
      'unverified'
    );
    raise exception 'expected foreign key violation for cross-customer profile version';
  exception when foreign_key_violation then
    null;
  end;

  begin
    insert into public.customer_profile_fields
      (id, customer_id, profile_version_id, field_name, field_value, source, status)
    values (
      '12121212-1212-4212-8212-121212121212',
      '11111111-1111-4111-8111-111111111111',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      'full_name',
      'Duplicate',
      'staff',
      'unverified'
    );
    raise exception 'expected unique violation for duplicate profile field';
  exception when unique_violation then
    null;
  end;
end
$$;

-- RLS tests --------------------------------------------------------------

set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'role', 'staff',
    'tenant_id', '33333333-3333-4333-8333-333333333333',
    'shop_id', '55555555-5555-4555-8555-555555555555'
  )::text,
  true
);

do $$
begin
  if (select count(*) from public.shop_customer_links) <> 1 then
    raise exception 'authorized staff should see exactly one tenant/shop link';
  end if;

  if (
    select count(*) from public.shop_customer_links
    where customer_id = '22222222-2222-4222-8222-222222222222'
  ) <> 0 then
    raise exception 'staff must not see another tenant/shop link';
  end if;

  if (
    select count(*) from public.customer_profile_versions
    where customer_id = '11111111-1111-4111-8111-111111111111'
  ) <> 1 then
    raise exception 'authorized staff should see the customer profile version';
  end if;

  if (
    select count(*) from public.customer_profile_versions
    where customer_id = '22222222-2222-4222-8222-222222222222'
  ) <> 0 then
    raise exception 'staff must not see an unauthorized customer profile';
  end if;
end
$$;

select set_config(
  'request.jwt.claims',
  json_build_object(
    'role', 'staff',
    'tenant_id', '44444444-4444-4444-8444-444444444444',
    'shop_id', '66666666-6666-4666-8666-666666666666'
  )::text,
  true
);

do $$
begin
  if (
    select count(*) from public.customer_profile_versions
    where customer_id = '11111111-1111-4111-8111-111111111111'
  ) <> 0 then
    raise exception 'unauthorized shop must not read another shop customer profile';
  end if;
end
$$;

select set_config(
  'request.jwt.claims',
  json_build_object(
    'role', 'staff',
    'tenant_id', '33333333-3333-4333-8333-333333333333',
    'shop_id', '55555555-5555-4555-8555-555555555555',
    'customer_id', '22222222-2222-4222-8222-222222222222'
  )::text,
  true
);

do $$
begin
  if (
    select count(*) from public.customer_profile_versions
    where customer_id = '22222222-2222-4222-8222-222222222222'
  ) <> 0 then
    raise exception 'customer ID alone must not grant shop access';
  end if;
end
$$;

select set_config(
  'request.jwt.claims',
  json_build_object(
    'role', 'customer',
    'customer_id', '11111111-1111-4111-8111-111111111111'
  )::text,
  true
);

do $$
begin
  if (
    select count(*) from public.customer_identities
    where id = '11111111-1111-4111-8111-111111111111'
  ) <> 1 then
    raise exception 'customer should see own identity';
  end if;

  if (
    select count(*) from public.customer_identities
    where id = '22222222-2222-4222-8222-222222222222'
  ) <> 0 then
    raise exception 'customer must not see another customer identity';
  end if;

  if (
    select count(*) from public.customer_profile_versions
    where customer_id = '11111111-1111-4111-8111-111111111111'
  ) <> 1 then
    raise exception 'customer should see own profile versions';
  end if;
end
$$;

reset role;
rollback;
