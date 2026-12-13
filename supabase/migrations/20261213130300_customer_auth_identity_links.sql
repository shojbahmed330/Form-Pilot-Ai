-- Local-only customer-to-Auth identity mapping for deletion.
--
-- Supabase Auth user IDs are separate from the permanent Customer ID. The
-- customer portal identity workstream will own the full mapping; this minimal
-- table exists only so account deletion can find every Auth user for one
-- customer. It stores identifiers only, no credentials or profile values.

create table public.customer_auth_identities (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null
    references public.customer_identities (id) on delete cascade,
  auth_user_id uuid not null unique,
  created_at timestamptz not null default now(),
  constraint customer_auth_identities_customer_auth_key
    unique (customer_id, auth_user_id)
);

comment on table public.customer_auth_identities is
  'Deletion-only mapping from a permanent customer to Supabase Auth user IDs. Service-role only.';

create index customer_auth_identities_customer_idx
  on public.customer_auth_identities (customer_id);

alter table public.customer_auth_identities enable row level security;

create or replace function public.customer_deletion_auth_user_ids(p_customer_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select jsonb_build_object(
    'auth_user_ids',
    coalesce(
      jsonb_agg(a.auth_user_id order by a.auth_user_id),
      '[]'::jsonb
    )
  )
  from public.customer_auth_identities a
  where a.customer_id = p_customer_id;
$$;

revoke all on function public.customer_deletion_auth_user_ids(uuid) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all privileges on public.customer_auth_identities to service_role;
    grant execute on function public.customer_deletion_auth_user_ids(uuid) to service_role;
  end if;
end
$$;
