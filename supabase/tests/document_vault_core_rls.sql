-- Local rollback-only test for document vault core schema/RLS/RPC.

begin;

insert into public.customer_identities (id, status)
values
  ('77771111-1111-4111-8111-111111111111', 'active'),
  ('77772222-2222-4222-8222-222222222222', 'active');

insert into public.customer_auth_identities (customer_id, auth_user_id)
values
  ('77771111-1111-4111-8111-111111111111', '77777777-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('77772222-2222-4222-8222-222222222222', '77777777-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

insert into public.organizations (id, name, slug)
values ('aaaaaaaa-7777-4777-8777-777777777777', 'Vault Org', 'vault-org');

insert into public.organization_members (
  id, organization_id, auth_user_id, display_name, role, status
)
values
  ('eeeeeeee-7777-4777-8777-777777777771','aaaaaaaa-7777-4777-8777-777777777777','77777777-cccc-4ccc-8ccc-cccccccccccc','Owner','owner','active'),
  ('eeeeeeee-7777-4777-8777-777777777772','aaaaaaaa-7777-4777-8777-777777777777','77777777-dddd-4ddd-8ddd-dddddddddddd','Operator','operator','active');

insert into public.shop_customer_links (
  id, customer_id, tenant_id, shop_id, status
)
values (
  '7777b111-1111-4111-8111-111111111111',
  '77771111-1111-4111-8111-111111111111',
  'aaaaaaaa-7777-4777-8777-777777777777',
  '7777c111-1111-4111-8111-111111111111',
  'active'
);

insert into public.shop_access_grants (
  id, customer_id, tenant_id, shop_id, purposes, status
)
values (
  '7777f111-1111-4111-8111-111111111111',
  '77771111-1111-4111-8111-111111111111',
  'aaaaaaaa-7777-4777-8777-777777777777',
  '7777c111-1111-4111-8111-111111111111',
  array['documents.read', 'documents.write'],
  'active'
);

insert into public.customer_assignments (
  id, organization_id, customer_id, member_id, assignment_role
)
values (
  '7777e111-1111-4111-8111-111111111111',
  'aaaaaaaa-7777-4777-8777-777777777777',
  '77771111-1111-4111-8111-111111111111',
  'eeeeeeee-7777-4777-8777-777777777772',
  'operator'
);

set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '77777777-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'role', 'authenticated')::text,
  true
);

do $$
declare
  v_result jsonb;
  v_version jsonb;
  v_document_id uuid;
