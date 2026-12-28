-- Local rollback-only test for arbitrary custom document categories
-- (e.g. trade_license, tin_certificate, bank_statement).

begin;

insert into public.customer_identities (id, status)
values ('aaaa1111-1111-4111-8111-111111111111', 'active');

insert into public.customer_auth_identities (customer_id, auth_user_id)
values (
  'aaaa1111-1111-4111-8111-111111111111',
  'aaaa7777-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
);

insert into public.organizations (id, name, slug)
values ('eeeaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Custom Doc Org', 'custom-doc-org');

insert into public.consent_policies (
  id, purpose, version, locale, title, text_md, text_hash, effective_from
)
values (
  'ddddaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'document_storage', '2026-12-16', 'en', 'Document storage consent',
  'Synthetic document storage consent text.',
  repeat('a', 64), now() - interval '1 day'
);

insert into public.consents (
  tenant_id, customer_id, purpose, policy_version_id, status,
  capture_method, customer_user_id, policy_text_hash, granted_at, created_at
)
values (
  'eeeaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'aaaa1111-1111-4111-8111-111111111111',
  'document_storage', 'ddddaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'granted',
  'portal', 'aaaa7777-aaaa-4aaa-8aaa-aaaaaaaaaaaa', repeat('a', 64),
  now() - interval '1 hour', now() - interval '1 hour'
);

do $$
declare
  v_result jsonb;
  v_doc_id uuid;
  v_version_id uuid;
begin
  -- A custom category such as trade_license is accepted end-to-end.
  v_result := public.service_customer_register_document_version(
    'aaaa1111-1111-4111-8111-111111111111',
    'aaaa7777-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'eeeaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    null,
    'trade_license',
    'vault',
    true,
    'application/pdf',
    4096,
    repeat('b', 64),
    'aaaa1111-1111-4111-8111-111111111111/trade-license.pdf',
    null
  );
  v_doc_id := (v_result ->> 'document_id')::uuid;
  v_version_id := (v_result ->> 'document_version_id')::uuid;

  if not exists (
    select 1 from public.customer_documents d
    where d.id = v_doc_id
      and d.category = 'trade_license'
      and d.status = 'active'
      and d.current_version_id = v_version_id
  ) then
    raise exception 'custom category document metadata was not recorded';
  end if;

  if not exists (
    select 1 from public.document_scan_jobs j
    where j.document_version_id = v_version_id and j.state = 'queued'
  ) then
    raise exception 'custom category scan job was not enqueued';
  end if;

  -- Another custom category is independent from trade_license.
  v_result := public.service_customer_register_document_version(
    'aaaa1111-1111-4111-8111-111111111111',
    'aaaa7777-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'eeeaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    null,
    'tin_certificate',
    'vault',
    true,
    'application/pdf',
    2048,
    repeat('c', 64),
    'aaaa1111-1111-4111-8111-111111111111/tin.pdf',
    null
  );
  if (v_result ->> 'document_id')::uuid = v_doc_id then
    raise exception 'distinct custom categories must create distinct documents';
  end if;

  -- Malformed keys (spaces/uppercase/hyphens) are still rejected.
  begin
    perform public.service_customer_register_document_version(
      'aaaa1111-1111-4111-8111-111111111111',
      'aaaa7777-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      'eeeaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      null,
      'Trade-License',
      'vault',
      true,
      'application/pdf',
      2048,
      repeat('d', 64),
      'aaaa1111-1111-4111-8111-111111111111/trade.pdf',
      null
    );
    raise exception 'malformed custom category must be rejected';
  exception
    when others then
      if sqlerrm not like '%document_category_invalid%' then raise; end if;
  end;
end
$$;

-- DB-level constraints also enforce the category pattern.
do $$
begin
  begin
    insert into public.customer_documents (customer_id, category, status)
    values ('aaaa1111-1111-4111-8111-111111111111', 'Bad Category', 'active');
    raise exception 'customer_documents must reject malformed category';
  exception
    when check_violation then null;
  end;
end
$$;

rollback;
