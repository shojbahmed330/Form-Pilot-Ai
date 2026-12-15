-- Local rollback-only test for document vault deletion-lifecycle integration.

begin;

insert into public.customer_identities (id, status)
values
  ('99991111-1111-4111-8111-111111111111', 'active'),
  ('99992222-2222-4222-8222-222222222222', 'active');

insert into public.customer_auth_identities (customer_id, auth_user_id)
values
  ('99991111-1111-4111-8111-111111111111', '99999999-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '99999999-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'role', 'authenticated')::text,
  true
);

do $$
declare
  v_result jsonb;
begin
  v_result := public.customer_register_document_version(
    null,
    'passport',
    'vault',
    true,
    'application/pdf',
    1024,
    repeat('a', 64),
    '99991111-1111-4111-8111-111111111111/passport.pdf',
    null
  );

  if (v_result ->> 'version')::integer <> 1 then
    raise exception 'vault version setup failed';
  end if;
end
$$;

-- Direct version delete remains blocked outside trusted purge.
reset role;
do $$
begin
  begin
    delete from public.customer_document_versions
    where customer_id = '99991111-1111-4111-8111-111111111111';
    raise exception 'direct_version_delete_must_fail';
  exception
    when others then
      if sqlerrm not like '%document_version_immutable%' then raise; end if;
  end;
end
$$;

do $$
declare
  v_purged jsonb;
  v_residual jsonb;
begin
  v_purged := public.customer_deletion_purge('99991111-1111-4111-8111-111111111111');

  if (v_purged ->> 'documents')::integer <> 3 then
    raise exception 'purge should count document object + document + version';
  end if;

  if exists (select 1 from public.customer_documents where customer_id = '99991111-1111-4111-8111-111111111111')
     or exists (select 1 from public.customer_document_versions where customer_id = '99991111-1111-4111-8111-111111111111')
     or exists (select 1 from public.customer_document_objects where customer_id = '99991111-1111-4111-8111-111111111111') then
    raise exception 'vault data remained after purge';
  end if;

  v_residual := public.customer_deletion_verify('99991111-1111-4111-8111-111111111111');
  if (v_residual ->> 'documents')::integer <> 0 then
    raise exception 'verify should report zero vault data';
  end if;

  if not exists (
    select 1 from public.customer_identities
    where id = '99992222-2222-4222-8222-222222222222'
  ) then
    raise exception 'unrelated customer must remain';
  end if;

  -- Purge must remain scoped and allow subsequent trusted purge for another customer.
  v_purged := public.customer_deletion_purge('99992222-2222-4222-8222-222222222222');
  if (v_purged ->> 'identities')::integer <> 1 then
    raise exception 'other customer purge failed';
  end if;
end
$$;

rollback;
