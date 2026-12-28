-- Local rollback-only test for chat customer lookup, OTP challenge and 30-minute sessions.

begin;

insert into auth.users (id, email, raw_user_meta_data)
values
  ('a1000000-0000-4000-8000-000000000001', 'chat-customer@example.test', '{"account_type":"staff"}'::jsonb),
  ('a1000000-0000-4000-8000-000000000002', 'chat-operator@example.test', '{"account_type":"staff"}'::jsonb),
  ('a1000000-0000-4000-8000-000000000003', 'chat-reviewer@example.test', '{"account_type":"staff"}'::jsonb);

insert into public.customer_identities (id, status)
values ('b1000000-0000-4000-8000-000000000001', 'active');

insert into public.customer_auth_identities (customer_id, auth_user_id)
values ('b1000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001');

insert into public.organizations (id, name, slug)
values ('c1000000-0000-4000-8000-000000000001', 'Chat Org', 'chat-org');

insert into public.organization_members (id, organization_id, auth_user_id, display_name, role, status)
values
  ('d1000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000002', 'Chat Operator', 'operator', 'active'),
  ('d1000000-0000-4000-8000-000000000002', 'c1000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000003', 'Chat Reviewer', 'reviewer', 'active');

insert into public.customer_profile_versions (id, customer_id, version, status, created_by)
values ('e1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 1, 'verified', 'test');

insert into public.customer_profile_fields (customer_id, profile_version_id, field_name, field_value, source, status)
values
  ('b1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'full_name', 'Chat Customer', 'customer', 'verified'),
  ('b1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'phone', '01700000000', 'customer', 'verified');

do $$
begin
  if has_table_privilege('authenticated', 'public.chat_connect_challenges', 'SELECT')
     or has_table_privilege('anon', 'public.chat_connect_challenges', 'SELECT')
     or has_table_privilege('authenticated', 'public.operator_customer_sessions', 'SELECT') then
    raise exception 'browser roles must not read chat OTP/session tables directly';
  end if;
  if has_function_privilege('authenticated', 'public.chat_connect_challenge_register(uuid, uuid, uuid, uuid, text, text, text, timestamptz, integer)', 'EXECUTE')
     or has_function_privilege('anon', 'public.chat_connect_challenge_verify(uuid, uuid, text)', 'EXECUTE') then
    raise exception 'browser roles must not execute chat OTP RPCs';
  end if;
  if has_function_privilege('anon', 'public.staff_chat_find_customer(text)', 'EXECUTE') then
    raise exception 'anon must not execute customer lookup';
  end if;
  if not has_function_privilege('authenticated', 'public.staff_chat_find_customer(text)', 'EXECUTE') then
    raise exception 'authenticated staff must execute customer lookup';
  end if;
  if not has_function_privilege('service_role', 'public.chat_connect_challenge_verify(uuid, uuid, text)', 'EXECUTE') then
    raise exception 'service_role must execute chat OTP verify';
  end if;
end
$$;

set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'a1000000-0000-4000-8000-000000000002', 'role', 'authenticated')::text,
  true
);

do $$
declare
  v_result jsonb;
begin
  v_result := public.staff_chat_find_customer('chat-customer@example.test');
  if jsonb_array_length(v_result) <> 1
     or v_result -> 0 ->> 'customer_id' <> 'b1000000-0000-4000-8000-000000000001'
     or v_result -> 0 ->> 'display_name' <> 'Chat Customer'
     or v_result -> 0 ->> 'email' <> 'chat-customer@example.test' then
    raise exception 'email lookup returned unexpected payload: %', v_result;
  end if;

  v_result := public.staff_chat_find_customer('01700000000');
  if jsonb_array_length(v_result) <> 1
     or v_result -> 0 ->> 'customer_id' <> 'b1000000-0000-4000-8000-000000000001' then
    raise exception 'phone lookup returned unexpected payload: %', v_result;
  end if;

  v_result := public.staff_chat_find_customer('+8801700000000');
  if jsonb_array_length(v_result) <> 1 then
    raise exception 'international phone lookup failed: %', v_result;
  end if;

  v_result := public.staff_chat_find_customer('nobody@example.test');
  if jsonb_array_length(v_result) <> 0 then
    raise exception 'unknown email should return empty list: %', v_result;
  end if;
end
$$;

select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'a1000000-0000-4000-8000-000000000003', 'role', 'authenticated')::text,
  true
);
do $$
begin
  begin
    perform public.staff_chat_find_customer('chat-customer@example.test');
    raise exception 'reviewer must not use chat customer lookup';
  exception when others then
    if sqlerrm not like '%staff_role_not_permitted%' then raise; end if;
  end;
end
$$;

reset role;

do $$
declare
  v_org constant uuid := 'c1000000-0000-4000-8000-000000000001';
  v_operator constant uuid := 'd1000000-0000-4000-8000-000000000001';
  v_customer constant uuid := 'b1000000-0000-4000-8000-000000000001';
  v_hash_ok constant text := repeat('a', 64);
  v_hash_bad constant text := repeat('b', 64);
  v_c1 constant uuid := 'f1000000-0000-4000-8000-000000000001';
  v_c2 constant uuid := 'f1000000-0000-4000-8000-000000000002';
  v_c3 constant uuid := 'f1000000-0000-4000-8000-000000000003';
  v_c4 constant uuid := 'f1000000-0000-4000-8000-000000000004';
  v_result jsonb;
  v_session1 uuid;
  v_session2 uuid;
  v_attempt integer;
