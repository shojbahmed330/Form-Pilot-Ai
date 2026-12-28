-- Local rollback-only test for requirement sets, gap reports, document
-- requests, hashed upload tokens, and customer/staff RLS.

begin;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin bypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
end
$$;

grant usage on schema public to service_role;
grant usage on schema public to authenticated;

insert into public.customer_identities (id, status)
values
  ('aaaa1111-1111-4111-8111-111111111111', 'active'),
  ('aaaa2222-2222-4222-8222-222222222222', 'active');

insert into public.customer_auth_identities (customer_id, auth_user_id)
values
  ('aaaa1111-1111-4111-8111-111111111111', 'aaaa7777-7777-4777-8777-777777777771'),
  ('aaaa2222-2222-4222-8222-222222222222', 'aaaa7777-7777-4777-8777-777777777772');

insert into public.organizations (id, name, slug)
values
  ('bbbb1111-1111-4111-8111-111111111111', 'Requests Org', 'requests-org'),
  ('bbbb2222-2222-4222-8222-222222222222', 'Other Org', 'requests-other-org');

insert into public.organization_members (
  id, organization_id, auth_user_id, display_name, role, status
)
values
  (
    'cccc1111-1111-4111-8111-111111111111',
    'bbbb1111-1111-4111-8111-111111111111',
    'aaaa7777-7777-4777-8777-777777777771',
    'Owner', 'owner', 'active'
  ),
  (
    'cccc2222-2222-4222-8222-222222222222',
    'bbbb1111-1111-4111-8111-111111111111',
    'aaaa7777-7777-4777-8777-777777777773',
    'Operator', 'operator', 'active'
  );

insert into public.shop_customer_links (
  id, customer_id, tenant_id, shop_id, status
)
values (
  'dddd1111-1111-4111-8111-111111111111',
  'aaaa1111-1111-4111-8111-111111111111',
  'bbbb1111-1111-4111-8111-111111111111',
  'dddd2222-2222-4222-8222-222222222222',
  'active'
);

insert into public.shop_access_grants (
  id, customer_id, tenant_id, shop_id, purposes, status
)
values (
  'dddd3333-3333-4333-8333-333333333333',
  'aaaa1111-1111-4111-8111-111111111111',
  'bbbb1111-1111-4111-8111-111111111111',
  'dddd2222-2222-4222-8222-222222222222',
  array['documents.read', 'documents.write', 'applications.manage'],
  'active'
);

insert into public.customer_assignments (
  id, organization_id, customer_id, member_id, assignment_role
)
values (
  'dddd4444-4444-4444-8444-444444444444',
  'bbbb1111-1111-4111-8111-111111111111',
  'aaaa1111-1111-4111-8111-111111111111',
  'cccc2222-2222-4222-8222-222222222222',
  'operator'
);

insert into public.applications (
  id, customer_id, tenant_id, shop_id, title, destination_name, status
)
values
  (
    'eeee1111-1111-4111-8111-111111111111',
    'aaaa1111-1111-4111-8111-111111111111',
    'bbbb1111-1111-4111-8111-111111111111',
    'dddd2222-2222-4222-8222-222222222222',
    'CSE Application', 'Example University', 'draft'
  ),
  (
    'eeee2222-2222-4222-8222-222222222222',
    'aaaa2222-2222-4222-8222-222222222222',
    null, null, 'Other Application', 'Other University', 'draft'
  );

insert into public.requirement_sets (
  id, application_id, customer_id, tenant_id, shop_id, version, status,
  integration_revision, created_by, created_at
)
values (
  'ffff1111-1111-4111-8111-111111111111',
  'eeee1111-1111-4111-8111-111111111111',
  'aaaa1111-1111-4111-8111-111111111111',
  'bbbb1111-1111-4111-8111-111111111111',
  'dddd2222-2222-4222-8222-222222222222',
  1, 'validated', 'example-university-v1', 'worker:discovery',
  '2026-12-15T10:00:00.000Z'
);

insert into public.requirement_items (
  id, requirement_set_id, kind, key, label, mandatory, source_url,
  source_locator, source_hash, confidence, origin, discovered_at,
  document_category, accepted_mime_types, max_size_bytes, format_hint
)
values
  (
    'ffff2222-2222-4222-8222-222222222222',
    'ffff1111-1111-4111-8111-111111111111',
    'document', 'passport', 'Passport', true,
    'https://example.edu/admissions/apply', '#requirements li:nth-child(2)',
    repeat('a', 64), 0.950, 'explicit', '2026-12-15T10:00:00.000Z',
    'passport', array['application/pdf', 'image/jpeg'], 52428800,
    'Passport bio page'
  ),
  (
    'ffff3333-3333-4333-8333-333333333333',
    'ffff1111-1111-4111-8111-111111111111',
    'field', 'full_name', 'Full name', true,
    'https://example.edu/admissions/apply', '#applicant-name',
    repeat('b', 64), 0.900, 'explicit', '2026-12-15T10:00:00.000Z',
    null, null, null, null
  );

