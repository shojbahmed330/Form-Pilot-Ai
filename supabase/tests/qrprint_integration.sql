-- Local rollback-only test for QR Print integration tables, constraints, and privileges.

begin;

do $$
begin
  if has_table_privilege('anon', 'public.qrprint_shop_links', 'SELECT')
     or has_table_privilege('authenticated', 'public.qrprint_shop_links', 'SELECT')
     or has_table_privilege('anon', 'public.qrprint_orders', 'SELECT')
     or has_table_privilege('authenticated', 'public.qrprint_orders', 'SELECT') then
    raise exception 'browser roles must not read QR Print tables directly';
  end if;
  if not has_table_privilege('service_role', 'public.qrprint_shop_links', 'SELECT')
     or not has_table_privilege('service_role', 'public.qrprint_orders', 'SELECT') then
    raise exception 'service_role must access QR Print tables';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'public.qrprint_shop_links'::regclass)
     or not (select relrowsecurity from pg_class where oid = 'public.qrprint_orders'::regclass) then
    raise exception 'QR Print tables must have RLS enabled';
  end if;
end
$$;

insert into public.organizations (id, name, slug)
values ('f3000000-0000-4000-8000-000000000001', 'QR Print Org', 'qrprint-org');

insert into public.shops (id, organization_id, name)
values
  (
    'f3000000-0000-4000-8000-000000000010',
    'f3000000-0000-4000-8000-000000000001',
    'QR Print Shop'
  ),
  (
    'f3000000-0000-4000-8000-000000000011',
    'f3000000-0000-4000-8000-000000000001',
    'Second Shop'
  );

insert into public.qrprint_shop_links
  (shop_id, organization_id, qrprint_shop_id, customer_url, api_key_encrypted, webhook_secret_encrypted)
values
  (
    'f3000000-0000-4000-8000-000000000010',
    'f3000000-0000-4000-8000-000000000001',
    'qrp_shop_1',
    'https://qr-print-cloud.onrender.com/shop/qrp_shop_1',
    'v1:aaaaaaaaaaaaaaaa:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb:cccccccccccccccc',
    null
  );

do $$
begin
  -- One QR Print shop can only be linked to one FormPilot shop.
  begin
    insert into public.qrprint_shop_links
      (shop_id, organization_id, qrprint_shop_id, customer_url, api_key_encrypted)
    values
      (
        'f3000000-0000-4000-8000-000000000011',
        'f3000000-0000-4000-8000-000000000001',
        'qrp_shop_1',
        'https://qr-print-cloud.onrender.com/shop/qrp_shop_1',
        'v1:aaaaaaaaaaaaaaaa:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb:cccccccccccccccc'
      );
    raise exception 'duplicate qrprint_shop_id should have been rejected';
  exception
    when unique_violation then null;
  end;

  -- Customer URLs must be HTTPS.
  begin
    insert into public.qrprint_shop_links
      (shop_id, organization_id, qrprint_shop_id, customer_url, api_key_encrypted)
    values
      (
        'f3000000-0000-4000-8000-000000000011',
        'f3000000-0000-4000-8000-000000000001',
        'qrp_shop_2',
        'http://insecure.example.com/shop',
        'v1:aaaaaaaaaaaaaaaa:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb:cccccccccccccccc'
      );
    raise exception 'non-HTTPS customer_url should have been rejected';
  exception
    when check_violation then null;
  end;
end
$$;

insert into public.qrprint_orders
  (shop_id, organization_id, qrprint_shop_id, order_id, kind, status, count, pages, copies, ai_used, price_taka)
values
  (
    'f3000000-0000-4000-8000-000000000010',
    'f3000000-0000-4000-8000-000000000001',
    'qrp_shop_1',
    'ord_1001',
    'photo',
    'done',
    8,
    0,
    8,
    false,
    45.50
  );

do $$
begin
  -- order_id is the webhook idempotency key: a duplicate insert must fail.
  begin
    insert into public.qrprint_orders
      (shop_id, organization_id, qrprint_shop_id, order_id, kind, status, count, pages, copies, ai_used, price_taka)
    values
      (
        'f3000000-0000-4000-8000-000000000010',
        'f3000000-0000-4000-8000-000000000001',
        'qrp_shop_1',
        'ord_1001',
        'photo',
        'done',
        8,
        0,
        8,
        false,
        45.50
      );
    raise exception 'duplicate order_id should have been rejected';
  exception
    when unique_violation then null;
  end;

  -- Only known order statuses are allowed.
  begin
    insert into public.qrprint_orders
      (shop_id, organization_id, qrprint_shop_id, order_id, kind, status)
    values
      (
        'f3000000-0000-4000-8000-000000000010',
        'f3000000-0000-4000-8000-000000000001',
        'qrp_shop_1',
        'ord_1002',
        'photo',
        'unknown'
      );
    raise exception 'invalid order status should have been rejected';
  exception
    when check_violation then null;
  end;

  if (select count(*) from public.qrprint_orders where order_id = 'ord_1001') <> 1 then
    raise exception 'expected exactly one order row';
  end if;

  -- Deleting a shop cascades to its link and local order ledger.
  delete from public.shops where id = 'f3000000-0000-4000-8000-000000000010';

  if exists (select 1 from public.qrprint_shop_links where shop_id = 'f3000000-0000-4000-8000-000000000010')
     or exists (select 1 from public.qrprint_orders where shop_id = 'f3000000-0000-4000-8000-000000000010') then
    raise exception 'shop delete should cascade to QR Print links and orders';
  end if;
end
$$;

rollback;
