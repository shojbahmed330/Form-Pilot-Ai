-- Local rollback-only test for email/SMS OTP approval and customer invitation helper.

begin;

insert into auth.users (id, email, raw_user_meta_data)
values
  ('9f000000-0000-4000-8000-000000000101', 'otp-customer@example.test', '{"account_type":"staff"}'::jsonb),
  ('9f000000-0000-4000-8000-000000000102', 'otp-owner@example.test', '{"account_type":"staff"}'::jsonb),
  ('9f000000-0000-4000-8000-000000000103', 'otp-operator@example.test', '{"account_type":"staff"}'::jsonb),
  ('9f000000-0000-4000-8000-000000000104', 'unlinked-customer@example.test', '{"account_type":"staff"}'::jsonb);

insert into public.customer_identities (id, status)
values
  ('9f000000-0000-4000-8000-000000000201', 'active'),
  ('9f000000-0000-4000-8000-000000000202', 'active');

insert into public.customer_auth_identities (customer_id, auth_user_id)
values
  ('9f000000-0000-4000-8000-000000000201', '9f000000-0000-4000-8000-000000000101'),
  ('9f000000-0000-4000-8000-000000000202', '9f000000-0000-4000-8000-000000000104');

insert into public.organizations (id, name, slug)
values ('9f000000-0000-4000-8000-000000000301', 'OTP Test Org', 'otp-test-org');

insert into public.shops (id, organization_id, name, status)
values ('9f000000-0000-4000-8000-000000000401', '9f000000-0000-4000-8000-000000000301', 'OTP Shop', 'active');

insert into public.organization_members (
  id, organization_id, auth_user_id, display_name, role, status
)
values
  ('9f000000-0000-4000-8000-000000000501', '9f000000-0000-4000-8000-000000000301', '9f000000-0000-4000-8000-000000000102', 'OTP Owner', 'owner', 'active'),
  ('9f000000-0000-4000-8000-000000000502', '9f000000-0000-4000-8000-000000000301', '9f000000-0000-4000-8000-000000000103', 'OTP Operator', 'operator', 'active');

insert into public.shop_customer_links (id, customer_id, tenant_id, shop_id, status)
values ('9f000000-0000-4000-8000-000000000601', '9f000000-0000-4000-8000-000000000201', '9f000000-0000-4000-8000-000000000301', '9f000000-0000-4000-8000-000000000401', 'active');

insert into public.shop_access_grants (id, customer_id, tenant_id, shop_id, purposes, status)
values ('9f000000-0000-4000-8000-000000000701', '9f000000-0000-4000-8000-000000000201', '9f000000-0000-4000-8000-000000000301', '9f000000-0000-4000-8000-000000000401', array['profile.read', 'applications.manage'], 'active');

insert into public.customer_profile_versions (id, customer_id, version, status, created_by)
values ('9f000000-0000-4000-8000-000000000801', '9f000000-0000-4000-8000-000000000201', 1, 'verified', 'test');

insert into public.customer_profile_fields (customer_id, profile_version_id, field_name, field_value, source, status)
values ('9f000000-0000-4000-8000-000000000201', '9f000000-0000-4000-8000-000000000801', 'full_name', 'Profile Display Name', 'customer', 'verified');

insert into public.applications (id, customer_id, tenant_id, shop_id, title, destination_name, status)
values
  ('9f000000-0000-4000-8000-000000001001', '9f000000-0000-4000-8000-000000000201', '9f000000-0000-4000-8000-000000000301', '9f000000-0000-4000-8000-000000000401', 'OTP App One', 'Org One', 'awaiting_customer_approval'),
  ('9f000000-0000-4000-8000-000000001002', '9f000000-0000-4000-8000-000000000201', '9f000000-0000-4000-8000-000000000301', '9f000000-0000-4000-8000-000000000401', 'OTP App Two', 'Org One', 'awaiting_customer_approval'),
  ('9f000000-0000-4000-8000-000000001003', '9f000000-0000-4000-8000-000000000201', '9f000000-0000-4000-8000-000000000301', '9f000000-0000-4000-8000-000000000401', 'OTP App Three', 'Org One', 'awaiting_customer_approval'),
  ('9f000000-0000-4000-8000-000000001004', '9f000000-0000-4000-8000-000000000201', '9f000000-0000-4000-8000-000000000301', '9f000000-0000-4000-8000-000000000401', 'OTP App Four', 'Org One', 'awaiting_customer_approval');