do $$
begin
  -- Document items must carry a category; non-document items must not.
  begin
    insert into public.requirement_items (
      requirement_set_id, kind, key, label, source_url, source_locator,
      source_hash, confidence, origin, discovered_at
    )
    values (
      'ffff1111-1111-4111-8111-111111111111', 'document', 'no_category',
      'Missing category', 'https://example.edu', '#x', repeat('c', 64),
      0.5, 'explicit', now()
    );
    raise exception 'document item without category must fail';
  exception
    when check_violation then null;
  end;

  begin
    insert into public.requirement_items (
      requirement_set_id, kind, key, label, source_url, source_locator,
      source_hash, confidence, origin, discovered_at, document_category
    )
    values (
      'ffff1111-1111-4111-8111-111111111111', 'field', 'bad_category',
      'Bad category', 'https://example.edu', '#x', repeat('c', 64),
      0.5, 'explicit', now(), 'passport'
    );
    raise exception 'field item with category must fail';
  exception
    when check_violation then null;
  end;
end
$$;

insert into public.gap_reports (
  id, requirement_set_id, application_id, customer_id, status, summary
)
values (
  'ffff4444-4444-4444-8444-444444444444',
  'ffff1111-1111-4111-8111-111111111111',
  'eeee1111-1111-4111-8111-111111111111',
  'aaaa1111-1111-4111-8111-111111111111',
  'requires_customer_action',
  jsonb_build_object('total', 2, 'ready', 0, 'actionRequired', 2)
);

insert into public.gap_report_items (
  gap_report_id, requirement_item_id, status
)
values
  (
    'ffff4444-4444-4444-8444-444444444444',
    'ffff2222-2222-4222-8222-222222222222',
    'missing_document'
  ),
  (
    'ffff4444-4444-4444-8444-444444444444',
    'ffff3333-3333-4333-8333-333333333333',
    'missing_information'
  );

insert into public.document_requests (
  id, tenant_id, shop_id, customer_id, application_id, requirement_set_id,
  gap_report_id, status, expires_at
)
values (
  '11111111-aaaa-4111-8111-111111111111',
  'bbbb1111-1111-4111-8111-111111111111',
  'dddd2222-2222-4222-8222-222222222222',
  'aaaa1111-1111-4111-8111-111111111111',
  'eeee1111-1111-4111-8111-111111111111',
  'ffff1111-1111-4111-8111-111111111111',
  'ffff4444-4444-4444-8444-444444444444',
  'notified',
  now() + interval '7 days'
);

insert into public.document_request_items (
  id, request_id, requirement_item_id, status, document_category,
  accepted_mime_types, max_size_bytes, format_hint
)
values
  (
    '11111111-bbbb-4111-8111-111111111111',
    '11111111-aaaa-4111-8111-111111111111',
    'ffff2222-2222-4222-8222-222222222222',
    'pending', 'passport', array['application/pdf'], 52428800,
    'Passport bio page'
  ),
  (
    '11111111-cccc-4111-8111-111111111111',
    '11111111-aaaa-4111-8111-111111111111',
    'ffff3333-3333-4333-8333-333333333333',
    'pending', null, null, null, null
  );

insert into public.document_upload_tokens (
  id, token_hash, request_id, customer_id, created_at, expires_at,
  max_uses, used_count
)
values
  (
    '22221111-1111-4111-8111-111111111111',
    repeat('1', 64),
    '11111111-aaaa-4111-8111-111111111111',
    'aaaa1111-1111-4111-8111-111111111111',
    now(), now() + interval '10 minutes', 1, 0
  ),
  (
    '22222222-1111-4111-8111-111111111111',
    repeat('2', 64),
    '11111111-aaaa-4111-8111-111111111111',
    'aaaa1111-1111-4111-8111-111111111111',
    now() - interval '20 minutes', now() - interval '10 minutes', 1, 0
  ),
  (
    '22223333-1111-4111-8111-111111111111',
    repeat('3', 64),
    '11111111-aaaa-4111-8111-111111111111',
    'aaaa1111-1111-4111-8111-111111111111',
    now(), now() + interval '10 minutes', 2, 0
  );

update public.document_upload_tokens
set revoked_at = now()
where id = '22223333-1111-4111-8111-111111111111';

-- Token TTL is capped at 1800 seconds (30 minutes).
do $$
begin
  begin
    insert into public.document_upload_tokens (
      token_hash, request_id, customer_id, created_at, expires_at
    )
    values (
      repeat('9', 64),
      '11111111-aaaa-4111-8111-111111111111',
      'aaaa1111-1111-4111-8111-111111111111',
      now(), now() + interval '31 minutes'
    );
    raise exception 'oversized token TTL must fail';
  exception
    when check_violation then null;
  end;
