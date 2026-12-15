-- Local rollback-only test for consented staff vault upload RPC.

begin;

insert into public.customer_identities (id, status)
values
  ('88881111-1111-4111-8111-111111111111', 'active'),
  ('88882222-2222-4222-8222-222222222222', 'active');

insert into public.customer_auth_identities (customer_id, auth_user_id)
values
  ('88881111-1111-4111-8111-111111111111', '88888888-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

insert into public.organizations (id, name, slug)
values ('aaaaaaaa-8888-4888-8888-888888888888', 'Staff Upload Org', 'staff-upload-org');

insert into public.organization_members (
  id, organization_id, auth_user_id, display_name, role, status
)
values
  ('eeeeeeee-8888-4888-8888-888888888881','aaaaaaaa-8888-4888-8888-888888888888','88888888-bbbb-4bbb-8bbb-bbbbbbbbbbbb','Owner','owner','active'),
  ('eeeeeeee-8888-4888-8888-888888888882','aaaaaaaa-8888-4888-8888-888888888888','88888888-cccc-4ccc-8ccc-cccccccccccc','Operator','operator','active'),
  ('eeeeeeee-8888-4888-8888-888888888883','aaaaaaaa-8888-4888-8888-888888888888','88888888-dddd-4ddd-8ddd-dddddddddddd','Reviewer','reviewer','active');

insert into public.shop_customer_links (
  id, customer_id, tenant_id, shop_id, status
)
values
  ('8888b111-1111-4111-8111-111111111111','88881111-1111-4111-8111-111111111111','aaaaaaaa-8888-4888-8888-888888888888','8888c111-1111-4111-8111-111111111111','active'),
  ('8888b222-2222-4222-8222-222222222222','88882222-2222-4222-8222-222222222222','aaaaaaaa-8888-4888-8888-888888888888','8888c111-1111-4111-8111-111111111111','active');

insert into public.shop_access_grants (
  id, customer_id, tenant_id, shop_id, purposes, status
)
values
  ('8888f111-1111-4111-8111-111111111111','88881111-1111-4111-8111-111111111111','aaaaaaaa-8888-4888-8888-888888888888','8888c111-1111-4111-8111-111111111111',array['documents.read','documents.write'],'active'),
  ('8888f222-2222-4222-8222-222222222222','88882222-2222-4222-8222-222222222222','aaaaaaaa-8888-4888-8888-888888888888','8888c111-1111-4111-8111-111111111111',array['documents.read','documents.write'],'active');

insert into public.customer_assignments (
  id, organization_id, customer_id, member_id, assignment_role
)
values
  ('8888e111-1111-4111-8111-111111111111','aaaaaaaa-8888-4888-8888-888888888888','88881111-1111-4111-8111-111111111111','eeeeeeee-8888-4888-8888-888888888882','operator');

set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '88888888-cccc-4ccc-8ccc-cccccccccccc', 'role', 'authenticated')::text,
  true
);

do $$
declare
  v_result jsonb;
  v_version jsonb;
  v_document_id uuid;
begin
  v_result := public.staff_register_document_version(
    '88881111-1111-4111-8111-111111111111',
    null,
    'id_card',
    'vault',
    true,
    'application/pdf',
    1024,
    repeat('a', 64),
    '88881111-1111-4111-8111-111111111111/staff-id-v1.pdf',
    null
  );
  v_document_id := (v_result ->> 'document_id')::uuid;
  if v_result ->> 'source' <> 'staff_upload'
     or (v_result ->> 'version')::integer <> 1 then
    raise exception 'staff upload failed';
  end if;

  v_version := public.staff_register_document_version(
    '88881111-1111-4111-8111-111111111111',
    v_document_id,
    'id_card',
    'vault',
    true,
    'image/png',
    2048,
    repeat('b', 64),
    '88881111-1111-4111-8111-111111111111/staff-id-v2.png',
    null
  );
  if (v_version ->> 'version')::integer <> 2 then
    raise exception 'staff replacement version failed';
  end if;

  -- Operator cannot upload for an unassigned customer (even with a grant).
  begin
    perform public.staff_register_document_version(
      '88882222-2222-4222-8222-222222222222',
      null,
      'passport',
      'vault',
      true,
      'application/pdf',
      100,
      repeat('c', 64),
      '88882222-2222-4222-8222-222222222222/unassigned.pdf',
      null
    );
    raise exception 'operator_unassigned_must_fail';
  exception
    when others then
      if sqlerrm not like '%customer_not_assigned%' then raise; end if;
  end;

  -- Path must belong to target customer.
  begin
    perform public.staff_register_document_version(
      '88881111-1111-4111-8111-111111111111',
      null,
      'passport',
      'vault',
      true,
      'application/pdf',
      100,
      repeat('d', 64),
      '88882222-2222-4222-8222-222222222222/wrong.pdf',
      null
    );
    raise exception 'wrong_path_must_fail';
  exception
    when others then
      if sqlerrm not like '%document_storage_path_invalid%' then raise; end if;
  end;
end
$$;

-- Reviewer role is not permitted to upload.
reset role;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '88888888-dddd-4ddd-8ddd-dddddddddddd', 'role', 'authenticated')::text,
  true
);
set local role authenticated;

do $$
begin
  begin
    perform public.staff_register_document_version(
      '88881111-1111-4111-8111-111111111111',
      null,
      'passport',
      'vault',
      true,
      'application/pdf',
      100,
      repeat('e', 64),
      '88881111-1111-4111-8111-111111111111/reviewer.pdf',
      null
    );
    raise exception 'reviewer_upload_must_fail';
  exception
    when others then
      if sqlerrm not like '%staff_role_not_permitted%' then raise; end if;
  end;
end
$$;

-- Customer cannot call the staff upload RPC.
reset role;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '88888888-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'role', 'authenticated')::text,
  true
);
set local role authenticated;

do $$
begin
  begin
    perform public.staff_register_document_version(
      '88881111-1111-4111-8111-111111111111',
      null,
      'passport',
      'vault',
      true,
      'application/pdf',
      100,
      repeat('f', 64),
      '88881111-1111-4111-8111-111111111111/customer-call.pdf',
      null
    );
    raise exception 'customer_staff_rpc_must_fail';
  exception
    when others then
      if sqlerrm not like '%staff_auth_required%' then raise; end if;
  end;

  -- Owning customer sees staff-uploaded versions.
  if (select count(*) from public.customer_documents) <> 1
     or (select count(*) from public.customer_document_versions) <> 2 then
    raise exception 'customer cannot see staff-uploaded versions';
  end if;
end
$$;

-- Owner with active grant may upload without assignment; no grant is denied.
reset role;
update public.shop_access_grants
set status = 'revoked', revoked_at = now()
where id = '8888f111-1111-4111-8111-111111111111';
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '88888888-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'role', 'authenticated')::text,
  true
);
set local role authenticated;

do $$
begin
  begin
    perform public.staff_register_document_version(
      '88881111-1111-4111-8111-111111111111',
      null,
      'passport',
      'vault',
      true,
      'application/pdf',
      100,
      repeat('1', 64),
      '88881111-1111-4111-8111-111111111111/no-grant.pdf',
      null
    );
    raise exception 'no_grant_must_fail';
  exception
    when others then
      if sqlerrm not like '%document_grant_missing%' then raise; end if;
  end;
end
$$;

reset role;
rollback;
