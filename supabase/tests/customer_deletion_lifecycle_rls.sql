-- Local-only disposable-database test plan for the customer deletion lifecycle.
--
-- NOT EXECUTED. Run only after applying:
--   20261213120000_customer_identity_profile.sql
--   20261213120100_customer_identity_profile_rls.sql
--   20261213130000_customer_deletion_lifecycle.sql
--   20261213130100_customer_deletion_rls.sql
--
-- The script creates the Supabase test roles if missing, uses synthetic data,
-- and rolls back. It does not test Supabase managed backup deletion, Auth
-- deletion, or Storage object deletion; those require a disposable Supabase
-- stack and the server-side adapters.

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
grant execute on function public.customer_deletion_is_pending(uuid) to authenticated;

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
  array['profile.read', 'documents.read'],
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
  'Synthetic Test Customer',
  'staff',
  'verified'
);

insert into public.customer_document_objects
  (id, customer_id, bucket, object_path)
values (
  'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  '11111111-1111-4111-8111-111111111111',
  'customer-documents',
  'customers/11111111-1111-4111-8111-111111111111/passport.pdf'
);

-- Constraint tests -------------------------------------------------------

do $$
begin
  begin
    insert into public.customer_deletion_requests (
      id, customer_id, initiated_by, requested_at, deadline_at
    )
    values (
      'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      '11111111-1111-4111-8111-111111111111',
      'customer',
      '2026-12-13T10:00:00Z',
      '2026-12-21T10:00:00Z'
    );
    raise exception 'expected deadline check violation';
  exception when check_violation then
    null;
  end;

  begin
    insert into public.customer_document_objects
      (id, customer_id, bucket, object_path)
    values (
      'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      '11111111-1111-4111-8111-111111111111',
      'customer-documents',
      'customers/../another/pdf.pdf'
    );
    raise exception 'expected object path traversal check violation';
  exception when check_violation then
    null;
  end;

  begin
    insert into public.customer_deletion_tombstones (
      request_id,
      customer_reference_hash,
      completed_at,
      verification_status,
      backup_status
    )
    values (
      'ffffffff-ffff-4fff-8fff-ffffffffffff',
      '11111111-1111-4111-8111-111111111111',
      '2026-12-14T10:00:00Z',
      'verified',
      'provider_expiry_unverified'
    );
    raise exception 'expected tombstone hash check violation';
  exception when check_violation then
    null;
  end;
end
$$;

-- Idempotent request creation --------------------------------------------

do $$
declare
  v_first jsonb;
  v_second jsonb;
begin
  v_first := public.customer_deletion_create_request(
    '12121212-1212-4212-8212-121212121212',
    '13131313-1313-4313-8313-131313131313',
    '11111111-1111-4111-8111-111111111111',
    '33333333-3333-4333-8333-333333333333',
    '55555555-5555-4555-8555-555555555555',
    '2026-12-13T10:00:00Z'
  );

  if (v_first ->> 'created')::boolean is not true then
    raise exception 'first deletion request should be created';
  end if;

  v_second := public.customer_deletion_create_request(
    '14141414-1414-4414-8414-141414141414',
    '15151515-1515-4515-8515-151515151515',
    '11111111-1111-4111-8111-111111111111',
    '33333333-3333-4333-8333-333333333333',
    '55555555-5555-4555-8555-555555555555',
    '2026-12-13T10:05:00Z'
  );

  if (v_second ->> 'created')::boolean is not false then
    raise exception 'duplicate deletion request must not create a second job';
  end if;

  if (select count(*) from public.customer_deletion_jobs) <> 1 then
    raise exception 'exactly one deletion job should exist';
  end if;

  if (select count(*) from public.customer_deletion_steps) <> 6 then
    raise exception 'six deletion steps should exist';
  end if;
end
$$;

-- RLS blocks access immediately -----------------------------------------

set local role authenticated;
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
  if public.customer_deletion_is_pending('11111111-1111-4111-8111-111111111111') is not true then
    raise exception 'pending deletion must block the customer';
  end if;

  if (select count(*) from public.customer_identities) <> 0 then
    raise exception 'pending deletion must hide the customer identity';
  end if;

  if (select count(*) from public.customer_profile_versions) <> 0 then
    raise exception 'pending deletion must hide profile versions';
  end if;
end
$$;

select set_config(
  'request.jwt.claims',
  json_build_object(
    'role', 'customer',
    'customer_id', '22222222-2222-4222-8222-222222222222'
  )::text,
  true
);

do $$
begin
  if (select count(*) from public.customer_identities) <> 1 then
    raise exception 'an unrelated customer must still see their own identity';
  end if;
