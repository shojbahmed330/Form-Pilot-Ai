-- Local disposable-database test plan for the Phase 3 customer portal.
--
-- Run after all migrations on a local Supabase/PostgreSQL database. The script
-- uses synthetic Auth subject UUIDs and rolls back.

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
grant select on public.customer_profile_versions to authenticated;
grant select on public.customer_profile_fields to authenticated;
grant select on public.customer_document_objects to authenticated;
grant execute on function app.claim_text(text) to authenticated;
grant execute on function app.current_customer_id() to authenticated;
grant execute on function app.current_role() to authenticated;
grant execute on function public.customer_portal_save_profile(jsonb) to authenticated;
grant execute on function public.customer_deletion_is_pending(uuid) to authenticated;

insert into public.customer_identities (id, status)
values
  ('11111111-1111-4111-8111-111111111111', 'active'),
  ('22222222-2222-4222-8222-222222222222', 'active');

insert into public.customer_auth_identities (customer_id, auth_user_id)
values
  (
    '11111111-1111-4111-8111-111111111111',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  ),
  (
    '22222222-2222-4222-8222-222222222222',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  );

insert into public.customer_profile_versions (id, customer_id, version, status, created_by)
values
  ('33333333-3333-4333-8333-333333333333', '11111111-1111-4111-8111-111111111111', 1, 'draft', 'customer'),
  ('44444444-4444-4444-8444-444444444444', '22222222-2222-4222-8222-222222222222', 1, 'draft', 'customer');

insert into public.customer_profile_fields
  (id, customer_id, profile_version_id, field_name, field_value, source, status)
values
  (
    '55555555-5555-4555-8555-555555555555',
    '11111111-1111-4111-8111-111111111111',
    '33333333-3333-4333-8333-333333333333',
    'full_name',
    'Customer A',
    'customer',
    'unverified'
  ),
  (
    '66666666-6666-4666-8666-666666666666',
    '22222222-2222-4222-8222-222222222222',
    '44444444-4444-4444-8444-444444444444',
    'full_name',
    'Customer B',
    'customer',
    'unverified'
  );

insert into public.customer_document_objects (id, customer_id, bucket, object_path)
values
  (
    '77777777-7777-4777-8777-777777777777',
    '11111111-1111-4111-8111-111111111111',
    'customer-documents',
    'customers/11111111-1111-4111-8111-111111111111/passport.pdf'
  ),
  (
    '88888888-8888-4888-8888-888888888888',
    '22222222-2222-4222-8222-222222222222',
    'customer-documents',
    'customers/22222222-2222-4222-8222-222222222222/passport.pdf'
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

do $$
declare
  v_version jsonb;
begin
  if app.current_customer_id() <> '11111111-1111-4111-8111-111111111111'::uuid then
    raise exception 'Auth subject did not resolve to the mapped customer';
  end if;

  if app.current_role() <> 'customer' then
    raise exception 'Mapped Auth subject did not resolve to customer role';
  end if;

  if (select count(*) from public.customer_identities) <> 1 then
    raise exception 'Customer must see only their own identity';
  end if;

  if (select count(*) from public.customer_profile_versions) <> 1 then
    raise exception 'Customer must see only their own profile versions';
  end if;

  if (select count(*) from public.customer_document_objects) <> 1 then
    raise exception 'Customer must see only their own document index rows';
  end if;

  if exists (
    select 1 from public.customer_identities
    where id = '22222222-2222-4222-8222-222222222222'
  ) then
    raise exception 'Customer must not see another customer identity';
  end if;

  v_version := public.customer_portal_save_profile(
    '[{"field":"phone","value":"+65 5555 0101"}]'::jsonb
  );

  if (v_version ->> 'version')::integer <> 2 then
    raise exception 'Profile save did not create version 2';
  end if;

  if not exists (
    select 1
    from public.customer_profile_fields
    where field_name = 'phone'
      and field_value = '+65 5555 0101'
  ) then
    raise exception 'Profile save did not persist the phone field';
  end if;

  begin
    insert into public.customer_profile_versions (customer_id, version, status, created_by)
    values ('11111111-1111-4111-8111-111111111111', 3, 'draft', 'customer');
    raise exception 'expected direct profile insert to be denied';
  exception when insufficient_privilege then
    null;
  end;

  begin
    perform public.customer_portal_save_profile(
      '[{"field":"avatar_path","value":"22222222-2222-4222-8222-222222222222/evil.png"}]'::jsonb
    );
    raise exception 'expected cross-customer avatar path to be rejected';
  exception when others then
    if sqlerrm not like '%avatar_path_not_allowed%' then
      raise;
    end if;
  end;
end
$$;

select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    'role', 'authenticated'
  )::text,
  true
);

do $$
begin
  if app.current_customer_id() <> '22222222-2222-4222-8222-222222222222'::uuid then
    raise exception 'Second Auth subject did not resolve to the mapped customer';
  end if;

  if (select count(*) from public.customer_identities) <> 1 then
    raise exception 'Second customer must see only their own identity';
  end if;

  if exists (
    select 1 from public.customer_profile_versions
    where customer_id = '11111111-1111-4111-8111-111111111111'
  ) then
    raise exception 'Second customer must not see the first customer profile';
  end if;
end
$$;

reset role;

insert into public.customer_deletion_requests (
  id,
  customer_id,
  initiated_by,
  state,
  requested_at,
  deadline_at
)
values (
  '99999999-9999-4999-8999-999999999999',
  '11111111-1111-4111-8111-111111111111',
  'customer',
  'requested',
  now(),
  now() + interval '7 days'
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

do $$
begin
  if (select count(*) from public.customer_identities) <> 0 then
    raise exception 'Pending deletion must block portal identity reads';
  end if;

  if (select count(*) from public.customer_document_objects) <> 0 then
    raise exception 'Pending deletion must block customer document metadata reads';
  end if;

  begin
    perform public.customer_portal_save_profile(
      '[{"field":"phone","value":"+65 5555 0202"}]'::jsonb
    );
    raise exception 'expected pending deletion profile save to fail';
  exception when others then
    if sqlerrm not like '%customer_deletion_pending%' then
      raise;
    end if;
  end;
end
$$;

reset role;
rollback;
