-- Local rollback-only test for shop-scoped worker tokens.

begin;

do $$
begin
  if not (select relrowsecurity from pg_class where oid = 'public.worker_tokens'::regclass) then
    raise exception 'worker_tokens must have RLS enabled';
  end if;
  if has_table_privilege('anon', 'public.worker_tokens', 'SELECT')
     or has_table_privilege('authenticated', 'public.worker_tokens', 'SELECT')
     or has_table_privilege('anon', 'public.worker_tokens', 'INSERT')
     or has_table_privilege('authenticated', 'public.worker_tokens', 'UPDATE') then
    raise exception 'browser roles must not access worker_tokens directly';
  end if;
  if not has_table_privilege('service_role', 'public.worker_tokens', 'SELECT')
     or not has_table_privilege('service_role', 'public.worker_tokens', 'INSERT')
     or not has_table_privilege('service_role', 'public.worker_tokens', 'UPDATE') then
    raise exception 'service_role must access worker_tokens';
  end if;
end
$$;

insert into auth.users (id, email)
values
  ('b1000000-0000-4000-8000-000000000001', 'owner@example.test');

insert into public.organizations (id, name, slug)
values
  ('b2000000-0000-4000-8000-000000000001', 'Worker Token Org A', 'worker-token-org-a'),
  ('b2000000-0000-4000-8000-000000000002', 'Worker Token Org B', 'worker-token-org-b');

insert into public.shops (id, organization_id, name)
values
  ('b3000000-0000-4000-8000-000000000001', 'b2000000-0000-4000-8000-000000000001', 'Shop A1'),
  ('b3000000-0000-4000-8000-000000000002', 'b2000000-0000-4000-8000-000000000002', 'Shop B1');

-- Valid row: hash-only storage, shop/org pair matches.
insert into public.worker_tokens
  (id, shop_id, organization_id, worker_id, token_hash, token_prefix, created_by)
values
  (
    'b4000000-0000-4000-8000-000000000001',
    'b3000000-0000-4000-8000-000000000001',
    'b2000000-0000-4000-8000-000000000001',
    'shop-pc-1',
    repeat('a', 64),
    'fpw_ab12cd34',
    'b1000000-0000-4000-8000-000000000001'
  );

do $$
begin
  -- Shop must belong to the organization on the token.
  begin
    insert into public.worker_tokens
      (shop_id, organization_id, token_hash, token_prefix)
    values
      (
        'b3000000-0000-4000-8000-000000000002',
        'b2000000-0000-4000-8000-000000000001',
        repeat('b', 64),
        'fpw_deadbeef'
      );
    raise exception 'shop/organization mismatch should have been rejected';
  exception
    when others then
      if sqlerrm not like '%worker_token_shop_organization_mismatch%' then
        raise;
      end if;
  end;

  -- Token hash must be 64 lowercase hex chars.
  begin
    insert into public.worker_tokens
      (shop_id, organization_id, token_hash, token_prefix)
    values
      (
        'b3000000-0000-4000-8000-000000000001',
        'b2000000-0000-4000-8000-000000000001',
        'not-a-hash',
        'fpw_ffffffff'
      );
    raise exception 'invalid token hash should have been rejected';
  exception
    when check_violation then null;
  end;

  -- Duplicate hash is rejected by the unique constraint.
  begin
    insert into public.worker_tokens
      (shop_id, organization_id, token_hash, token_prefix)
    values
      (
        'b3000000-0000-4000-8000-000000000001',
        'b2000000-0000-4000-8000-000000000001',
        repeat('a', 64),
        'fpw_eeeeeeee'
      );
    raise exception 'duplicate token hash should have been rejected';
  exception
    when unique_violation then null;
  end;

  -- Token prefix must use the recognizable fpw_ format.
  begin
    insert into public.worker_tokens
      (shop_id, organization_id, token_hash, token_prefix)
    values
      (
        'b3000000-0000-4000-8000-000000000001',
        'b2000000-0000-4000-8000-000000000001',
        repeat('c', 64),
        'plain1234567'
      );
    raise exception 'invalid token prefix should have been rejected';
  exception
    when check_violation then null;
  end;
end
$$;

do $$
begin
  if has_function_privilege('authenticated', 'public.worker_browser_job_claim_for_org(text, integer, uuid)', 'EXECUTE')
     or has_function_privilege('anon', 'public.worker_browser_job_claim_for_org(text, integer, uuid)', 'EXECUTE') then
    raise exception 'browser roles must not execute worker_browser_job_claim_for_org';
  end if;
  if not has_function_privilege('service_role', 'public.worker_browser_job_claim_for_org(text, integer, uuid)', 'EXECUTE') then
    raise exception 'service_role must execute worker_browser_job_claim_for_org';
  end if;
  if public.worker_browser_job_claim_for_org('shop-pc-1', 120000, null) is not null then
    raise exception 'null organization claim should not return a job';
  end if;
exception
  when others then
    if sqlerrm not like '%worker_claim_organization_required%' then
      raise;
    end if;
end
$$;

rollback;