insert into public.application_snapshots (id, application_id, customer_id, tenant_id, snapshot_number, title, destination_name)
values
  ('9f000000-0000-4000-8000-000000002001', '9f000000-0000-4000-8000-000000001001', '9f000000-0000-4000-8000-000000000201', '9f000000-0000-4000-8000-000000000301', 1, 'OTP App One', 'Org One'),
  ('9f000000-0000-4000-8000-000000002002', '9f000000-0000-4000-8000-000000001002', '9f000000-0000-4000-8000-000000000201', '9f000000-0000-4000-8000-000000000301', 1, 'OTP App Two', 'Org One'),
  ('9f000000-0000-4000-8000-000000002003', '9f000000-0000-4000-8000-000000001003', '9f000000-0000-4000-8000-000000000201', '9f000000-0000-4000-8000-000000000301', 1, 'OTP App Three', 'Org One'),
  ('9f000000-0000-4000-8000-000000002004', '9f000000-0000-4000-8000-000000001004', '9f000000-0000-4000-8000-000000000201', '9f000000-0000-4000-8000-000000000301', 1, 'OTP App Four', 'Org One');

do $$
begin
  if has_function_privilege('anon', 'public.application_approval_otp_verify(uuid, uuid, text)', 'EXECUTE') then
    raise exception 'anon must not execute OTP verify RPC';
  end if;
  if has_function_privilege('authenticated', 'public.application_approval_otp_register(uuid, uuid, uuid, uuid, text, timestamptz, integer, uuid, jsonb)', 'EXECUTE') then
    raise exception 'authenticated must not execute OTP register RPC';
  end if;
  if has_function_privilege('anon', 'public.service_customer_invitation_recipient(uuid, uuid, text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.service_customer_invitation_recipient(uuid, uuid, text)', 'EXECUTE') then
    raise exception 'browser roles must not execute service customer invitation helper';
  end if;
  if has_table_privilege('authenticated', 'public.otp_challenges', 'SELECT')
     or has_table_privilege('anon', 'public.otp_challenges', 'SELECT')
     or has_table_privilege('authenticated', 'public.sms_delivery_outbox', 'SELECT')
     or has_table_privilege('anon', 'public.sms_delivery_outbox', 'SELECT') then
    raise exception 'browser roles must not read OTP or SMS delivery tables';
  end if;
  if not has_table_privilege('service_role', 'public.otp_challenges', 'SELECT')
     or not has_table_privilege('service_role', 'public.sms_delivery_outbox', 'SELECT') then
    raise exception 'service_role must read OTP and SMS delivery tables';
  end if;
  if not has_function_privilege('service_role', 'public.application_approval_otp_verify(uuid, uuid, text)', 'EXECUTE') then
    raise exception 'service_role must execute OTP verify RPC';
  end if;
end
$$;

do $$
declare
  v_org constant uuid := '9f000000-0000-4000-8000-000000000301';
  v_customer constant uuid := '9f000000-0000-4000-8000-000000000201';
  v_owner constant uuid := '9f000000-0000-4000-8000-000000000501';
  v_operator constant uuid := '9f000000-0000-4000-8000-000000000502';
  v_app1 constant uuid := '9f000000-0000-4000-8000-000000001001';
  v_app2 constant uuid := '9f000000-0000-4000-8000-000000001002';
  v_app3 constant uuid := '9f000000-0000-4000-8000-000000001003';
  v_app4 constant uuid := '9f000000-0000-4000-8000-000000001004';
  v_snap1 constant uuid := '9f000000-0000-4000-8000-000000002001';
  v_snap2 constant uuid := '9f000000-0000-4000-8000-000000002002';
  v_snap3 constant uuid := '9f000000-0000-4000-8000-000000002003';
  v_snap4 constant uuid := '9f000000-0000-4000-8000-000000002004';
  v_c1 constant uuid := '9f000000-0000-4000-8000-000000003001';
  v_c2 constant uuid := '9f000000-0000-4000-8000-000000003002';
  v_c3 constant uuid := '9f000000-0000-4000-8000-000000003003';
  v_c4 constant uuid := '9f000000-0000-4000-8000-000000003004';
  v_hash_ok constant text := repeat('a', 64);
  v_hash_bad constant text := repeat('b', 64);
  v_result jsonb;
  v_invite jsonb;
  v_attempt integer;