end
$$;

-- The request creation trigger produced a customer notification and audit event.
do $$
begin
  if not exists (
    select 1 from public.customer_notifications
    where customer_id = 'aaaa1111-1111-4111-8111-111111111111'
      and kind = 'document_request'
      and source_id = '11111111-aaaa-4111-8111-111111111111'
  ) then
    raise exception 'request creation did not notify the customer';
  end if;

  if not exists (
    select 1 from public.document_request_events
    where request_id = '11111111-aaaa-4111-8111-111111111111'
      and event = 'created'
  ) then
    raise exception 'request creation event missing';
  end if;

  if (
    select count(*) from public.document_request_events
    where request_id = '11111111-aaaa-4111-8111-111111111111'
      and event = 'token_issued'
  ) <> 3 then
    raise exception 'each issued upload token must produce a token_issued event';
  end if;

  if exists (
    select 1 from public.document_request_events
    where request_id = '11111111-aaaa-4111-8111-111111111111'
      and event = 'token_issued'
      and (
        detail ? 'token_hash'
        or detail::text like '%' || repeat('1', 64) || '%'
        or detail::text like '%' || repeat('2', 64) || '%'
        or detail::text like '%' || repeat('3', 64) || '%'
      )
  ) then
    raise exception 'token_issued audit detail must not leak token hashes';
  end if;
end
$$;

-- Customer RLS: own request visible; other customer sees nothing; tokens are
-- not readable by authenticated.
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'aaaa7777-7777-4777-8777-777777777771',
    'role', 'authenticated'
  )::text,
  true
);

do $$
begin
  if (select count(*) from public.document_requests) <> 1 then
    raise exception 'customer should see exactly the own request';
  end if;

  if (select count(*) from public.document_request_items) <> 2 then
    raise exception 'customer should see own request items';
  end if;

  if (select count(*) from public.requirement_sets) <> 1 then
    raise exception 'customer should see own requirement set';
  end if;

  if (select count(*) from public.requirement_items) <> 2 then
    raise exception 'customer should see own requirement items';
  end if;

  if (select count(*) from public.gap_reports) <> 1 then
    raise exception 'customer should see own gap report';
  end if;

  if has_table_privilege('authenticated', 'public.document_upload_tokens', 'SELECT') then
    raise exception 'authenticated must not read upload token hashes';
  end if;

  if has_table_privilege('authenticated', 'public.document_request_events', 'SELECT') then
    raise exception 'authenticated must not read internal request events';
  end if;

  if has_function_privilege(
    'authenticated',
    'public.document_upload_token_redeem(text, uuid)',
    'EXECUTE'
  ) then
    raise exception 'authenticated must not execute token redemption directly';
  end if;
end
$$;

reset role;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'aaaa7777-7777-4777-8777-777777777772',
    'role', 'authenticated'
  )::text,
  true
);
set local role authenticated;

do $$
begin
  if (select count(*) from public.document_requests) <> 0 then
    raise exception 'another customer must not see the request';
  end if;

  if (select count(*) from public.requirement_sets) <> 0 then
    raise exception 'another customer must not see the requirement set';
  end if;
end
$$;

-- Staff RLS: owner sees the request; operator with assignment and active
-- documents.read grant sees it; revoking the grant hides it.
reset role;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'aaaa7777-7777-4777-8777-777777777771',
    'role', 'authenticated'
  )::text,
  true
);
set local role authenticated;

do $$
begin
  if (select count(*) from public.document_requests) <> 1 then
    raise exception 'owner should see the tenant request';
  end if;
end
$$;

-- Trusted staff management check mirrors RLS and requires an active
-- applications.manage grant plus assignment or owner/admin role.
reset role;
do $$
begin
  if not public.document_request_staff_can_manage(
    'eeee1111-1111-4111-8111-111111111111',
    'aaaa7777-7777-4777-8777-777777777771',
    'bbbb1111-1111-4111-8111-111111111111'
  ) then
    raise exception 'owner with active applications.manage grant must be able to manage';
  end if;

  if not public.document_request_staff_can_manage(
    'eeee1111-1111-4111-8111-111111111111',
    'aaaa7777-7777-4777-8777-777777777773',
    'bbbb1111-1111-4111-8111-111111111111'
  ) then
    raise exception 'assigned operator must be able to manage';
  end if;

  if public.document_request_staff_can_manage(
    'eeee1111-1111-4111-8111-111111111111',
    'aaaa7777-7777-4777-8777-777777777773',
    'bbbb2222-2222-4222-8222-222222222222'
  ) then
    raise exception 'staff from another organization must not manage';
  end if;

  if public.document_request_staff_can_manage(
    'eeee2222-2222-4222-8222-222222222222',
    'aaaa7777-7777-4777-8777-777777777773',
    'bbbb1111-1111-4111-8111-111111111111'
  ) then
    raise exception 'application outside the organization must not be manageable';
  end if;

  if has_function_privilege(
    'authenticated',
    'public.document_request_staff_can_manage(uuid, uuid, uuid)',
    'EXECUTE'
  ) then
    raise exception 'authenticated must not execute the service-role management check';
  end if;
