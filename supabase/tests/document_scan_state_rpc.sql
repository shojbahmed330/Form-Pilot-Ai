-- Local rollback-only test for the trusted document scan-state RPCs.

begin;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin bypassrls;
  end if;
end
$$;

grant usage on schema public to service_role;

insert into public.customer_identities (id, status)
values ('aaaa1111-1111-4111-8111-111111111111', 'active');

insert into public.customer_documents (id, customer_id, category, status)
values (
  'aaaa2222-2222-4222-8222-222222222222',
  'aaaa1111-1111-4111-8111-111111111111',
  'passport',
  'active'
);

insert into public.customer_document_versions (
  id, document_id, customer_id, version, sha256, mime_type, size_bytes,
  storage_bucket, storage_path
)
values (
  'aaaa3333-3333-4333-8333-333333333333',
  'aaaa2222-2222-4222-8222-222222222222',
  'aaaa1111-1111-4111-8111-111111111111',
  1,
  repeat('a', 64),
  'application/pdf',
  1024,
  'customer-document-quarantine',
  'aaaa1111-1111-4111-8111-111111111111/passport.pdf'
);

update public.customer_documents
set current_version_id = 'aaaa3333-3333-4333-8333-333333333333'
where id = 'aaaa2222-2222-4222-8222-222222222222';

insert into public.customer_document_objects (customer_id, bucket, object_path)
values (
  'aaaa1111-1111-4111-8111-111111111111',
  'customer-document-quarantine',
  'aaaa1111-1111-4111-8111-111111111111/passport.pdf'
);

set local role service_role;

select public.document_scan_mark_clean(
  'aaaa3333-3333-4333-8333-333333333333',
  'clamav',
  '2026-12-15T10:00:00.000Z',
  'customer-document-vault',
  'aaaa1111-1111-4111-8111-111111111111/clean/passport-v1.pdf'
);

reset role;

do $$
declare
  v_version record;
begin
  select * into v_version
  from public.customer_document_versions
  where id = 'aaaa3333-3333-4333-8333-333333333333';

  if v_version.scan_status <> 'clean'
     or v_version.scan_engine <> 'clamav'
     or v_version.scan_checked_at is null
     or v_version.clean_storage_bucket <> 'customer-document-vault'
     or v_version.clean_storage_path <> 'aaaa1111-1111-4111-8111-111111111111/clean/passport-v1.pdf' then
    raise exception 'mark_clean did not persist scan fields';
  end if;

  if exists (
    select 1 from public.customer_document_objects
    where customer_id = 'aaaa1111-1111-4111-8111-111111111111'
      and bucket = 'customer-document-quarantine'
  ) then
    raise exception 'quarantine object index was not removed';
  end if;

  if not exists (
    select 1 from public.customer_document_objects
    where customer_id = 'aaaa1111-1111-4111-8111-111111111111'
      and bucket = 'customer-document-vault'
      and object_path = 'aaaa1111-1111-4111-8111-111111111111/clean/passport-v1.pdf'
  ) then
    raise exception 'clean object index was not inserted';
  end if;
end
$$;

set local role service_role;

-- Idempotent repeat with the same clean path.
select public.document_scan_mark_clean(
  'aaaa3333-3333-4333-8333-333333333333',
  'clamav',
  '2026-12-15T10:00:01.000Z',
  'customer-document-vault',
  'aaaa1111-1111-4111-8111-111111111111/clean/passport-v1.pdf'
);

reset role;

do $$
begin
  begin
    perform public.document_scan_mark_clean(
      'aaaa3333-3333-4333-8333-333333333333',
      'clamav',
      '2026-12-15T10:00:02.000Z',
      'customer-document-vault',
      'aaaa1111-1111-4111-8111-111111111111/clean/other.pdf'
    );
    raise exception 'different clean path must fail';
  exception
    when others then
      if sqlerrm not like '%document_already_clean%' then raise; end if;
  end;

  begin
    perform public.document_scan_mark_clean(
      'aaaa3333-3333-4333-8333-333333333333',
      'clamav',
      '2026-12-15T10:00:02.000Z',
      'customer-document-vault',
      'other-customer/clean/passport.pdf'
    );
    raise exception 'foreign clean path must fail';
  exception
    when others then
      if sqlerrm not like '%document_already_clean%'
         and sqlerrm not like '%scan_clean_path_invalid%' then raise; end if;
  end;

  begin
    perform public.document_scan_mark_blocked(
      'aaaa3333-3333-4333-8333-333333333333',
      'malicious',
      'clamav',
      '2026-12-15T10:00:03.000Z'
    );
    raise exception 'blocked must not overwrite clean';
  exception
    when others then
      if sqlerrm not like '%document_already_clean%' then raise; end if;
  end;
end
$$;

-- Version 2: blocked, then error must not downgrade it.
insert into public.customer_document_versions (
  id, document_id, customer_id, version, sha256, mime_type, size_bytes,
  storage_bucket, storage_path
)
values (
  'aaaa4444-4444-4444-8444-444444444444',
  'aaaa2222-2222-4222-8222-222222222222',
  'aaaa1111-1111-4111-8111-111111111111',
  2,
  repeat('b', 64),
  'application/pdf',
  2048,
  'customer-document-quarantine',
  'aaaa1111-1111-4111-8111-111111111111/passport-v2.pdf'
);

set local role service_role;

select public.document_scan_mark_blocked(
  'aaaa4444-4444-4444-8444-444444444444',
  'malicious',
  'clamav',
  '2026-12-15T10:00:04.000Z'
);

select public.document_scan_mark_error(
  'aaaa4444-4444-4444-8444-444444444444',
  'clamav',
  '2026-12-15T10:00:05.000Z'
);

reset role;

do $$
declare
  v_status text;
begin
  select scan_status into v_status
  from public.customer_document_versions
  where id = 'aaaa4444-4444-4444-8444-444444444444';

  if v_status <> 'malicious' then
    raise exception 'mark_error downgraded a blocked version';
  end if;
end
$$;

-- Version 3: error can be retried to clean.
insert into public.customer_document_versions (
  id, document_id, customer_id, version, sha256, mime_type, size_bytes,
  storage_bucket, storage_path
)
values (
  'aaaa5555-5555-4555-8555-555555555555',
  'aaaa2222-2222-4222-8222-222222222222',
  'aaaa1111-1111-4111-8111-111111111111',
  3,
  repeat('c', 64),
  'application/pdf',
  4096,
  'customer-document-quarantine',
  'aaaa1111-1111-4111-8111-111111111111/passport-v3.pdf'
);

set local role service_role;

select public.document_scan_mark_error(
  'aaaa5555-5555-4555-8555-555555555555',
  'clamav',
  '2026-12-15T10:00:06.000Z'
);

select public.document_scan_mark_clean(
  'aaaa5555-5555-4555-8555-555555555555',
  'clamav',
  '2026-12-15T10:00:07.000Z',
  'customer-document-vault',
  'aaaa1111-1111-4111-8111-111111111111/clean/passport-v3.pdf'
);

reset role;

do $$
declare
  v_status text;
begin
  select scan_status into v_status
  from public.customer_document_versions
  where id = 'aaaa5555-5555-4555-8555-555555555555';

  if v_status <> 'clean' then
    raise exception 'error state was not retryable to clean';
  end if;
end
$$;

rollback;
