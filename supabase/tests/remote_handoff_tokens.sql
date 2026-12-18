-- Local rollback-only test for hash-only remote handoff token issue/redeem,
-- expiry/replay/cross-customer rejection, customer RPC, audit and privileges.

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

create temp table test_ids (name text primary key, id uuid) on commit drop;
grant select, insert on test_ids to authenticated;

insert into public.customer_identities (id, status)
values
  ('c1111111-1111-4111-8111-111111111111', 'active'),
  ('c2222222-2222-4222-8222-222222222222', 'active');

insert into public.customer_auth_identities (customer_id, auth_user_id)
values
  ('c1111111-1111-4111-8111-111111111111', 'a1111111-1111-4111-8111-111111111111'),
  ('c2222222-2222-4222-8222-222222222222', 'a2222222-2222-4222-8222-222222222222');

insert into public.organizations (id, name, slug)
values ('bbbb1111-1111-4111-8111-111111111111', 'Remote Handoff Org', 'remote-handoff-org');

insert into public.organization_members (
  id, organization_id, auth_user_id, display_name, role, status
)
values (
  'cccc1111-1111-4111-8111-111111111111',
  'bbbb1111-1111-4111-8111-111111111111',
  'd1111111-1111-4111-8111-111111111111',
  'Owner', 'owner', 'active'
);

insert into public.applications (
  id, customer_id, tenant_id, title, destination_name, status
)
values (
  'eeee1111-1111-4111-8111-111111111111',
  'c1111111-1111-4111-8111-111111111111',
  'bbbb1111-1111-4111-8111-111111111111',
  'Remote Handoff Application',
  'Example University',
  'draft'
);

insert into public.automation_jobs (
  id, tenant_id, customer_id, application_id, operator_member_id,
  status, instruction_text, instruction_hash, idempotency_key, plan_json
)
values (
  'f1111111-1111-4111-8111-111111111111',
  'bbbb1111-1111-4111-8111-111111111111',
  'c1111111-1111-4111-8111-111111111111',
  'eeee1111-1111-4111-8111-111111111111',
  'cccc1111-1111-4111-8111-111111111111',
  'awaiting_human_handoff',
  'Apply for remote handoff test',
  repeat('a', 64),
  'remote-handoff-job-0001',
  '{"readyForPlanning":true}'::jsonb
);

insert into test_ids values ('app1', 'eeee1111-1111-4111-8111-111111111111');
insert into test_ids values ('job1', 'f1111111-1111-4111-8111-111111111111');

-- Create an assisted and a remote handoff; assisted must reject token issue.
do $$
declare
  v_result jsonb;
  v_remote uuid;
begin
  v_result := public.human_handoff_create(
    'bbbb1111-1111-4111-8111-111111111111',
    'c1111111-1111-4111-8111-111111111111',
    (select id from test_ids where name = 'app1'),
    (select id from test_ids where name = 'job1'),
    'otp_mfa',
    'OTP requires a human step',
    'remote_handoff',
    'Complete the OTP privately.',
    now() + interval '15 minutes'
  );
  v_remote := (v_result ->> 'id')::uuid;
  insert into test_ids values ('remote1', v_remote);

  v_result := public.human_handoff_create(
    'bbbb1111-1111-4111-8111-111111111111',
    'c1111111-1111-4111-8111-111111111111',
    (select id from test_ids where name = 'app1'),
    (select id from test_ids where name = 'job1'),
    'captcha',
    'CAPTCHA requires a human step',
    'assisted_kiosk',
    null,
    now() + interval '15 minutes'
  );
  insert into test_ids values ('assisted1', (v_result ->> 'id')::uuid);
end
$$;

reset role;

do $$
declare
  v_remote uuid := (select id from test_ids where name = 'remote1');
  v_assisted uuid := (select id from test_ids where name = 'assisted1');
  v_hash text := repeat('b', 64);
  v_result jsonb;