end
$$;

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
  if (select count(*) from public.shop_customer_links) <> 0 then
    raise exception 'pending deletion must hide the customer from authorized staff';
  end if;

  if (select count(*) from public.customer_profile_fields) <> 0 then
    raise exception 'pending deletion must hide profile fields from authorized staff';
  end if;
end
$$;

reset role;

-- Revoke all shop access ------------------------------------------------

set local role service_role;

do $$
declare
  v_result jsonb;
begin
  v_result := public.customer_deletion_revoke_access('11111111-1111-4111-8111-111111111111');

  if (v_result ->> 'revoked_grants')::integer <> 1 then
    raise exception 'one active grant should be revoked';
  end if;

  if (v_result ->> 'closed_links')::integer <> 1 then
    raise exception 'one shop link should be closed';
  end if;

  if exists (
    select 1 from public.shop_access_grants
    where customer_id = '11111111-1111-4111-8111-111111111111'
      and status = 'active'
  ) then
    raise exception 'no active grant may remain';
  end if;

  if exists (
    select 1 from public.shop_customer_links
    where customer_id = '11111111-1111-4111-8111-111111111111'
      and status <> 'closed'
  ) then
    raise exception 'all customer links must be closed';
  end if;

  if not exists (
    select 1 from public.shop_customer_links
    where customer_id = '22222222-2222-4222-8222-222222222222'
      and status = 'active'
  ) then
    raise exception 'another customer link must not be affected';
  end if;
end
$$;

-- Purge and verify -------------------------------------------------------

do $$
declare
  v_counts jsonb;
  v_verify jsonb;
begin
  v_counts := public.customer_deletion_purge('11111111-1111-4111-8111-111111111111');

  if (v_counts ->> 'identities')::integer <> 1 then
    raise exception 'identity should be deleted';
  end if;

  if (v_counts ->> 'profile_fields')::integer <> 1 then
    raise exception 'profile field should be deleted';
  end if;

  if (v_counts ->> 'documents')::integer <> 1 then
    raise exception 'document index row should be deleted';
  end if;

  v_verify := public.customer_deletion_verify('11111111-1111-4111-8111-111111111111');

  if (v_verify ->> 'identities')::integer <> 0
    or (v_verify ->> 'profile_fields')::integer <> 0
    or (v_verify ->> 'documents')::integer <> 0 then
    raise exception 'verification must report no residual customer data';
  end if;
end
$$;

-- Finalize and tombstone ------------------------------------------------

update public.customer_deletion_requests
set state = 'verification_pending',
    verification_status = 'verified'
where id = '12121212-1212-4212-8212-121212121212';

do $$
declare
  v_result jsonb;
begin
  v_result := public.customer_deletion_finalize(
    '12121212-1212-4212-8212-121212121212',
    repeat('a', 64),
    '2026-12-14T10:00:00Z',
    'provider_expiry_unverified'
  );

  if (v_result ->> 'verification_status') <> 'verified' then
    raise exception 'finalize should record verified deletion';
  end if;

  if (v_result ->> 'backup_status') <> 'provider_expiry_unverified' then
    raise exception 'backup status must not claim a physical guarantee';
  end if;

  if exists (
    select 1 from public.customer_deletion_requests
    where id = '12121212-1212-4212-8212-121212121212'
      and customer_id is not null
  ) then
    raise exception 'finalized request must clear the raw customer ID';
  end if;

  if not exists (
    select 1 from public.customer_deletion_tombstones
    where request_id = '12121212-1212-4212-8212-121212121212'
      and customer_reference_hash = repeat('a', 64)
  ) then
    raise exception 'tombstone should store only the keyed hash';
  end if;

  if exists (
    select 1 from public.customer_deletion_jobs
    where request_id = '12121212-1212-4212-8212-121212121212'
  ) then
    raise exception 'finalize should remove the completed job';
  end if;

  if not exists (
    select 1 from public.customer_deletion_audit
    where request_id = '12121212-1212-4212-8212-121212121212'
      and event = 'deletion_completed'
  ) then
    raise exception 'finalize should append an audit event';
  end if;
end
$$;

-- Restore replay re-blocks the customer ---------------------------------

do $$
declare
  v_created boolean;
begin
  v_created := public.customer_deletion_reinstall_block(
    '16161616-1616-4616-8616-161616161616',
    '11111111-1111-4111-8111-111111111111',
    '2026-12-13T10:00:00Z',
    '2026-12-20T10:00:00Z'
  );

  if v_created is not true then
    raise exception 'restore replay should reinstall the deletion block';
  end if;

  if public.customer_deletion_is_pending('11111111-1111-4111-8111-111111111111') is not true then
    raise exception 'restored customer must remain blocked';
  end if;
end
$$;

reset role;
rollback;