end
$$;

reset role;
update public.organization_members
set role = 'reviewer'
where id = 'cccc1111-1111-4111-8111-111111111111';

select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'aaaa7777-7777-4777-8777-777777777773',
    'role', 'authenticated'
  )::text,
  true
);
set local role authenticated;

do $$
begin
  if (select count(*) from public.document_requests) <> 1 then
    raise exception 'assigned operator with grant should see the request';
  end if;
end
$$;

reset role;
update public.shop_access_grants
set status = 'revoked', revoked_at = now()
where id = 'dddd3333-3333-4333-8333-333333333333';

set local role authenticated;

do $$
begin
  if (select count(*) from public.document_requests) <> 0 then
    raise exception 'revoked documents.read grant must hide the request';
  end if;
end
$$;

-- Token redemption is service-role only and auth-bound.
reset role;
grant execute on function public.document_upload_token_redeem(text, uuid) to service_role;

do $$
begin
  if public.document_request_staff_can_manage(
    'eeee1111-1111-4111-8111-111111111111',
    'aaaa7777-7777-4777-8777-777777777773',
    'bbbb1111-1111-4111-8111-111111111111'
  ) then
    raise exception 'revoked applications.manage grant must not allow management';
  end if;
end
$$;

do $$
declare
  v_result jsonb;
begin
  v_result := public.document_upload_token_redeem(
    repeat('1', 64),
    'aaaa7777-7777-4777-8777-777777777772'
  );

  if (v_result ->> 'ok')::boolean then
    raise exception 'a different customer must not redeem the token';
  end if;

  if v_result ->> 'reason' <> 'not_authorized' then
    raise exception 'wrong auth binding returned %', v_result ->> 'reason';
  end if;

  v_result := public.document_upload_token_redeem(
    repeat('1', 64),
    'aaaa7777-7777-4777-8777-777777777771'
  );

  if not (v_result ->> 'ok')::boolean
     or v_result ->> 'request_id' <> '11111111-aaaa-4111-8111-111111111111'
     or jsonb_array_length(v_result -> 'items') <> 2
     or v_result -> 'items' -> 0 ? 'storage_path'
     or v_result ->> 'customer_id' <> 'aaaa1111-1111-4111-8111-111111111111' then
    raise exception 'valid token redemption returned an unsafe payload: %', v_result;
  end if;

  v_result := public.document_upload_token_redeem(
    repeat('1', 64),
    'aaaa7777-7777-4777-8777-777777777771'
  );

  if v_result ->> 'reason' <> 'exhausted' then
    raise exception 'single-use token was redeemable twice';
  end if;

  v_result := public.document_upload_token_redeem(
    repeat('2', 64),
    'aaaa7777-7777-4777-8777-777777777771'
  );

  if v_result ->> 'reason' <> 'expired' then
    raise exception 'expired token was accepted';
  end if;

  v_result := public.document_upload_token_redeem(
    repeat('3', 64),
    'aaaa7777-7777-4777-8777-777777777771'
  );

  if v_result ->> 'reason' <> 'revoked' then
    raise exception 'revoked token was accepted';
  end if;

  begin
    perform public.document_upload_token_redeem('not-a-hash', null);
    raise exception 'invalid token hash must fail';
  exception
    when others then
      if sqlerrm not like '%document_upload_token_invalid%' then raise; end if;
  end;

  if (
    select count(*) from public.document_request_events
    where request_id = '11111111-aaaa-4111-8111-111111111111'
      and event = 'token_redeemed'
  ) <> 1 then
    raise exception 'token redemption audit event missing';
  end if;
end
$$;

-- Upload registration binds the version to the request customer/category.
insert into public.customer_documents (id, customer_id, category, status)
values
  (
    '33331111-1111-4111-8111-111111111111',
    'aaaa1111-1111-4111-8111-111111111111',
    'passport', 'active'
  ),
  (
    '33332222-2222-4222-8222-222222222222',
    'aaaa2222-2222-4222-8222-222222222222',
    'passport', 'active'
  );

