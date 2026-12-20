-- Local rollback-only test for Decision #5 browser relay sessions/tickets.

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

insert into public.customer_identities (id, status)
values
  ('11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'active'),
  ('22222222-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'active');

insert into public.customer_auth_identities (customer_id, auth_user_id)
values
  ('11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('22222222-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

insert into public.organizations (id, name, slug)
values ('33333333-cccc-4ccc-8ccc-cccccccccccc', 'Relay Org', 'relay-org');

insert into public.shop_customer_links (id, customer_id, tenant_id, shop_id, status)
values (
  '44444444-dddd-4ddd-8ddd-dddddddddddd',
  '11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  '33333333-cccc-4ccc-8ccc-cccccccccccc',
  '55555555-eeee-4eee-8eee-eeeeeeeeeeee',
  'active'
);

insert into public.applications (id, customer_id, tenant_id, shop_id, title, destination_name, status)
values (
  '66666666-ffff-4fff-8fff-ffffffffffff',
  '11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  '33333333-cccc-4ccc-8ccc-cccccccccccc',
  '55555555-eeee-4eee-8eee-eeeeeeeeeeee',
  'Relay Application',
  'Relay Destination',
  'in_preparation'
);

insert into public.automation_jobs (
  id, tenant_id, customer_id, application_id, status,
  instruction_text, instruction_hash, idempotency_key,
  next_run_at
)
values (
  '77777777-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  '33333333-cccc-4ccc-8ccc-cccccccccccc',
  '11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  '66666666-ffff-4fff-8fff-ffffffffffff',
  'awaiting_human_handoff',
  'Apply for synthetic relay customer to Relay Program at Relay University by 2027-01-01',
  repeat('a', 64),
  'relay-e2e-job-0001',
  now()
);

insert into public.human_handoff_sessions (
  id, tenant_id, customer_id, application_id, job_id,
  handoff_type, mode, status, reason, expires_at
)
values (
  '88888888-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  '33333333-cccc-4ccc-8ccc-cccccccccccc',
  '11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  '66666666-ffff-4fff-8fff-ffffffffffff',
  '77777777-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'otp_mfa', 'remote_handoff', 'pending', 'OTP required',
  now() + interval '10 minutes'
);

do $$
begin
  if has_table_privilege('authenticated', 'public.browser_relay_sessions', 'SELECT')
     or has_table_privilege('authenticated', 'public.browser_relay_tickets', 'INSERT')
     or has_table_privilege('anon', 'public.browser_relay_sessions', 'SELECT') then
    raise exception 'browser roles must not access browser relay tables';
  end if;
  if has_function_privilege('authenticated', 'public.browser_relay_session_create(uuid, text, integer)', 'EXECUTE')
     or has_function_privilege('anon', 'public.browser_relay_ticket_verify(text, uuid)', 'EXECUTE') then
    raise exception 'browser roles must not execute relay service RPCs';
  end if;
end
$$;

do $$
declare
  v_session jsonb;
  v_ticket jsonb;
  v_verified jsonb;
  v_session_id uuid;
begin
  begin
    perform public.browser_relay_session_create(
      '88888888-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'browser-worker-1', 901
    );
    raise exception 'relay TTL above 15 minutes must fail';
  exception
    when others then
      if sqlerrm not like '%relay_session_ttl_invalid%' then raise; end if;
  end;

  v_session := public.browser_relay_session_create(
    '88888888-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'browser-worker-1', 900
  );
  v_session_id := (v_session ->> 'id')::uuid;
  if v_session ->> 'status' <> 'pending'
     or v_session ->> 'mode' <> 'remote_handoff'
     or (v_session ->> 'expires_at')::timestamptz > now() + interval '10 minutes 1 second' then
    raise exception 'relay session create invalid: %', v_session;
  end if;

  -- Only the linked customer auth identity can receive a ticket.
  begin
    perform public.browser_relay_session_issue_ticket(
      v_session_id, repeat('b', 64),
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 120
    );
    raise exception 'unrelated customer must not get relay ticket';
  exception
    when others then
      if sqlerrm not like '%relay_customer_not_authorized%' then raise; end if;
  end;

  v_ticket := public.browser_relay_session_issue_ticket(
    v_session_id, repeat('c', 64),
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 120
  );
  if v_ticket ->> 'relay_session_id' <> v_session_id::text then
    raise exception 'relay ticket linked to wrong session';
  end if;

  -- Wrong session/hash cannot verify.
  begin
    perform public.browser_relay_ticket_verify(repeat('d', 64), v_session_id);
    raise exception 'wrong ticket hash must fail';
  exception
    when others then
      if sqlerrm not like '%relay_ticket_invalid%' then raise; end if;
  end;

  v_verified := public.browser_relay_ticket_verify(repeat('c', 64), v_session_id);
  if v_verified ->> 'status' <> 'active'
     or v_verified ->> 'session_id' <> v_session_id::text
     or v_verified ->> 'customer_id' <> '11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
     or v_verified ->> 'automation_job_id' <> '77777777-aaaa-4aaa-8aaa-aaaaaaaaaaaa' then
    raise exception 'relay ticket verify failed: %', v_verified;
  end if;

  begin
    perform public.browser_relay_ticket_verify(repeat('c', 64), v_session_id);
    raise exception 'single-use ticket must not verify twice';
  exception
    when others then
      if sqlerrm not like '%relay_ticket_invalid%' then raise; end if;
  end;

  -- Revoked session cannot accept a new ticket verification.
  v_ticket := public.browser_relay_session_issue_ticket(
    v_session_id, repeat('e', 64),
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 120
  );
  perform public.browser_relay_session_revoke(v_session_id, 'operator_revoked');
  begin
    perform public.browser_relay_ticket_verify(repeat('e', 64), v_session_id);
    raise exception 'revoked session must not verify new ticket';
  exception
    when others then
      if sqlerrm not like '%relay_session_revoked%' then raise; end if;
  end;

  -- Handoff completion auto-revokes active relay sessions.
  v_session := public.browser_relay_session_create(
    '88888888-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'browser-worker-1', 300
  );
  v_session_id := (v_session ->> 'id')::uuid;
  update public.human_handoff_sessions
  set status = 'completed', completed_at = now(), completed_by_type = 'customer'
  where id = '88888888-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  if not exists (
    select 1 from public.browser_relay_sessions
    where id = v_session_id and status = 'revoked' and end_reason = 'handoff_completed'
  ) then
    raise exception 'handoff completion did not revoke relay session';
  end if;
end
$$;

rollback;