begin
  if has_table_privilege('authenticated', 'public.human_handoff_tokens', 'INSERT')
     or has_function_privilege('authenticated', 'public.human_handoff_issue_remote_token(uuid, text, timestamptz)', 'EXECUTE')
     or has_function_privilege('anon', 'public.customer_human_handoff_complete_remote(uuid, text, text)', 'EXECUTE') then
    raise exception 'handoff token write/privilege boundary violated';
  end if;

  begin
    perform public.human_handoff_issue_remote_token(
      v_assisted, v_hash, now() + interval '5 minutes'
    );
    raise exception 'assisted handoff must not issue remote token';
  exception
    when others then
      if sqlerrm not like '%human_handoff_mode_invalid%' then raise; end if;
  end;

  begin
    perform public.human_handoff_issue_remote_token(
      v_remote, v_hash, now() + interval '30 minutes'
    );
    raise exception 'token beyond handoff expiry must fail';
  exception
    when others then
      if sqlerrm not like '%human_handoff_token_expiry_invalid%' then raise; end if;
  end;

  v_result := public.human_handoff_issue_remote_token(
    v_remote, v_hash, now() + interval '5 minutes'
  );

  if not (v_result ->> 'ok')::boolean or v_result ->> 'handoff_id' <> v_remote::text then
    raise exception 'remote token issue failed: %', v_result;
  end if;

  if (select count(*) from public.human_handoff_tokens where token_hash = v_hash) <> 1 then
    raise exception 'remote token hash not stored';
  end if;

  -- Wrong customer cannot redeem even with the correct hash.
  begin
    perform public.human_handoff_redeem_remote_token(
      v_remote,
      'c2222222-2222-4222-8222-222222222222',
      v_hash,
      'a2222222-2222-4222-8222-222222222222',
      null
    );
    raise exception 'cross-customer remote redemption must fail';
  exception
    when others then
      if sqlerrm not like '%human_handoff_not_found%' then raise; end if;
  end;

  -- Wrong hash is rejected.
  begin
    perform public.human_handoff_redeem_remote_token(
      v_remote,
      'c1111111-1111-4111-8111-111111111111',
      repeat('c', 64),
      'a1111111-1111-4111-8111-111111111111',
      null
    );
    raise exception 'wrong token hash must fail';
  exception
    when others then
      if sqlerrm not like '%human_handoff_token_invalid%' then raise; end if;
  end;

  if not exists (
    select 1 from public.organization_audit_events
    where action = 'handoff.remote_token_issued'
      and target_id = v_remote::text
  ) then
    raise exception 'remote token issue audit event missing';
  end if;
end
$$;

-- Customer authenticated session completes remote handoff via hashed token.
reset role;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'a1111111-1111-4111-8111-111111111111',
    'role', 'authenticated'
  )::text,
  true
);

do $$
declare
  v_remote uuid := (select id from test_ids where name = 'remote1');
  v_hash text := repeat('b', 64);
  v_result jsonb;
begin
  v_result := public.customer_human_handoff_complete_remote(
    v_remote, v_hash, repeat('d', 64)
  );

  if not (v_result ->> 'ok')::boolean
     or v_result ->> 'status' <> 'completed'
     or v_result ->> 'completed_at' is null then
    raise exception 'customer remote handoff completion failed: %', v_result;
  end if;

  begin
    perform public.customer_human_handoff_complete_remote(v_remote, v_hash, null);
    raise exception 'remote token replay must fail';
  exception
    when others then
      if sqlerrm not like '%human_handoff_not_active%'
         and sqlerrm not like '%human_handoff_token_invalid%' then
        raise;
      end if;
  end;
end
$$;

reset role;

do $$
declare
  v_remote uuid := (select id from test_ids where name = 'remote1');
begin
  if (
    select status from public.human_handoff_sessions where id = v_remote
  ) <> 'completed' then
    raise exception 'remote handoff status not completed';
  end if;

  if (
    select consumed_at from public.human_handoff_tokens where handoff_id = v_remote
  ) is null then
    raise exception 'remote token consumed_at not set';
  end if;

  if not exists (
    select 1 from public.organization_audit_events
    where action = 'handoff.remote_token_redeemed'
      and target_id = v_remote::text
  ) then
    raise exception 'remote token redeem audit event missing';
  end if;
end
$$;

rollback;
