-- Task 20 continuation: operator application field preparation and reviewer field verification.

create table public.application_fields (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null,
  customer_id uuid not null,
  field_key text not null check (field_key ~ '^[a-z][a-z0-9_]{0,63}$'),
  field_value text not null check (length(field_value) <= 4000),
  source text not null default 'staff'
    check (source in ('customer', 'staff', 'ai', 'import')),
  verification_status text not null default 'unverified'
    check (verification_status in ('unverified', 'verified', 'rejected')),
  verified_by_member_id uuid
    references public.organization_members (id) on delete restrict,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint application_fields_application_fk
    foreign key (customer_id, application_id)
    references public.applications (customer_id, id)
    on delete cascade,
  constraint application_fields_application_key_unique
    unique (application_id, field_key)
);

comment on table public.application_fields is
  'Prepared application values with source and reviewer verification state. Customer reads own fields; writes via trusted staff RPC only.';

create index application_fields_application_idx
  on public.application_fields (application_id);

create trigger application_fields_set_updated_at
before update on public.application_fields
for each row execute function public.set_updated_at();

alter table public.application_fields enable row level security;

create policy application_fields_customer_select
on public.application_fields
for select
to authenticated
using (
  app.current_role() = 'customer'
  and customer_id = app.current_customer_id()
  and not public.customer_deletion_is_pending(customer_id)
  and exists (
    select 1 from public.applications a
    where a.id = application_fields.application_id
      and a.customer_id = application_fields.customer_id
  )
);

create policy application_fields_staff_select
on public.application_fields
for select
to authenticated
using (
  app.current_staff_member_id() is not null
  and exists (
    select 1 from public.applications a
    where a.id = application_fields.application_id
      and a.customer_id = application_fields.customer_id
      and a.tenant_id = app.current_staff_organization_id()
      and (
        app.current_staff_role() in ('owner', 'admin')
        or exists (
          select 1 from public.customer_assignments ca
          where ca.organization_id = app.current_staff_organization_id()
            and ca.customer_id = a.customer_id
            and ca.member_id = app.current_staff_member_id()
        )
      )
  )
);

create or replace function public.staff_set_application_field(
  p_application_id uuid,
  p_field_key text,
  p_field_value text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_app record;
  v_key text := lower(nullif(btrim(p_field_key), ''));
  v_value text := nullif(btrim(p_field_value), '');
  v_id uuid;
begin
  select * into v_app from public.applications where id = p_application_id;
  if v_app.id is null then raise exception 'application_not_found'; end if;
  if v_app.tenant_id is distinct from app.current_staff_organization_id() then
    raise exception 'application_not_in_organization';
  end if;
  perform public.staff_assert_customer_access(v_app.customer_id, array['owner', 'admin', 'operator']);

  if v_key is null or v_key !~ '^[a-z][a-z0-9_]{0,63}$' then
    raise exception 'field_key_invalid';
  end if;
  if v_value is null then raise exception 'field_value_required'; end if;
  if v_app.status not in ('draft', 'in_preparation', 'changes_requested') then
    raise exception 'application_not_editable';
  end if;

  insert into public.application_fields (
    application_id, customer_id, field_key, field_value, source
  )
  values (p_application_id, v_app.customer_id, v_key, v_value, 'staff')
  on conflict (application_id, field_key) do update
    set field_value = excluded.field_value,
        source = 'staff',
        verification_status = 'unverified',
        verified_by_member_id = null,
        verified_at = null
  returning id into v_id;

  return jsonb_build_object('field_id', v_id, 'field_key', v_key);
end;
$$;

create or replace function public.staff_delete_application_field(p_field_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_field record;
  v_app record;
begin
  select * into v_field from public.application_fields where id = p_field_id;
  if v_field.id is null then raise exception 'field_not_found'; end if;
  select * into v_app from public.applications where id = v_field.application_id;
  if v_app.tenant_id is distinct from app.current_staff_organization_id() then
    raise exception 'application_not_in_organization';
  end if;
  perform public.staff_assert_customer_access(v_app.customer_id, array['owner', 'admin', 'operator']);
  if v_app.status not in ('draft', 'in_preparation', 'changes_requested') then
    raise exception 'application_not_editable';
  end if;
  delete from public.application_fields where id = p_field_id;
  return jsonb_build_object('field_id', p_field_id, 'deleted', true);
end;
$$;

create or replace function public.staff_verify_application_field(
  p_field_id uuid,
  p_status text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_field record;
  v_app record;
  v_member_id uuid := app.current_staff_member_id();
begin
  if p_status not in ('verified', 'rejected') then
    raise exception 'invalid_verification_status';
  end if;
  if app.current_staff_role() <> 'reviewer' then
    raise exception 'reviewer_role_required';
  end if;

  select * into v_field from public.application_fields where id = p_field_id;
  if v_field.id is null then raise exception 'field_not_found'; end if;
  select * into v_app from public.applications where id = v_field.application_id;
  if v_app.tenant_id is distinct from app.current_staff_organization_id() then
    raise exception 'application_not_in_organization';
  end if;
  if not exists (
    select 1 from public.customer_assignments ca
    where ca.organization_id = v_app.tenant_id
      and ca.customer_id = v_app.customer_id
      and ca.member_id = v_member_id
      and ca.assignment_role = 'reviewer'
  ) then
    raise exception 'reviewer_not_assigned';
  end if;
  if v_app.status <> 'awaiting_internal_review' then
    raise exception 'application_not_awaiting_review';
  end if;

  update public.application_fields
  set verification_status = p_status,
      verified_by_member_id = v_member_id,
      verified_at = now()
  where id = p_field_id;

  return jsonb_build_object('field_id', p_field_id, 'verification_status', p_status);
end;
$$;

revoke all on function public.staff_set_application_field(uuid, text, text) from public;
revoke all on function public.staff_delete_application_field(uuid) from public;
revoke all on function public.staff_verify_application_field(uuid, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant select on public.application_fields to authenticated;
    grant execute on function public.staff_set_application_field(uuid, text, text) to authenticated;
    grant execute on function public.staff_delete_application_field(uuid) to authenticated;
    grant execute on function public.staff_verify_application_field(uuid, text) to authenticated;
  end if;
end
$$;