insert into public.customer_document_versions (
  id, document_id, customer_id, version, sha256, mime_type, size_bytes,
  storage_bucket, storage_path
)
values
  (
    '33333333-3333-4333-8333-333333333333',
    '33331111-1111-4111-8111-111111111111',
    'aaaa1111-1111-4111-8111-111111111111',
    1, repeat('d', 64), 'application/pdf', 1024,
    'customer-document-quarantine',
    'aaaa1111-1111-4111-8111-111111111111/passport.pdf'
  ),
  (
    '33334444-4444-4444-8444-444444444444',
    '33332222-2222-4222-8222-222222222222',
    'aaaa2222-2222-4222-8222-222222222222',
    1, repeat('e', 64), 'application/pdf', 1024,
    'customer-document-quarantine',
    'aaaa2222-2222-4222-8222-222222222222/passport.pdf'
  );

do $$
declare
  v_result jsonb;
begin
  begin
    perform public.document_request_register_upload(
      '11111111-aaaa-4111-8111-111111111111',
      'ffff2222-2222-4222-8222-222222222222',
      '33334444-4444-4444-8444-444444444444'
    );
    raise exception 'another customer document must not satisfy the request';
  exception
    when others then
      if sqlerrm not like '%document_request_upload_mismatch%' then raise; end if;
  end;

  v_result := public.document_request_register_upload(
    '11111111-aaaa-4111-8111-111111111111',
    'ffff2222-2222-4222-8222-222222222222',
    '33333333-3333-4333-8333-333333333333'
  );

  if v_result ->> 'status' <> 'scan_pending' then
    raise exception 'upload registration did not move the item to scan_pending';
  end if;

  if (
    select status from public.document_request_items
    where id = '11111111-bbbb-4111-8111-111111111111'
  ) <> 'scan_pending' then
    raise exception 'request item was not updated';
  end if;
end
$$;

-- Refresh cannot mark a pending/error scan ready; clean + active + unexpired
-- marks the request ready exactly once and sets resume=true.
do $$
declare
  v_result jsonb;
  v_ready_events integer;
begin
  v_result := public.document_request_refresh('11111111-aaaa-4111-8111-111111111111');

  if v_result ->> 'status' <> 'scan_pending'
     or (v_result ->> 'ready_items')::integer <> 0 then
    raise exception 'pending scan must not mark any item ready';
  end if;

  update public.customer_document_versions
  set scan_status = 'clean',
      clean_storage_bucket = 'customer-document-vault',
      clean_storage_path =
        'aaaa1111-1111-4111-8111-111111111111/clean/passport.pdf',
      scan_engine = 'clamav',
      scan_checked_at = now()
  where id = '33333333-3333-4333-8333-333333333333';

  update public.customer_documents
  set current_version_id = '33333333-3333-4333-8333-333333333333'
  where id = '33331111-1111-4111-8111-111111111111';

  v_result := public.document_request_refresh('11111111-aaaa-4111-8111-111111111111');

  if v_result ->> 'status' <> 'partially_ready'
     or (v_result ->> 'ready_items')::integer <> 1 then
    raise exception 'one clean document must not complete a two-item request';
  end if;

  update public.document_request_items
  set status = 'cancelled'
  where id = '11111111-cccc-4111-8111-111111111111';

  v_result := public.document_request_refresh('11111111-aaaa-4111-8111-111111111111');

  if v_result ->> 'status' <> 'ready' or not (v_result ->> 'resume')::boolean then
    raise exception 'all-ready request must resume the workflow';
  end if;

  select count(*) into v_ready_events
  from public.document_request_events
  where request_id = '11111111-aaaa-4111-8111-111111111111'
    and event = 'request_ready';

  if v_ready_events <> 1 then
    raise exception 'ready notification event must be emitted exactly once';
  end if;

  perform public.document_request_refresh('11111111-aaaa-4111-8111-111111111111');

  select count(*) into v_ready_events
  from public.document_request_events
  where request_id = '11111111-aaaa-4111-8111-111111111111'
    and event = 'request_ready';

  if v_ready_events <> 1 then
    raise exception 'repeat refresh must not duplicate ready events';
  end if;
end
$$;

-- Expired request rejects token redemption and upload registration.
insert into public.document_upload_tokens (
  token_hash, request_id, customer_id, created_at, expires_at
)
values (
  repeat('4', 64),
  '11111111-aaaa-4111-8111-111111111111',
  'aaaa1111-1111-4111-8111-111111111111',
  now(), now() + interval '10 minutes'
);

do $$
declare
  v_result jsonb;
begin
  update public.document_requests
  set created_at = now() - interval '2 days',
      expires_at = now() - interval '1 day'
  where id = '11111111-aaaa-4111-8111-111111111111';

  v_result := public.document_upload_token_redeem(
    repeat('4', 64),
    'aaaa7777-7777-4777-8777-777777777771'
  );

  if v_result ->> 'reason' <> 'request_expired' then
    raise exception 'expired request token redemption was not rejected';
  end if;

  begin
    perform public.document_request_register_upload(
      '11111111-aaaa-4111-8111-111111111111',
      'ffff2222-2222-4222-8222-222222222222',
      '33333333-3333-4333-8333-333333333333'
    );
    raise exception 'upload into an expired request must fail';
  exception
    when others then
      if sqlerrm not like '%document_request_closed%' then raise; end if;
  end;
