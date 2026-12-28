-- Local rollback-only test for document replacement before application submit.

begin;

insert into public.customer_identities (id, status)
values ('92011111-1111-4111-8111-111111111111', 'active');

insert into public.customer_auth_identities (customer_id, auth_user_id)
values (
  '92011111-1111-4111-8111-111111111111',
  '92017777-7777-4777-8777-777777777771'
);

insert into public.organizations (id, name, slug)
values ('92012222-2222-4222-8222-222222222222', 'Replace Agency', 'replace-agency');

insert into public.consent_policies (
  id, purpose, version, locale, title, text_md, text_hash, effective_from
)
values (
  '92013333-3333-4333-8333-333333333333',
  'document_storage', '2026-12-27', 'en', 'Document storage consent',
  'Synthetic document storage consent text.',
  repeat('e', 64), now() - interval '1 day'
);

insert into public.consents (
  tenant_id, customer_id, purpose, policy_version_id, status,
  capture_method, customer_user_id, policy_text_hash, granted_at, created_at
)
values (
  '92012222-2222-4222-8222-222222222222',
  '92011111-1111-4111-8111-111111111111',
  'document_storage', '92013333-3333-4333-8333-333333333333', 'granted',
  'portal', '92017777-7777-4777-8777-777777777771', repeat('e', 64),
  now() - interval '1 hour', now() - interval '1 hour'
);

insert into public.applications (
  id, customer_id, tenant_id, title, destination_name, status
)
values (
  '92014444-4444-4444-8444-444444444444',
  '92011111-1111-4111-8111-111111111111',
  '92012222-2222-4222-8222-222222222222',
  'Replace App', 'Example University', 'awaiting_customer_approval'
);

insert into public.requirement_sets (
  id, application_id, customer_id, tenant_id, version, status, created_by
)
values (
  '92015555-5555-4555-8555-555555555555',
  '92014444-4444-4444-8444-444444444444',
  '92011111-1111-4111-8111-111111111111',
  '92012222-2222-4222-8222-222222222222',
  1, 'validated', 'staff:test'
);

insert into public.requirement_items (
  id, requirement_set_id, kind, key, label, source_url, source_locator,
  source_hash, confidence, origin, discovered_at, document_category
)
values (
  '92016666-6666-4666-8666-666666666666',
  '92015555-5555-4555-8555-555555555555',
  'document', 'passport', 'Passport', 'https://example.test/apply', '#passport',
  repeat('d', 64), 1, 'explicit', now(), 'passport'
);

insert into public.gap_reports (
  id, requirement_set_id, application_id, customer_id, status
)
values (
  '92017777-7777-4777-8777-777777777777',
  '92015555-5555-4555-8555-555555555555',
  '92014444-4444-4444-8444-444444444444',
  '92011111-1111-4111-8111-111111111111',
  'requires_customer_action'
);

insert into public.document_requests (
  id, tenant_id, customer_id, application_id, requirement_set_id, gap_report_id,
  status, expires_at
)
values (
  '92018888-8888-4888-8888-888888888888',
  '92012222-2222-4222-8222-222222222222',
  '92011111-1111-4111-8111-111111111111',
  '92014444-4444-4444-8444-444444444444',
  '92015555-5555-4555-8555-555555555555',
  '92017777-7777-4777-8777-777777777777',
  'open', now() + interval '7 days'
);

do $$
declare
  v_result jsonb;
  v_doc_id uuid;
  v_v1 uuid;
  v_v2 uuid;
  v_removed jsonb;