begin
  v_result := public.chat_connect_challenge_register(
    v_c1, v_org, v_operator, v_customer, 'email', 'c***@example.test',
    v_hash_ok, now() + interval '10 minutes', 5
  );
  if v_result ->> 'challenge_id' <> v_c1::text then
    raise exception 'register returned unexpected payload: %', v_result;
  end if;

  -- Cooldown blocks immediate resend.
  begin
    perform public.chat_connect_challenge_register(
      'f1000000-0000-4000-8000-000000000099', v_org, v_operator, v_customer,
      'email', 'c***@example.test', v_hash_ok, now() + interval '10 minutes', 5
    );
    raise exception 'resend within cooldown must fail';
  exception when others then
    if sqlerrm not like '%otp_resend_too_soon%' then raise; end if;
  end;

  v_result := public.chat_connect_challenge_verify(v_c1, v_operator, v_hash_bad);
  if v_result ->> 'ok' <> 'false' or v_result ->> 'error' <> 'otp_invalid' then
    raise exception 'wrong chat OTP returned unexpected payload: %', v_result;
  end if;
  if (select attempts from public.chat_connect_challenges where id = v_c1) <> 1 then
    raise exception 'wrong chat OTP did not persist attempts';
  end if;

  v_result := public.chat_connect_challenge_verify(v_c1, v_operator, v_hash_ok);
  if v_result ->> 'ok' <> 'true' then
    raise exception 'correct chat OTP failed: %', v_result;
  end if;
  v_session1 := (v_result ->> 'session_id')::uuid;

  if not exists (
    select 1 from public.operator_customer_sessions
    where id = v_session1
      and organization_id = v_org
      and operator_member_id = v_operator
      and customer_id = v_customer
      and status = 'active'
      and expires_at > now() + interval '25 minutes'
  ) then
    raise exception 'active 30-minute session missing or too short';
  end if;

  if not exists (
    select 1 from public.organization_audit_events
    where organization_id = v_org
      and action = 'customer.chat_connected'
      and target_id = v_customer::text
      and metadata ->> 'session_id' = v_session1::text
  ) then
    raise exception 'chat connected audit event missing';
  end if;

  v_result := public.chat_connect_challenge_verify(v_c1, v_operator, v_hash_ok);
  if v_result ->> 'ok' <> 'false' or v_result ->> 'error' <> 'otp_already_used' then
    raise exception 'replayed chat OTP returned unexpected payload: %', v_result;
  end if;

  -- New verification revokes previous active session for the operator.
  update public.chat_connect_challenges
  set created_at = now() - interval '1 minute'
  where id = v_c1;
  perform public.chat_connect_challenge_register(
    v_c2, v_org, v_operator, v_customer, 'sms', '+8801****000',
    v_hash_ok, now() + interval '10 minutes', 5
  );
  v_result := public.chat_connect_challenge_verify(v_c2, v_operator, v_hash_ok);
  v_session2 := (v_result ->> 'session_id')::uuid;
  if v_session2 = v_session1 then
    raise exception 'second verification should create a new session';
  end if;
  if (select status from public.operator_customer_sessions where id = v_session1) <> 'revoked' then
    raise exception 'previous active session should be revoked';
  end if;

  -- Lockout after max attempts.
  update public.chat_connect_challenges
  set created_at = now() - interval '1 minute'
  where id = v_c2;
  perform public.chat_connect_challenge_register(
    v_c3, v_org, v_operator, v_customer, 'email', 'c***@example.test',
    v_hash_ok, now() + interval '10 minutes', 3
  );
  for v_attempt in 1..3 loop
    v_result := public.chat_connect_challenge_verify(v_c3, v_operator, v_hash_bad);
    if v_attempt = 3 and v_result ->> 'error' <> 'otp_locked' then
      raise exception 'third wrong OTP should lock: %', v_result;
    end if;
  end loop;
  if (select status from public.chat_connect_challenges where id = v_c3) <> 'locked' then
    raise exception 'chat challenge not locked';
  end if;

  -- Expired challenge.
  update public.chat_connect_challenges
  set created_at = now() - interval '1 minute'
  where id = v_c3;
  perform public.chat_connect_challenge_register(
    v_c4, v_org, v_operator, v_customer, 'email', 'c***@example.test',
    v_hash_ok, now() + interval '5 minutes', 5
  );
  update public.chat_connect_challenges
  set created_at = now() - interval '1 hour', expires_at = now() - interval '1 second'
  where id = v_c4;
  v_result := public.chat_connect_challenge_verify(v_c4, v_operator, v_hash_ok);
  if v_result ->> 'error' <> 'otp_expired' then
    raise exception 'expired chat OTP returned unexpected payload: %', v_result;
  end if;
  if (select status from public.chat_connect_challenges where id = v_c4) <> 'expired' then
    raise exception 'expired chat challenge status not updated';
  end if;
end
$$;

rollback;