end
$$;

-- Completed requests cannot be cancelled.
do $$
begin
  begin
    perform public.document_request_cancel('11111111-aaaa-4111-8111-111111111111');
    raise exception 'ready request cancellation must fail';
  exception
    when others then
      if sqlerrm not like '%document_request_ready%' then raise; end if;
  end;
end
$$;

-- A fresh open request can be cancelled terminally; cancellation revokes all
-- outstanding upload tokens and emits request_cancelled once.
insert into public.document_requests (
  id, tenant_id, shop_id, customer_id, application_id, requirement_set_id,
  gap_report_id, status, expires_at
)
values (
  '11111111-dddd-4111-8111-111111111111',
  'bbbb1111-1111-4111-8111-111111111111',
  'dddd2222-2222-4222-8222-222222222222',
  'aaaa1111-1111-4111-8111-111111111111',
  'eeee1111-1111-4111-8111-111111111111',
  'ffff1111-1111-4111-8111-111111111111',
  'ffff4444-4444-4444-8444-444444444444',
  'open',
  now() + interval '7 days'
);

insert into public.document_request_items (
  id, request_id, requirement_item_id, status, document_category
)
values (
  '11111111-eeee-4111-8111-111111111111',
  '11111111-dddd-4111-8111-111111111111',
  'ffff2222-2222-4222-8222-222222222222',
  'pending', 'passport'
);

insert into public.document_upload_tokens (
  id, token_hash, request_id, customer_id, created_at, expires_at, max_uses
)
values (
  '22224444-1111-4111-8111-111111111111',
  repeat('5', 64),
  '11111111-dddd-4111-8111-111111111111',
  'aaaa1111-1111-4111-8111-111111111111',
  now(), now() + interval '10 minutes', 2
);

do $$
declare
  v_result jsonb;
begin
  v_result := public.document_request_cancel('11111111-dddd-4111-8111-111111111111');

  if v_result ->> 'status' <> 'cancelled'
     or (v_result ->> 'total_items')::integer <> 1 then
    raise exception 'cancel returned unexpected result: %', v_result;
  end if;

  if (
    select status from public.document_requests
    where id = '11111111-dddd-4111-8111-111111111111'
  ) <> 'cancelled' then
    raise exception 'request was not cancelled';
  end if;

  if (
    select status from public.document_request_items
    where id = '11111111-eeee-4111-8111-111111111111'
  ) <> 'cancelled' then
    raise exception 'request items were not cancelled';
  end if;

  if (
    select revoked_at is not null from public.document_upload_tokens
    where id = '22224444-1111-4111-8111-111111111111'
  ) is not true then
    raise exception 'outstanding tokens must be revoked on cancellation';
  end if;

  v_result := public.document_request_cancel('11111111-dddd-4111-8111-111111111111');

  if v_result ->> 'status' <> 'cancelled' then
    raise exception 'cancel must be idempotent';
  end if;

  if (
    select count(*) from public.document_request_events
    where request_id = '11111111-dddd-4111-8111-111111111111'
      and event = 'request_cancelled'
  ) <> 1 then
    raise exception 'request_cancelled event must be emitted once';
  end if;

  v_result := public.document_upload_token_redeem(
    repeat('5', 64),
    'aaaa7777-7777-4777-8777-777777777771'
  );

  if v_result ->> 'reason' <> 'revoked' then
    raise exception 'cancelled request token must be revoked';
  end if;
end
$$;

-- Time-based expiry is persisted by refresh, and repeated refresh is stable.
insert into public.document_requests (
  id, tenant_id, shop_id, customer_id, application_id, requirement_set_id,
  gap_report_id, status, expires_at
)
values (
  '11111111-ffff-4111-8111-111111111111',
  'bbbb1111-1111-4111-8111-111111111111',
  'dddd2222-2222-4222-8222-222222222222',
  'aaaa1111-1111-4111-8111-111111111111',
  'eeee1111-1111-4111-8111-111111111111',
  'ffff1111-1111-4111-8111-111111111111',
  'ffff4444-4444-4444-8444-444444444444',
  'open',
  now() + interval '1 day'
);

insert into public.document_request_items (
  id, request_id, requirement_item_id, status, document_category
)
values (
  '11111111-ffff-4111-8111-111111111112',
  '11111111-ffff-4111-8111-111111111111',
  'ffff2222-2222-4222-8222-222222222222',
  'pending', 'passport'
);

update public.document_requests
set created_at = now() - interval '2 days',
    expires_at = now() - interval '1 day'
where id = '11111111-ffff-4111-8111-111111111111';

do $$
declare
  v_result jsonb;