begin
  v_result := public.service_customer_register_document_version(
    '92011111-1111-4111-8111-111111111111',
    '92017777-7777-4777-8777-777777777771',
    '92012222-2222-4222-8222-222222222222',
    null, 'passport', 'vault', true, 'application/pdf', 1024,
    repeat('1', 64),
    '92011111-1111-4111-8111-111111111111/old-v1.pdf',
    null
  );

  v_doc_id := (v_result ->> 'document_id')::uuid;
  v_v1 := (v_result ->> 'document_version_id')::uuid;

  if v_result ->> 'version' <> '1' then
    raise exception 'initial version must be 1: %', v_result;
  end if;

  -- Promote v1 to clean so the clean-bucket object index path is exercised.
  perform public.document_scan_mark_clean(
    v_v1,
    'clamav',
    now(),
    'customer-document-vault',
    '92011111-1111-4111-8111-111111111111/clean-v1.pdf'
  );

  insert into public.document_request_items (
    id, request_id, requirement_item_id, status, document_category,
    resolved_document_version_id, resolved_at
  )
  values (
    '92019999-9999-4999-8999-999999999999',
    '92018888-8888-4888-8888-888888888888',
    '92016666-6666-4666-8666-666666666666',
    'ready', 'passport', v_v1, now()
  );

  v_result := public.service_customer_replace_document_version(
    '92011111-1111-4111-8111-111111111111',
    '92017777-7777-4777-8777-777777777771',
    '92012222-2222-4222-8222-222222222222',
    v_doc_id, 'passport', 'vault', true, 'application/pdf', 2048,
    repeat('2', 64),
    '92011111-1111-4111-8111-111111111111/new-v2.pdf',
    null
  );

  v_v2 := (v_result ->> 'document_version_id')::uuid;
  v_removed := v_result -> 'removed_objects';

  if v_result ->> 'version' <> '2' or v_v2 = v_v1 then
    raise exception 'replacement did not register next version: %', v_result;
  end if;

  if jsonb_array_length(v_removed) <> 1
     or v_removed -> 0 ->> 'bucket' <> 'customer-document-vault'
     or v_removed -> 0 ->> 'path' <> '92011111-1111-4111-8111-111111111111/clean-v1.pdf' then
    raise exception 'replacement must return the old clean object for deletion: %', v_removed;
  end if;

  if exists (
    select 1 from public.customer_document_versions where id = v_v1
  ) then
    raise exception 'old version row must be deleted on replacement';
  end if;

  if (
    select count(*) from public.customer_document_versions
    where document_id = v_doc_id
  ) <> 1 then
    raise exception 'only the final version should remain after replacement';
  end if;

  if (
    select current_version_id from public.customer_documents where id = v_doc_id
  ) <> v_v2 then
    raise exception 'document current_version_id must point to the final version';
  end if;

  if not exists (
    select 1 from public.customer_document_versions
    where id = v_v2 and scan_status = 'pending'
  ) or not exists (
    select 1 from public.document_scan_jobs
    where document_version_id = v_v2 and state = 'queued'
  ) then
    raise exception 'replacement version must be queued for scanning';
  end if;

  if exists (
    select 1 from public.customer_document_objects
    where customer_id = '92011111-1111-4111-8111-111111111111'
      and (bucket = 'customer-document-vault' or object_path like '%clean-v1.pdf')
  ) then
    raise exception 'old object index rows must be removed on replacement';
  end if;

  if (
    select resolved_document_version_id
    from public.document_request_items
    where id = '92019999-9999-4999-8999-999999999999'
  ) <> v_v2
  or (
    select status
    from public.document_request_items
    where id = '92019999-9999-4999-8999-999999999999'
  ) <> 'scan_pending' then
    raise exception 'open request item must be re-pointed and refreshed to scan_pending';
  end if;

  -- After submission the referenced version becomes immutable.
  update public.applications
  set status = 'submitted', submitted_at = now()
  where id = '92014444-4444-4444-8444-444444444444';

  begin
    perform public.service_customer_replace_document_version(
      '92011111-1111-4111-8111-111111111111',
      '92017777-7777-4777-8777-777777777771',
      '92012222-2222-4222-8222-222222222222',
      v_doc_id, 'passport', 'vault', true, 'application/pdf', 4096,
      repeat('3', 64),
      '92011111-1111-4111-8111-111111111111/blocked-v3.pdf',
      null
    );
    raise exception 'submitted application document replacement must fail';
  exception
    when others then
      if sqlerrm not like '%document_locked_after_submission%' then raise; end if;
  end;

  if (
    select count(*) from public.customer_document_versions
    where document_id = v_doc_id and id = v_v2
  ) <> 1 then
    raise exception 'locked replacement must not alter the final version';
  end if;
end
$$;

rollback;
