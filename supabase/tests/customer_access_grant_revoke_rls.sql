-- Local rollback-only test for customer access-grant revocation.

begin;

insert into public.customer_identities (id, status)
values
  ('11111111-1111-4111-8111-111111111111', 'active'),
  ('22222222-2222-4222-8222-222222222222', 'active');

insert into public.shop_customer_links (
  id, customer_id, tenant_id, shop_id, status
)
values
  (
    'aaaaaaaa-1111-4111-8111-111111111111',
    '11111111-1111-4111-8111-111111111111',
    'bbbbbbbb-1111-4111-8111-111111111111',
    'cccccccc-1111-4111-8111-111111111111',
    'active'
  ),
  (
    'aaaaaaaa-2222-4222-8222-222222222222',
    '22222222-2222-4222-8222-222222222222',
    'bbbbbbbb-2222-4222-8222-222222222222',
    'cccccccc-2222-4222-8222-222222222222',
    'active'
  );

insert into public.shop_access_grants (
  id, customer_id, tenant_id, shop_id, purposes, status
)
values
  (
    'dddddddd-1111-4111-8111-111111111111',
    '11111111-1111-4111-8111-111111111111',
    'bbbbbbbb-1111-4111-8111-111111111111',
    'cccccccc-1111-4111-8111-111111111111',
    array['profile.read', 'documents.read'],
    'active'
  ),
  (
    'dddddddd-2222-4222-8222-222222222222',
    '22222222-2222-4222-8222-222222222222',
    'bbbbbbbb-2222-4222-8222-222222222222',
    'cccccccc-2222-4222-8222-222222222222',
    array['documents.read'],
    'active'
  );

insert into public.customer_auth_identities (customer_id, auth_user_id)
values
  ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'role', 'authenticated')::text,
  true
);

do $$
declare
  v_result jsonb;
  v_status text;
begin
  if app.current_customer_id() <> '11111111-1111-4111-8111-111111111111'::uuid then
    raise exception 'Auth subject did not resolve to customer';
  end if;

  v_result := public.customer_revoke_access_grant('dddddddd-1111-4111-8111-111111111111');
  if (v_result ->> 'status') <> 'revoked' then
    raise exception 'Own grant was not revoked';
  end if;

  reset role;
  select status into v_status
  from public.shop_access_grants
  where id = 'dddddddd-1111-4111-8111-111111111111';
  if v_status <> 'revoked' then
    raise exception 'Revoked status not persisted';
  end if;

  select status into v_status
  from public.shop_access_grants
  where id = 'dddddddd-2222-4222-8222-222222222222';
  if v_status <> 'active' then
    raise exception 'Other customer grant must remain active';
  end if;
  set local role authenticated;

  begin
    perform public.customer_revoke_access_grant('dddddddd-2222-4222-8222-222222222222');
    raise exception 'revoke_other_must_fail';
  exception
    when others then
      if sqlerrm not like '%grant_not_found_or_not_active%' then
        raise;
      end if;
  end;
end
$$;

reset role;
rollback;