begin
  v_result := public.customer_register_document_version(
    null,
    'passport',
    'vault',
    true,
    'application/pdf',
    1024,
    repeat('a', 64),
    '77771111-1111-4111-8111-111111111111/passport-v1.pdf',
    null
  );

  v_document_id := (v_result ->> 'document_id')::uuid;
  if (v_result ->> 'version')::integer <> 1
     or v_result ->> 'scan_status' <> 'pending'
     or v_result ->> 'storage_bucket' <> 'customer-document-quarantine' then
    raise exception 'document registration failed';
  end if;

  if (select count(*) from public.customer_documents) <> 1 then
    raise exception 'customer should see own document';
  end if;

  if (
    select count(*)
    from public.customer_document_versions
    where document_id = v_document_id
      and scan_status = 'pending'
  ) <> 1 then
    raise exception 'document version row missing';
  end if;

  if not exists (
    select 1 from public.customer_document_objects
    where bucket = 'customer-document-quarantine'
      and object_path = '77771111-1111-4111-8111-111111111111/passport-v1.pdf'
  ) then
    raise exception 'deletion index row missing';
  end if;

  -- Replacement creates version 2 and keeps version 1 immutable.
  v_version := public.customer_register_document_version(
    v_document_id,
    'passport',
    'vault',
    true,
    'image/jpeg',
    2048,
    repeat('b', 64),
    '77771111-1111-4111-8111-111111111111/passport-v2.jpg',
    null
  );
  if (v_version ->> 'version')::integer <> 2 then
    raise exception 'replacement version failed';
  end if;
  if (
    select count(*) from public.customer_document_versions where document_id = v_document_id
  ) <> 2 then
    raise exception 'version history missing';
  end if;

  -- Validation failures.
  begin
    perform public.customer_register_document_version(
      null, 'passport', 'vault', true, 'application/pdf', 52428801,
      repeat('c', 64),
      '77771111-1111-4111-8111-111111111111/big.pdf', null
    );
    raise exception 'oversize_pdf_must_fail';
  exception
    when others then
      if sqlerrm not like '%document_too_large%' then raise; end if;
  end;

  begin
    perform public.customer_register_document_version(
      null, 'passport', 'vault', true, 'image/jpeg', 31457281,
      repeat('c', 64),
      '77771111-1111-4111-8111-111111111111/big.jpg', null
    );
    raise exception 'oversize_image_must_fail';
  exception
    when others then
      if sqlerrm not like '%document_too_large%' then raise; end if;
  end;

  begin
    perform public.customer_register_document_version(
      null, 'passport', 'vault', true, 'application/pdf', 100,
      repeat('c', 64),
      '77772222-2222-4222-8222-222222222222/stolen.pdf', null
    );
    raise exception 'wrong_customer_path_must_fail';
  exception
    when others then
      if sqlerrm not like '%document_storage_path_invalid%' then raise; end if;
  end;

  begin
    perform public.customer_register_document_version(
      null, 'passport', 'vault', true, 'application/pdf', 100,
      'not-a-sha',
      '77771111-1111-4111-8111-111111111111/bad.pdf', null
    );
    raise exception 'bad_hash_must_fail';
  exception
    when others then
      if sqlerrm not like '%document_hash_invalid%' then raise; end if;
  end;

  begin
    perform public.customer_register_document_version(
      null, 'passport', 'application_temporary', true, 'application/pdf', 100,
      repeat('d', 64),
      '77771111-1111-4111-8111-111111111111/temp.pdf', null
    );
    raise exception 'temporary_reusable_must_fail';
  exception
    when others then
      if sqlerrm not like '%temporary_document_cannot_be_reusable%' then raise; end if;
  end;
end
$$;

-- Second customer must not see the first customer's documents/versions.
reset role;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '77777777-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'role', 'authenticated')::text,
  true
);
set local role authenticated;

do $$
begin
  if exists (select 1 from public.customer_documents)
     or exists (select 1 from public.customer_document_versions) then
    raise exception 'customer isolation failed';
  end if;
end
$$;

-- Staff access requires assignment AND active documents.read grant.
reset role;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '77777777-dddd-4ddd-8ddd-dddddddddddd', 'role', 'authenticated')::text,
  true
);
set local role authenticated;

do $$
begin
  if (select count(*) from public.customer_documents) <> 1 then
    raise exception 'assigned operator with grant should read document metadata';
  end if;
  if (select count(*) from public.customer_document_versions) <> 2 then
    raise exception 'assigned operator with grant should read versions';
  end if;
end
$$;

-- Owner without an active shop grant is not allowed to read vault metadata.
reset role;
update public.shop_access_grants
set status = 'revoked', revoked_at = now()
where id = '7777f111-1111-4111-8111-111111111111';
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '77777777-cccc-4ccc-8ccc-cccccccccccc', 'role', 'authenticated')::text,
  true
);
set local role authenticated;

do $$
begin
  if exists (select 1 from public.customer_documents)
     or exists (select 1 from public.customer_document_versions) then
    raise exception 'owner without grant must not read vault metadata';
  end if;
end
$$;

-- Version content columns are immutable even for privileged roles.
reset role;
do $$
begin
  begin
    update public.customer_document_versions set sha256 = repeat('e', 64);
    raise exception 'version_update_must_fail';
  exception
    when others then
      if sqlerrm not like '%document_version_immutable%' then raise; end if;
  end;

  begin
    delete from public.customer_document_versions;
    raise exception 'version_delete_must_fail';
  exception
    when others then
      if sqlerrm not like '%document_version_immutable%' then raise; end if;
  end;
end
$$;

rollback;
