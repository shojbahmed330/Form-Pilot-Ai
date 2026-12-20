-- Local rollback-only test for Decision #6 email outbox + manual action tokens.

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

do $$
begin
  if has_table_privilege('authenticated', 'public.email_delivery_outbox', 'SELECT')
     or has_table_privilege('authenticated', 'public.email_delivery_outbox', 'INSERT')
     or has_table_privilege('authenticated', 'public.email_delivery_events', 'INSERT')
     or has_table_privilege('authenticated', 'public.manual_action_tokens', 'SELECT')
     or has_table_privilege('anon', 'public.manual_action_tokens', 'INSERT') then
    raise exception 'browser roles must not access email delivery or manual token tables';
  end if;
  if has_function_privilege('authenticated', 'public.manual_action_token_register(text, text, uuid, text, timestamptz, integer, uuid)', 'EXECUTE')
     or has_function_privilege('anon', 'public.manual_action_token_consume(text, text)', 'EXECUTE') then
    raise exception 'browser roles must not execute manual token service RPCs';
  end if;
end
$$;

do $$
declare
  v_row jsonb;
  v_result jsonb;
  v_hash text := repeat('a', 64);
  v_hash2 text := repeat('b', 64);
  v_hash3 text := repeat('c', 64);
begin
  begin
    perform public.manual_action_token_register(
      'not-a-hash', 'staff_invitation', null, null, now() + interval '15 minutes', 1, null
    );
    raise exception 'invalid hash must fail';
  exception
    when others then
      if sqlerrm not like '%manual_token_hash_invalid%' then raise; end if;
  end;

  begin
    perform public.manual_action_token_register(
      v_hash, 'staff_invitation', null, null, now() + interval '8 days', 1, null
    );
    raise exception 'ttl above 7 days must fail';
  exception
    when others then
      if sqlerrm not like '%manual_token_expiry_invalid%' then raise; end if;
  end;

  v_row := public.manual_action_token_register(
    v_hash, 'staff_invitation', null, repeat('d', 64),
    now() + interval '15 minutes', 1, null
  );
  if v_row ->> 'id' is null or v_row ? 'token_hash' then
    raise exception 'manual token registration failed or leaked hash: %', v_row;
  end if;

  begin
    perform public.manual_action_token_consume(v_hash, 'password_reset');
    raise exception 'purpose mismatch must fail';
  exception
    when others then
      if sqlerrm not like '%manual_token_invalid_or_expired%' then raise; end if;
  end;

  v_result := public.manual_action_token_consume(v_hash, 'staff_invitation');
  if (v_result ->> 'valid')::boolean is not true
     or v_result ->> 'status' <> 'consumed'
     or (v_result ->> 'use_count')::integer <> 1 then
    raise exception 'first consume failed: %', v_result;
  end if;

  begin
    perform public.manual_action_token_consume(v_hash, 'staff_invitation');
    raise exception 'second consume must fail';
  exception
    when others then
      if sqlerrm not like '%manual_token_invalid_or_expired%' then raise; end if;
  end;

  -- Expired token cannot be consumed.
  v_row := public.manual_action_token_register(
    v_hash2, 'customer_invitation', null, null,
    now() + interval '10 minutes', 1, null
  );
  update public.manual_action_tokens
  set created_at = now() - interval '2 minutes',
      expires_at = now() - interval '1 minute'
  where id = (v_row ->> 'id')::uuid;
  begin
    perform public.manual_action_token_consume(v_hash2, 'customer_invitation');
    raise exception 'expired token must fail';
  exception
    when others then
      if sqlerrm not like '%manual_token_invalid_or_expired%' then raise; end if;
  end;

  -- Revoked token cannot be consumed.
  v_row := public.manual_action_token_register(
    v_hash3, 'password_reset', null, null,
    now() + interval '10 minutes', 1, null
  );
  perform public.manual_action_token_revoke(v_hash3);
  begin
    perform public.manual_action_token_consume(v_hash3, 'password_reset');
    raise exception 'revoked token must fail';
  exception
    when others then
      if sqlerrm not like '%manual_token_invalid_or_expired%' then raise; end if;
  end;
end
$$;

-- Email outbox is service-role only and stores no raw recipient or body columns.
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'email_delivery_outbox'
      and column_name in ('recipient_email', 'body', 'text', 'token')
  ) then
    raise exception 'email outbox must not store raw email/token/body';
  end if;
end
$$;

rollback;
