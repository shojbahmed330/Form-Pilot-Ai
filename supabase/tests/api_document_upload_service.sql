-- Local rollback-only test for API-mediated document upload service RPC (Decision #7).

begin;

insert into public.customer_identities (id, status)
values
  ('88881111-1111-4111-8111-111111111111', 'active'),
  ('88882222-2222-4222-8222-222222222222', 'active');

insert into public.customer_auth_identities (customer_id, auth_user_id)
values
  ('88881111-1111-4111-8111-111111111111', '88887777-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('88882222-2222-4222-8222-222222222222', '88887777-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

insert into public.organizations (id, name, slug)
values ('eeee8888-8888-4888-8888-888888888888', 'Upload Org', 'upload-org');

insert into public.consent_policies (
  id, purpose, version, locale, title, text_md, text_hash, effective_from
)
values (
  'dddd8888-8888-4888-8888-888888888888',
  'document_storage', '2026-12-16', 'en', 'Document storage consent',
  'Synthetic document storage consent text.',
  repeat('e', 64), now() - interval '1 day'
);

insert into public.consents (
  tenant_id, customer_id, purpose, policy_version_id, status,
  capture_method, customer_user_id, policy_text_hash, granted_at, created_at
)
values (
  'eeee8888-8888-4888-8888-888888888888',
  '88881111-1111-4111-8111-111111111111',
  'document_storage', 'dddd8888-8888-4888-8888-888888888888', 'granted',
  'portal', '88887777-aaaa-4aaa-8aaa-aaaaaaaaaaaa', repeat('e', 64),
  now() - interval '1 hour', now() - interval '1 hour'
);

do $$
begin
  if has_function_privilege(
    'authenticated',
    'public.service_customer_register_document_version(uuid, uuid, uuid, uuid, text, text, boolean, text, bigint, text, text, timestamptz)',
    'EXECUTE'
  ) or has_function_privilege(
    'anon',
    'public.service_customer_register_document_version(uuid, uuid, uuid, uuid, text, text, boolean, text, bigint, text, text, timestamptz)',
    'EXECUTE'
  ) then
    raise exception 'browser roles must not execute service document upload registration RPC';
  end if;
end
$$;

do $$
declare
  v_result jsonb;
  v_doc_id uuid;
begin
  -- Wrong auth user mapping is rejected before any registration.
  begin
    perform public.service_customer_register_document_version(
      '88881111-1111-4111-8111-111111111111',
      '88887777-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      'eeee8888-8888-4888-8888-888888888888',
      null, 'passport', 'vault', true, 'application/pdf', 1024, repeat('a', 64),
      '88881111-1111-4111-8111-111111111111/upload-1.pdf', null
    );
    raise exception 'mismatched auth mapping must fail';
  exception
    when others then
      if sqlerrm not like '%customer_auth_required%' then raise; end if;
  end;

  -- Customer without active document_storage consent is rejected.
  begin
    perform public.service_customer_register_document_version(
      '88882222-2222-4222-8222-222222222222',
      '88887777-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      'eeee8888-8888-4888-8888-888888888888',
      null, 'passport', 'vault', true, 'application/pdf', 1024, repeat('b', 64),
      '88882222-2222-4222-8222-222222222222/upload-2.pdf', null
    );
    raise exception 'missing document_storage consent must fail';
  exception
    when others then
      if sqlerrm not like '%document_storage_consent_required%' then raise; end if;
  end;

  -- Consented customer registers a pending quarantine version through the API service path.
  v_result := public.service_customer_register_document_version(
    '88881111-1111-4111-8111-111111111111',
    '88887777-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'eeee8888-8888-4888-8888-888888888888',
    null, 'passport', 'vault', true, 'application/pdf', 1024, repeat('c', 64),
    '88881111-1111-4111-8111-111111111111/upload-3.pdf', null
  );
  v_doc_id := (v_result ->> 'document_id')::uuid;
  if v_result ->> 'scan_status' <> 'pending'
     or v_result ->> 'storage_bucket' <> 'customer-document-quarantine'
     or (v_result ->> 'version')::integer <> 1 then
    raise exception 'service upload registration failed: %', v_result;
  end if;

  if not exists (
    select 1 from public.customer_document_versions
    where id = (v_result ->> 'document_version_id')::uuid
      and uploaded_by_auth_user_id = '88887777-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
      and storage_path = '88881111-1111-4111-8111-111111111111/upload-3.pdf'
  ) then
    raise exception 'registered version is missing server-recorded identity/path';
  end if;

  -- A customer cannot register another customer's document id via the service RPC.
  begin
    perform public.service_customer_register_document_version(
      '88882222-2222-4222-8222-222222222222',
      '88887777-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      'eeee8888-8888-4888-8888-888888888888',
      v_doc_id, 'passport', 'vault', true, 'application/pdf', 1024, repeat('d', 64),
      '88882222-2222-4222-8222-222222222222/upload-4.pdf', null
    );
    raise exception 'cross-customer document replacement must fail';
  exception
    when others then
      if sqlerrm not like '%document_not_found%' and sqlerrm not like '%document_storage_consent_required%' then
        raise;
      end if;
  end;
end
$$;

rollback;
