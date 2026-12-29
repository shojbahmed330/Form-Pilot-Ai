-- QR Print integration: per-shop connection links and a local order ledger fed by
-- signed QR Print webhooks. All rows are server-managed (service role only); the
-- browser never receives encrypted API keys or webhook secrets.

create table public.qrprint_shop_links (
  shop_id uuid primary key
    references public.shops (id) on delete cascade,
  organization_id uuid not null
    references public.organizations (id) on delete cascade,
  qrprint_shop_id text not null
    check (length(btrim(qrprint_shop_id)) between 1 and 128),
  customer_url text not null
    check (customer_url ~ '^https://[^[:space:]]+$'),
  api_key_encrypted text not null
    check (length(api_key_encrypted) between 32 and 4096),
  webhook_secret_encrypted text
    check (
      webhook_secret_encrypted is null
      or length(webhook_secret_encrypted) between 32 and 4096
    ),
  connected_by_member_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint qrprint_shop_links_qrprint_shop_key unique (qrprint_shop_id)
);

comment on table public.qrprint_shop_links is
  'Server-only link between a FormPilot shop and its QR Print shop. Secrets are AES-256-GCM encrypted by the API.';

create index qrprint_shop_links_org_idx on public.qrprint_shop_links (organization_id);

create trigger qrprint_shop_links_set_updated_at
before update on public.qrprint_shop_links
for each row execute function public.set_updated_at();

create table public.qrprint_orders (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null
    references public.shops (id) on delete cascade,
  organization_id uuid not null
    references public.organizations (id) on delete cascade,
  qrprint_shop_id text not null
    check (length(btrim(qrprint_shop_id)) between 1 and 128),
  order_id text not null unique
    check (length(btrim(order_id)) between 1 and 128),
  kind text not null default 'unknown'
    check (length(btrim(kind)) between 1 and 40),
  status text not null
    check (status in ('pending', 'queued', 'printing', 'done', 'failed', 'cancelled')),
  count integer not null default 0
    check (count >= 0),
  pages integer not null default 0
    check (pages >= 0),
  copies integer not null default 0
    check (copies >= 0),
  ai_used boolean not null default false,
  price_taka numeric(12, 2) not null default 0
    check (price_taka >= 0),
  ordered_at timestamptz,
  qrprint_updated_at timestamptz,
  last_event text
    check (last_event is null or length(last_event) between 1 and 64),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.qrprint_orders is
  'Local QR Print order ledger fed by signed webhooks (order_id is the idempotency key). Server-only.';

create index qrprint_orders_shop_created_idx on public.qrprint_orders (shop_id, created_at desc);
create index qrprint_orders_org_created_idx on public.qrprint_orders (organization_id, created_at desc);
create index qrprint_orders_shop_status_idx on public.qrprint_orders (shop_id, status);

create trigger qrprint_orders_set_updated_at
before update on public.qrprint_orders
for each row execute function public.set_updated_at();

alter table public.qrprint_shop_links enable row level security;
alter table public.qrprint_orders enable row level security;

revoke all on table public.qrprint_shop_links from public;
revoke all on table public.qrprint_orders from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on table public.qrprint_shop_links from anon;
    revoke all on table public.qrprint_orders from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on table public.qrprint_shop_links from authenticated;
    revoke all on table public.qrprint_orders from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all privileges on table public.qrprint_shop_links to service_role;
    grant all privileges on table public.qrprint_orders to service_role;
  end if;
end
$$;
