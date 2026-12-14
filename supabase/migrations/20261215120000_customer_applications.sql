-- Task 20: customer application records and customer-readable status history.
-- Customer-owned read model for applications prepared by authorized staff.
-- Staff/assignment authorization remains blocked by D-07; only customer reads
-- are exposed in this migration. Writes are trusted service-role/API only.

create table public.applications (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null
    references public.customer_identities (id) on delete restrict,
  tenant_id uuid,
  shop_id uuid,
  title text not null check (length(btrim(title)) > 0),
  destination_name text not null check (length(btrim(destination_name)) > 0),
  status text not null default 'draft'
    check (
      status in (
        'draft',
        'in_preparation',
        'awaiting_internal_review',
        'changes_requested',
        'awaiting_customer_approval',
        'approved',
        'submitted',
        'rejected',
        'cancelled'
      )
    ),
  submitted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint applications_customer_id_id_key unique (customer_id, id)
);

comment on table public.applications is
  'Customer-owned application records prepared by authorized staff. Reads are customer-scoped; writes remain service-role/API only until D-07 staff authorization exists.';
comment on column public.applications.tenant_id is
  'Optional tenant context; foreign key deferred until the organization/shop slice.';
comment on column public.applications.shop_id is
  'Optional shop context; foreign key deferred until the organization/shop slice.';

create index applications_customer_updated_idx
  on public.applications (customer_id, updated_at desc);
create index applications_customer_status_idx
  on public.applications (customer_id, status);

create table public.application_status_history (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null,
  customer_id uuid not null,
  from_status text,
  to_status text not null
    check (
      to_status in (
        'draft',
        'in_preparation',
        'awaiting_internal_review',
        'changes_requested',
        'awaiting_customer_approval',
        'approved',
        'submitted',
        'rejected',
        'cancelled'
      )
    ),
  note text,
  actor_type text not null
    check (actor_type in ('customer', 'staff', 'system', 'worker')),
  created_at timestamptz not null default now(),
  constraint application_status_history_application_fk
    foreign key (customer_id, application_id)
    references public.applications (customer_id, id)
    on delete cascade
);

comment on table public.application_status_history is
  'Append-only application status history. Customers read their own history; writes are trusted API/service only.';

create index application_status_history_application_idx
  on public.application_status_history (application_id, created_at asc);

create trigger applications_set_updated_at
before update on public.applications
for each row execute function public.set_updated_at();

alter table public.applications enable row level security;
alter table public.application_status_history enable row level security;

create policy applications_customer_select
on public.applications
for select
to authenticated
using (
  app.current_role() = 'customer'
  and customer_id = app.current_customer_id()
  and not public.customer_deletion_is_pending(customer_id)
);

create policy application_status_history_customer_select
on public.application_status_history
for select
to authenticated
using (
  app.current_role() = 'customer'
  and customer_id = app.current_customer_id()
  and not public.customer_deletion_is_pending(customer_id)
  and exists (
    select 1
    from public.applications a
    where a.id = application_status_history.application_id
      and a.customer_id = application_status_history.customer_id
  )
);

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant select on public.applications to authenticated;
    grant select on public.application_status_history to authenticated;
  end if;
end
$$;
