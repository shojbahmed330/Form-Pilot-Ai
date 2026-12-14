-- Local rollback-only test for customer self-service deletion request.

begin;

insert into public.customer_identities (id, status)
values ('11111111-1111-4111-8111-111111111111', 'active');

insert into public.customer_auth_identities (customer_id, auth_user_id)
values ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'role', 'authenticated')::text,
  true
);

do $$
declare
  v_result jsonb;
begin
  v_result := public.customer_request_account_deletion();
  if (v_result ->> 'created')::boolean is not true then
    raise exception 'deletion request was not created';
  end if;

  if public.customer_deletion_is_pending('11111111-1111-4111-8111-111111111111'::uuid) is not true then
    raise exception 'pending deletion flag not set';
  end if;

  v_result := public.customer_request_account_deletion();
  if (v_result ->> 'created')::boolean is not false then
    raise exception 'second request should be idempotent';
  end if;

  -- Request/job counts are verified below as postgres (not visible to customer RLS).
end
$$;

reset role;

do $$
begin
  if (select count(*) from public.customer_deletion_requests) <> 1 then
    raise exception 'request count mismatch';
  end if;

  if (select count(*) from public.customer_deletion_jobs) <> 1 then
    raise exception 'job count mismatch';
  end if;

  if (select count(*) from public.customer_deletion_steps) <> 6 then
    raise exception 'step count mismatch';
  end if;
end
$$;

rollback;
