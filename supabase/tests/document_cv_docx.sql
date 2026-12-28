-- Local rollback-only test for CV category + Word (.docx) vault support.

begin;

insert into public.customer_identities (id, status)
values ('99991111-1111-4111-8111-111111111111', 'active');

insert into public.customer_auth_identities (customer_id, auth_user_id)
values (
  '99991111-1111-4111-8111-111111111111',
  '99997777-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
);

insert into public.organizations (id, name, slug)
values ('eeee9999-9999-4999-8999-999999999999', 'CV Org', 'cv-org');

insert into public.consent_policies (
  id, purpose, version, locale, title, text_md, text_hash, effective_from
)
values (
  'dddd9999-9999-4999-8999-999999999999',
  'document_storage', '2026-12-16', 'en', 'Document storage consent',
  'Synthetic document storage consent text.',
  repeat('f', 64), now() - interval '1 day'
);

insert into public.consents (
  tenant_id, customer_id, purpose, policy_version_id, status,
  capture_method, customer_user_id, policy_text_hash, granted_at, created_at
)
values (
  'eeee9999-9999-4999-8999-999999999999',
  '99991111-1111-4111-8111-111111111111',
  'document_storage', 'dddd9999-9999-4999-8999-999999999999', 'granted',
  'portal', '99997777-aaaa-4aaa-8aaa-aaaaaaaaaaaa', repeat('f', 64),
  now() - interval '1 hour', now() - interval '1 hour'
);

do $$
declare
  v_result jsonb;
  v_doc_id uuid;
  v_version_id uuid;
begin
  -- CV Word document registration succeeds through the service upload RPC.
  v_result := public.service_customer_register_document_version(
    '99991111-1111-4111-8111-111111111111',
    '99997777-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'eeee9999-9999-4999-8999-999999999999',
    null,
    'cv',
    'vault',
    true,
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    2048,
    repeat('a', 64),
    '99991111-1111-4111-8111-111111111111/cv-1.docx',
    null
  );
  v_doc_id := (v_result ->> 'document_id')::uuid;
  v_version_id := (v_result ->> 'document_version_id')::uuid;

  if v_doc_id is null or v_version_id is null then
    raise exception 'cv docx registration did not return ids';
  end if;

  if not exists (
    select 1
    from public.customer_documents d
    where d.id = v_doc_id
      and d.customer_id = '99991111-1111-4111-8111-111111111111'
      and d.category = 'cv'
      and d.status = 'active'
      and d.current_version_id = v_version_id
  ) then
    raise exception 'cv document metadata was not recorded';
  end if;

  if not exists (
    select 1
    from public.customer_document_versions v
    where v.id = v_version_id
      and v.mime_type = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      and v.size_bytes = 2048
      and v.scan_status = 'pending'
  ) then
    raise exception 'docx version metadata was not recorded';
  end if;

  if not exists (
    select 1 from public.document_scan_jobs j
    where j.document_version_id = v_version_id and j.state = 'queued'
  ) then
    raise exception 'docx scan job was not enqueued';
  end if;

  -- Unsupported MIME types remain rejected.
  begin
    perform public.service_customer_register_document_version(
      '99991111-1111-4111-8111-111111111111',
      '99997777-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      'eeee9999-9999-4999-8999-999999999999',
      null, 'cv', 'vault', true, 'application/msword', 2048, repeat('b', 64),
      '99991111-1111-4111-8111-111111111111/cv-2.doc', null
    );
    raise exception 'legacy .doc mime must stay rejected';
  exception
    when others then
      if sqlerrm not like '%document_type_not_allowed%' then raise; end if;
  end;

  -- Malformed category keys remain rejected.
  begin
    perform public.service_customer_register_document_version(
      '99991111-1111-4111-8111-111111111111',
      '99997777-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      'eeee9999-9999-4999-8999-999999999999',
      null, 'Trade License', 'vault', true, 'application/pdf', 2048, repeat('c', 64),
      '99991111-1111-4111-8111-111111111111/cv-3.pdf', null
    );
    raise exception 'malformed category key must be rejected';
  exception
    when others then
      if sqlerrm not like '%document_category_invalid%' then raise; end if;
  end;
end
$$;

rollback;
