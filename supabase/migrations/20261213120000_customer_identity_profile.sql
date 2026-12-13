-- Local-only Phase 2 Task 2.1 scaffold.
-- Scope: permanent customer identity, tenant/shop links, reusable profile
-- versioning, and supporting shop-access grants for RLS.
--
-- This migration must not be applied to hosted Supabase without separate
-- approval. It intentionally does not create document-vault or QR tables.

create or replace function public.has_duplicate_text_array(input_values text[])
returns boolean
language sql
immutable
set search_path = pg_catalog, public
as $$
  select cardinality(input_values) <> cardinality(array(select distinct unnest(input_values)));
$$;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create table public.customer_identities (
  id uuid primary key default gen_random_uuid(),
  status text not null default 'active'
    check (status in ('active', 'suspended', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.customer_identities is
  'Permanent, shop-independent customer identity. A Customer ID is an identifier, never an authorization credential.';
comment on column public.customer_identities.id is
  'Permanent Customer ID shared across participating shops.';

create index customer_identities_status_idx
  on public.customer_identities (status);

create table public.shop_customer_links (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null
    references public.customer_identities (id) on delete restrict,
  tenant_id uuid not null,
  shop_id uuid not null,
  local_customer_number text,
  status text not null default 'active'
    check (status in ('active', 'suspended', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint shop_customer_links_tenant_shop_customer_key
    unique (tenant_id, shop_id, customer_id),
  constraint shop_customer_links_customer_id_id_key
    unique (customer_id, id),
  constraint shop_customer_links_local_customer_number_not_blank
    check (local_customer_number is null or length(btrim(local_customer_number)) > 0)
);

comment on table public.shop_customer_links is
  'Tenant/shop-scoped relationship between a permanent customer identity and one shop. The link is not an authorization grant by itself.';
comment on column public.shop_customer_links.tenant_id is
  'Tenant ID. Foreign key to organizations(id) will be added with the organization/shop slice.';
comment on column public.shop_customer_links.shop_id is
  'Shop ID. Foreign key to shops(id) will be added with the organization/shop slice.';

create index shop_customer_links_customer_id_idx
  on public.shop_customer_links (customer_id);
create index shop_customer_links_tenant_shop_idx
  on public.shop_customer_links (tenant_id, shop_id);
create index shop_customer_links_tenant_shop_status_idx
  on public.shop_customer_links (tenant_id, shop_id, status);

create table public.shop_access_grants (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null,
  tenant_id uuid not null,
  shop_id uuid not null,
  purposes text[] not null,
  status text not null default 'active'
    check (status in ('active', 'revoked', 'expired')),
  granted_at timestamptz not null default now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint shop_access_grants_link_fk
    foreign key (tenant_id, shop_id, customer_id)
    references public.shop_customer_links (tenant_id, shop_id, customer_id)
    on delete cascade,
  constraint shop_access_grants_purposes_not_empty
    check (cardinality(purposes) > 0),
  constraint shop_access_grants_purposes_no_nulls
    check (array_position(purposes, null::text) is null),
  constraint shop_access_grants_purposes_distinct
    check (not public.has_duplicate_text_array(purposes)),
  constraint shop_access_grants_purposes_allowed
    check (
      purposes <@ array[
        'profile.read',
        'profile.write',
        'documents.read',
        'documents.write',
        'applications.manage'
      ]::text[]
    ),
  constraint shop_access_grants_expiry_after_grant
    check (expires_at is null or expires_at > granted_at),
  constraint shop_access_grants_revoked_after_grant
    check (revoked_at is null or revoked_at >= granted_at),
  constraint shop_access_grants_revoked_requires_time
    check (status <> 'revoked' or revoked_at is not null)
);

comment on table public.shop_access_grants is
  'Purpose-specific, revocable customer authorization for one shop. A CustomerId alone never grants access.';
comment on column public.shop_access_grants.purposes is
  'Allowlisted purposes; duplicates are rejected by constraint.';

create index shop_access_grants_customer_tenant_shop_status_idx
  on public.shop_access_grants (customer_id, tenant_id, shop_id, status);
create index shop_access_grants_purposes_gin_idx
  on public.shop_access_grants using gin (purposes);

create table public.customer_profile_versions (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null
    references public.customer_identities (id) on delete restrict,
  version integer not null check (version > 0),
  status text not null default 'draft'
    check (status in ('draft', 'verified', 'superseded')),
  created_by text not null check (length(btrim(created_by)) > 0),
  created_by_shop_customer_link_id uuid,
  change_reason text,
  supersedes_version_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint customer_profile_versions_customer_version_key
    unique (customer_id, version),
  constraint customer_profile_versions_customer_id_id_key
    unique (customer_id, id),
  constraint customer_profile_versions_created_by_link_fk
    foreign key (customer_id, created_by_shop_customer_link_id)
    references public.shop_customer_links (customer_id, id)
    on delete restrict,
  constraint customer_profile_versions_supersedes_fk
    foreign key (customer_id, supersedes_version_id)
    references public.customer_profile_versions (customer_id, id)
    on delete restrict,
  constraint customer_profile_versions_no_self_supersede
    check (supersedes_version_id is null or supersedes_version_id <> id),
  constraint customer_profile_versions_change_reason_not_blank
    check (change_reason is null or length(btrim(change_reason)) > 0)
);

comment on table public.customer_profile_versions is
  'Customer-global, append-only profile versions. The optional creating shop link is validated against the same permanent customer.';
comment on column public.customer_profile_versions.created_by_shop_customer_link_id is
  'Optional provenance link for staff/QR-created versions; must belong to the same customer.';

create index customer_profile_versions_customer_version_idx
  on public.customer_profile_versions (customer_id, version desc);
create index customer_profile_versions_created_by_link_idx
  on public.customer_profile_versions (created_by_shop_customer_link_id);

create table public.customer_profile_fields (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null,
  profile_version_id uuid not null,
  field_name text not null check (length(btrim(field_name)) > 0),
  field_value text not null check (length(field_value) > 0),
  source text not null
    check (source in ('customer', 'staff', 'document', 'ai', 'import')),
  status text not null
    check (status in ('unverified', 'verified', 'rejected', 'superseded')),
  verified_at timestamptz,
  source_document_id uuid,
  created_at timestamptz not null default now(),
  constraint customer_profile_fields_version_fk
    foreign key (customer_id, profile_version_id)
    references public.customer_profile_versions (customer_id, id)
    on delete cascade,
  constraint customer_profile_fields_version_name_key
    unique (profile_version_id, field_name)
);

comment on table public.customer_profile_fields is
  'Versioned profile fields. Duplicate field names within one version are rejected.';
comment on column public.customer_profile_fields.source_document_id is
  'Optional document provenance. Foreign key to the future document-vault table will be added later.';

create index customer_profile_fields_version_idx
  on public.customer_profile_fields (profile_version_id);
create index customer_profile_fields_customer_field_idx
  on public.customer_profile_fields (customer_id, field_name);
create index customer_profile_fields_customer_status_idx
  on public.customer_profile_fields (customer_id, status);

create trigger customer_identities_set_updated_at
before update on public.customer_identities
for each row execute function public.set_updated_at();

create trigger shop_customer_links_set_updated_at
before update on public.shop_customer_links
for each row execute function public.set_updated_at();

create trigger shop_access_grants_set_updated_at
before update on public.shop_access_grants
for each row execute function public.set_updated_at();

create trigger customer_profile_versions_set_updated_at
before update on public.customer_profile_versions
for each row execute function public.set_updated_at();

alter table public.customer_identities enable row level security;
alter table public.shop_customer_links enable row level security;
alter table public.shop_access_grants enable row level security;
alter table public.customer_profile_versions enable row level security;
alter table public.customer_profile_fields enable row level security;

-- No authenticated write policies are created in this slice. Writes are
-- intentionally service-role/trusted-API only until the API authorization
-- transaction and profile-correction endpoints are approved.