begin
  v_result := public.document_request_refresh('11111111-ffff-4111-8111-111111111111');

  if v_result ->> 'status' <> 'expired'
     or (v_result ->> 'total_items')::integer <> 1
     or (v_result ->> 'resume')::boolean then
    raise exception 'refresh did not persist expiry: %', v_result;
  end if;

  if (
    select status from public.document_requests
    where id = '11111111-ffff-4111-8111-111111111111'
  ) <> 'expired' then
    raise exception 'expired request status was not persisted';
  end if;

  if (
    select count(*) from public.document_request_events
    where request_id = '11111111-ffff-4111-8111-111111111111'
      and event = 'request_expired'
  ) <> 1 then
    raise exception 'request_expired event missing';
  end if;

  v_result := public.document_request_refresh('11111111-ffff-4111-8111-111111111111');

  if (
    select count(*) from public.document_request_events
    where request_id = '11111111-ffff-4111-8111-111111111111'
      and event = 'request_expired'
  ) <> 1 then
    raise exception 'repeat refresh duplicated request_expired event';
  end if;
end
$$;

-- Step 2 customer-session flow and scan-promotion trigger.
--
-- A version uploaded through the authenticated customer RPC is recorded as
-- scan_pending; when the scanner later marks the version clean the trigger
-- refreshes the bound request automatically without another explicit API call.
insert into public.customer_document_versions (
  id, document_id, customer_id, version, sha256, mime_type, size_bytes,
  storage_bucket, storage_path
)
values (
  '33335555-5555-4555-8555-555555555555',
  '33331111-1111-4111-8111-111111111111',
  'aaaa1111-1111-4111-8111-111111111111',
  2, repeat('f', 64), 'application/pdf', 2048,
  'customer-document-quarantine',
  'aaaa1111-1111-4111-8111-111111111111/passport-v2.pdf'
);

insert into public.document_requests (
  id, tenant_id, shop_id, customer_id, application_id, requirement_set_id,
  gap_report_id, status, expires_at
)
values (
  '11111111-9999-4111-8111-111111111111',
  'bbbb1111-1111-4111-8111-111111111111',
  'dddd2222-2222-4222-8222-222222222222',
  'aaaa1111-1111-4111-8111-111111111111',
  'eeee1111-1111-4111-8111-111111111111',
  'ffff1111-1111-4111-8111-111111111111',
  'ffff4444-4444-4444-8444-444444444444',
  'open',
  now() + interval '7 days'
);

insert into public.document_request_items (
  id, request_id, requirement_item_id, status, document_category
)
values (
  '11111111-9999-4111-8111-111111111112',
  '11111111-9999-4111-8111-111111111111',
  'ffff2222-2222-4222-8222-222222222222',
  'pending', 'passport'
);

insert into public.document_upload_tokens (
  id, token_hash, request_id, customer_id, created_at, expires_at, max_uses
)
values (
  '22225555-5555-4555-8555-555555555555',
  repeat('6', 64),
  '11111111-9999-4111-8111-111111111111',
  'aaaa1111-1111-4111-8111-111111111111',
  now(), now() + interval '10 minutes', 1
);

-- Customer 1 opens the single-use link and registers the upload from their own
-- authenticated session.
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'aaaa7777-7777-4777-8777-777777777771',
    'role', 'authenticated'
  )::text,
  true
);
set local role authenticated;

do $$
declare
  v_result jsonb;
begin
  if has_function_privilege(
    'anon',
    'public.customer_document_request_redeem(text)',
    'EXECUTE'
  ) or has_function_privilege(
    'anon',
    'public.customer_document_request_register_upload(text, uuid, uuid, uuid)',
    'EXECUTE'
  ) or has_function_privilege(
    'anon',
    'public.customer_document_request_view(uuid)',
    'EXECUTE'
  ) then
    raise exception 'anon must not execute customer document request RPCs';
  end if;

  v_result := public.customer_document_request_redeem(repeat('6', 64));

  if not (v_result ->> 'ok')::boolean
     or v_result ->> 'request_id' <> '11111111-9999-4111-8111-111111111111'
     or v_result ->> 'customer_id' <> 'aaaa1111-1111-4111-8111-111111111111'
     or jsonb_array_length(v_result -> 'items') <> 1
     or v_result -> 'items' -> 0 ? 'storage_path' then
    raise exception 'customer redeem returned an unsafe payload: %', v_result;
  end if;

  v_result := public.customer_document_request_redeem(repeat('6', 64));

  if v_result ->> 'reason' <> 'exhausted' then
    raise exception 'single-use customer token was redeemable twice';
  end if;

  begin
    perform public.customer_document_request_register_upload(
      repeat('6', 64),
      '11111111-9999-4111-8111-111111111111',
      'ffff2222-2222-4222-8222-222222222222',
      '33334444-4444-4444-8444-444444444444'
    );
    raise exception 'foreign document version must not satisfy the customer upload';
  exception
    when others then
      if sqlerrm not like '%document_request_upload_mismatch%' then raise; end if;
  end;

  v_result := public.customer_document_request_register_upload(
    repeat('6', 64),
    '11111111-9999-4111-8111-111111111111',
    'ffff2222-2222-4222-8222-222222222222',
    '33335555-5555-4555-8555-555555555555'
  );

  if v_result ->> 'status' <> 'scan_pending' then
    raise exception 'customer upload registration did not return scan_pending';
  end if;

  if (
    select resolved_document_version_id
    from public.document_request_items
    where id = '11111111-9999-4111-8111-111111111112'
  ) <> '33335555-5555-4555-8555-555555555555' then
    raise exception 'customer upload registration did not bind the version';
  end if;