begin
  -- Register/verify happy path with delivery metadata.
  v_result := public.application_approval_otp_register(
    v_c1, v_org, v_customer, v_app1, v_hash_ok, now() + interval '10 minutes',
    5, v_owner, '[]'::jsonb
  );
  if v_result ->> 'snapshot_id' <> v_snap1::text then
    raise exception 'register did not bind latest snapshot: %', v_result;
  end if;

  -- Resend cooldown while an active challenge exists.
  begin
    perform public.application_approval_otp_register(
      '9f000000-0000-4000-8000-000000003999', v_org, v_customer, v_app1,
      v_hash_ok, now() + interval '10 minutes', 5, v_owner, '[]'::jsonb
    );
    raise exception 'second register within cooldown must fail';
  exception when others then
    if sqlerrm not like '%otp_resend_too_soon%' then raise; end if;
  end;

  perform public.application_approval_otp_record_delivery(
    v_c1,
    '[{"channel":"email","destination":"o***@example.test","sent":true}]'::jsonb
  );
  if (select channels -> 0 ->> 'channel' from public.otp_challenges where id = v_c1) <> 'email' then
    raise exception 'delivery metadata was not recorded';
  end if;

  -- Wrong code increments attempts and fails without rolling back the counter.
  v_result := public.application_approval_otp_verify(v_c1, v_app1, v_hash_bad);
  if v_result ->> 'ok' <> 'false' or v_result ->> 'error' <> 'otp_invalid' then
    raise exception 'wrong OTP returned unexpected payload: %', v_result;
  end if;
  if (select attempts from public.otp_challenges where id = v_c1) <> 1 then
    raise exception 'wrong OTP did not increment attempts';
  end if;

  v_result := public.application_approval_otp_verify(v_c1, v_app1, v_hash_ok);
  if v_result ->> 'status' <> 'approved'
     or v_result ->> 'approval_method' <> 'customer_otp'
     or v_result ->> 'snapshot_id' <> v_snap1::text then
    raise exception 'OTP verify returned unexpected payload: %', v_result;
  end if;

  if not exists (
    select 1 from public.application_customer_approvals
    where id = (v_result ->> 'approval_id')::uuid
      and application_id = v_app1
      and decision = 'approved'
      and snapshot_id = v_snap1
      and approval_method = 'customer_otp'
      and recorded_by_member_id = v_owner
      and otp_challenge_id = v_c1
  ) then
    raise exception 'customer_otp approval row missing required fields';
  end if;

  if (select status from public.applications where id = v_app1) <> 'approved' then
    raise exception 'application did not move to approved after OTP';
  end if;

  if not exists (
    select 1 from public.application_status_history
    where application_id = v_app1
      and to_status = 'approved'
      and actor_type = 'customer'
      and note = 'Customer approved (one-time code verified)'
  ) then
    raise exception 'status history missing OTP approval entry';
  end if;

  if not exists (
    select 1 from public.organization_audit_events
    where organization_id = v_org
      and action = 'application.customer_approved_otp'
      and target_id = v_app1::text
      and metadata ->> 'approval_method' = 'customer_otp'
      and metadata ->> 'otp_challenge_id' = v_c1::text
  ) then
    raise exception 'audit event missing OTP approval';
  end if;

  v_result := public.application_approval_otp_verify(v_c1, v_app1, v_hash_ok);
  if v_result ->> 'ok' <> 'false' or v_result ->> 'error' <> 'otp_already_used' then
    raise exception 'used OTP returned unexpected payload: %', v_result;
  end if;

  -- Lockout after max attempts.
  perform public.application_approval_otp_register(
    v_c2, v_org, v_customer, v_app2, v_hash_ok, now() + interval '10 minutes',
    3, v_owner, '[]'::jsonb
  );
  for v_attempt in 1..3 loop
    v_result := public.application_approval_otp_verify(v_c2, v_app2, v_hash_bad);
    if v_result ->> 'ok' <> 'false' then
      raise exception 'wrong OTP must fail: %', v_result;
    end if;
    if v_attempt < 3 and v_result ->> 'error' <> 'otp_invalid' then
      raise exception 'wrong OTP error mismatch: %', v_result;
    end if;
    if v_attempt = 3 and v_result ->> 'error' <> 'otp_locked' then
      raise exception 'third wrong OTP must lock: %', v_result;
    end if;
  end loop;
  if (select status from public.otp_challenges where id = v_c2) <> 'locked'
     or (select attempts from public.otp_challenges where id = v_c2) <> 3 then
    raise exception 'challenge was not locked after max attempts';
  end if;
  v_result := public.application_approval_otp_verify(v_c2, v_app2, v_hash_ok);
  if v_result ->> 'ok' <> 'false' or v_result ->> 'error' <> 'otp_locked' then
    raise exception 'locked OTP must fail: %', v_result;
  end if;

  -- Expired challenge.
  perform public.application_approval_otp_register(
    v_c3, v_org, v_customer, v_app3, v_hash_ok, now() + interval '5 minutes',
    5, v_owner, '[]'::jsonb
  );
  update public.otp_challenges
  set created_at = now() - interval '1 hour',
      expires_at = now() - interval '1 second'
  where id = v_c3;
  v_result := public.application_approval_otp_verify(v_c3, v_app3, v_hash_ok);
  if v_result ->> 'ok' <> 'false' or v_result ->> 'error' <> 'otp_expired' then
    raise exception 'expired OTP returned unexpected payload: %', v_result;
  end if;
  if (select status from public.otp_challenges where id = v_c3) <> 'expired' then
    raise exception 'expired challenge status not updated';
  end if;

  -- Snapshot changed after OTP was issued.
  perform public.application_approval_otp_register(
    v_c4, v_org, v_customer, v_app4, v_hash_ok, now() + interval '10 minutes',
    5, v_owner, '[]'::jsonb
  );
  insert into public.application_snapshots (
    id, application_id, customer_id, tenant_id, snapshot_number, title, destination_name
  )
  values (
    '9f000000-0000-4000-8000-000000002014', v_app4, v_customer, v_org, 2,
    'OTP App Four', 'Org One'
  );
  v_result := public.application_approval_otp_verify(v_c4, v_app4, v_hash_ok);
  if v_result ->> 'ok' <> 'false' or v_result ->> 'error' <> 'approval_snapshot_changed' then
    raise exception 'stale snapshot OTP returned unexpected payload: %', v_result;
  end if;
  if (select status from public.otp_challenges where id = v_c4) <> 'cancelled' then
    raise exception 'stale snapshot challenge should be cancelled';
  end if;

  -- Registration validation failures.
  begin
    perform public.application_approval_otp_register(
      '9f000000-0000-4000-8000-000000003005', v_org, v_customer, v_app4,
      'not-a-hash', now() + interval '10 minutes', 5, v_owner, '[]'::jsonb
    );
    raise exception 'invalid hash must fail';
  exception when others then
    if sqlerrm not like '%otp_code_hash_invalid%' then raise; end if;
  end;

  -- Service role customer invitation recipient helper.
  v_invite := public.service_customer_invitation_recipient(
    v_org, v_owner, 'OTP-CUSTOMER@example.test'
  );
  if (v_invite ->> 'customer_id')::uuid <> v_customer
     or v_invite ->> 'organization_name' <> 'OTP Test Org'
     or v_invite ->> 'display_name' <> 'Profile Display Name'
     or v_invite ->> 'inviter_name' <> 'OTP Owner' then
    raise exception 'invitation recipient helper returned unexpected payload: %', v_invite;
  end if;

  begin
    perform public.service_customer_invitation_recipient(v_org, v_owner, 'unlinked-customer@example.test');
    raise exception 'unlinked customer must fail';
  exception when others then
    if sqlerrm not like '%customer_not_linked%' then raise; end if;
  end;

  begin
    perform public.service_customer_invitation_recipient(v_org, v_owner, 'missing@example.test');
    raise exception 'unknown customer must fail';
  exception when others then
    if sqlerrm not like '%customer_not_found%' then raise; end if;
  end;

  begin
    perform public.service_customer_invitation_recipient(v_org, v_operator, 'OTP-CUSTOMER@example.test');
    raise exception 'operator must not email customer invitations';
  exception when others then
    if sqlerrm not like '%staff_admin_required%' then raise; end if;
  end;
end
$$;

rollback;
