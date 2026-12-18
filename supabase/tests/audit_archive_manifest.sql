-- Local rollback-only test for immutable audit archival manifest (Step 8).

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

insert into public.organizations (id, name, slug)
values
  ('11111111-1111-4111-8111-111111111111', 'Audit Org One', 'audit-org-one'),
  ('22222222-2222-4222-8222-222222222222', 'Audit Org Two', 'audit-org-two');

insert into public.organization_members (
  id, organization_id, auth_user_id, display_name, role, status
)
values
  (
    '33333333-3333-4333-8333-333333333333',
    '11111111-1111-4111-8111-111111111111',
    '44444444-4444-4444-8444-444444444444',
    'Owner One', 'owner', 'active'
  ),
  (
    '55555555-5555-4555-8555-555555555555',
    '22222222-2222-4222-8222-222222222222',
    '66666666-6666-4666-8666-666666666666',
    'Owner Two', 'owner', 'active'
  );

insert into public.organization_audit_events (
  organization_id, actor_type, action, target_type, target_id, metadata, created_at
)
values
  (
    '11111111-1111-4111-8111-111111111111', 'system',
    'test.event_one', 'test', 'target-1', '{"safe":true}'::jsonb,
    '2026-12-01T10:00:00.000Z'
  ),
  (
    '11111111-1111-4111-8111-111111111111', 'system',
    'test.event_two', 'test', 'target-2', '{"safe":true}'::jsonb,
    '2026-12-02T10:00:00.000Z'
  ),
  (
    '22222222-2222-4222-8222-222222222222', 'system',
    'test.other_org', 'test', 'target-3', '{}'::jsonb,
    '2026-12-01T10:00:00.000Z'
  );

reset role;

do $$
declare
  v_result jsonb;
  v_archive_id uuid;
  v_before_count integer;
begin
  if has_function_privilege(
    'authenticated',
    'public.organization_audit_archive_range(uuid, timestamptz, integer)',
    'EXECUTE'
  ) or has_table_privilege('authenticated', 'public.organization_audit_archives', 'INSERT') then
    raise exception 'authenticated must not execute/write audit archival';
  end if;

  if has_function_privilege(
    'anon',
    'public.organization_audit_archive_range(uuid, timestamptz, integer)',
    'EXECUTE'
  ) then
    raise exception 'anon must not execute audit archival';
  end if;

  select count(*) into v_before_count
  from public.organization_audit_events
  where organization_id = '11111111-1111-4111-8111-111111111111';

  v_result := public.organization_audit_archive_range(
    '11111111-1111-4111-8111-111111111111',
    '2026-12-03T00:00:00.000Z',
    100
  );

  v_archive_id := (v_result ->> 'archive_id')::uuid;

  if not (v_result ->> 'ok')::boolean
     or (v_result ->> 'event_count')::integer <> 2
     or v_result ->> 'events_sha256' !~ '^[0-9a-f]{64}$' then
    raise exception 'audit archive manifest invalid: %', v_result;
  end if;

  if (select count(*) from public.organization_audit_events
      where organization_id = '11111111-1111-4111-8111-111111111111') <> v_before_count + 1 then
    raise exception 'audit archive must keep source events and append archive audit event';
  end if;

  if not exists (
    select 1 from public.organization_audit_events
    where action = 'audit.archived'
      and metadata ->> 'archive_id' = v_archive_id::text
  ) then
    raise exception 'audit.archived event missing';
  end if;

  begin
    update public.organization_audit_archives
    set event_count = 99
    where id = v_archive_id;
    raise exception 'audit archive manifest must be immutable';
  exception
    when others then
      if sqlerrm not like '%audit_archive_immutable%' then raise; end if;
  end;

  begin
    perform public.organization_audit_archive_range(
      '11111111-1111-4111-8111-111111111111',
      '2020-01-01T00:00:00.000Z',
      100
    );
    raise exception 'empty audit range must fail';
  exception
    when others then
      if sqlerrm not like '%audit_archive_empty%' then raise; end if;
  end;
end
$$;

-- Owner/Admin RLS visibility: own org archive visible, other org invisible.
reset role;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', '44444444-4444-4444-8444-444444444444',
    'role', 'authenticated'
  )::text,
  true
);

do $$
begin
  if (select count(*) from public.organization_audit_archives) <> 1 then
    raise exception 'own org audit archive should be visible to owner';
  end if;
end
$$;

reset role;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', '66666666-6666-4666-8666-666666666666',
    'role', 'authenticated'
  )::text,
  true
);

do $$
begin
  if (select count(*) from public.organization_audit_archives) <> 0 then
    raise exception 'other org audit archive must not be visible';
  end if;
end
$$;

reset role;
rollback;