end
$$;

-- Customer 2 cannot redeem or upload against customer 1's request.
reset role;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'aaaa7777-7777-4777-8777-777777777772',
    'role', 'authenticated'
  )::text,
  true
);
set local role authenticated;

do $$
declare
  v_result jsonb;
begin
  v_result := public.customer_document_request_redeem(repeat('6', 64));

  if (v_result ->> 'ok')::boolean or v_result ->> 'reason' <> 'invalid' then
    raise exception 'cross-customer token redemption was not rejected: %', v_result;
  end if;

  begin
    perform public.customer_document_request_register_upload(
      repeat('6', 64),
      '11111111-9999-4111-8111-111111111111',
      'ffff2222-2222-4222-8222-222222222222',
      '33335555-5555-4555-8555-555555555555'
    );
    raise exception 'cross-customer upload registration must fail';
  exception
    when others then
      if sqlerrm not like '%document_upload_token_invalid%' then raise; end if;
  end;

  v_result := public.customer_document_request_view('11111111-9999-4111-8111-111111111111');

  if (v_result ->> 'ok')::boolean or v_result ->> 'reason' <> 'invalid' then
    raise exception 'cross-customer request view was not rejected: %', v_result;
  end if;
end
$$;

-- Scanner promotion to clean refreshes the request through the trigger.
reset role;
update public.customer_document_versions
set scan_status = 'clean',
    clean_storage_bucket = 'customer-document-vault',
    clean_storage_path =
      'aaaa1111-1111-4111-8111-111111111111/clean/passport-v2.pdf',
    scan_engine = 'clamav',
    scan_checked_at = now()
where id = '33335555-5555-4555-8555-555555555555';

do $$
begin
  if (
    select status from public.document_requests
    where id = '11111111-9999-4111-8111-111111111111'
  ) <> 'ready' then
    raise exception 'clean scan promotion did not advance the request to ready';
  end if;

  if (
    select status from public.document_request_items
    where id = '11111111-9999-4111-8111-111111111112'
  ) <> 'ready' then
    raise exception 'clean scan promotion did not advance the request item';
  end if;

  if (
    select count(*) from public.document_request_events
    where request_id = '11111111-9999-4111-8111-111111111111'
      and event = 'request_ready'
  ) <> 1 then
    raise exception 'triggered request_ready event must be emitted once';
  end if;

  if not exists (
    select 1 from public.customer_notifications
    where customer_id = 'aaaa1111-1111-4111-8111-111111111111'
      and kind = 'document_request'
      and source_id = '11111111-9999-4111-8111-111111111111'
  ) then
    raise exception 'triggered ready request did not notify the customer';
  end if;
end
$$;

-- Customer 1 sees only the safe status view after the scan completes.
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'aaaa7777-7777-4777-8777-777777777771',
    'role', 'authenticated'
  )::text,
  true
);
set local role authenticated;

do $$
declare
  v_result jsonb;
begin
  v_result := public.customer_document_request_view('11111111-9999-4111-8111-111111111111');

  if not (v_result ->> 'ok')::boolean
     or v_result ->> 'status' <> 'ready'
     or jsonb_array_length(v_result -> 'items') <> 1
     or v_result -> 'items' -> 0 ->> 'status' <> 'ready'
     or v_result -> 'items' -> 0 ? 'storage_path'
     or v_result ? 'token_hash' then
    raise exception 'customer request view returned unexpected data: %', v_result;
  end if;

  v_result := public.customer_document_request_view('11111111-aaaa-4111-8111-111111111111');

  if (v_result ->> 'ok')::boolean or v_result ->> 'reason' <> 'request_expired' then
    raise exception 'expired request view was not rejected: %', v_result;
  end if;

  if has_function_privilege(
    'authenticated',
    'public.document_request_refresh_for_version()',
    'EXECUTE'
  ) then
    raise exception 'authenticated must not execute the scan refresh trigger function';
  end if;
end
$$;

reset role;

rollback;
