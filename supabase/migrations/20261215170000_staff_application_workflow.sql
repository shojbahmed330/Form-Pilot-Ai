-- Task 20 continuation: staff application workflow for Operator/Reviewer.
-- Additive: staff read policies, create/update/submit/review RPCs, review table.
-- Customer approval/snapshot workflow remains separate.

create table public.application_reviews (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null,
  customer_id uuid not null,
  reviewer_member_id uuid not null
    references public.organization_members (id) on delete restrict,
  decision text not null check (decision in ('approved', 'changes_requested')),
  note text,
  created_at timestamptz not null default now(),
  constraint application_reviews_application_fk
    foreign key (customer_id, application_id)
    references public.applications (customer_id, id)
    on delete cascade
);

comment on table public.application_reviews is
  'Append-only internal review decisions. Reviewer notes are staff-only; customer approval is separate.';

create index application_reviews_application_idx
  on public.application_reviews (application_id, created_at desc);

alter table public.application_reviews enable row level security;

create policy applications_staff_select
on public.applications
for select
to authenticated
using (
  app.current_staff_member_id() is not null
  and tenant_id = app.current_staff_organization_id()
  and not public.customer_deletion_is_pending(customer_id)
  and (
    app.current_staff_role() in ('owner', 'admin')
    or exists (
      select 1 from public.customer_assignments ca
      where ca.organization_id = app.current_staff_organization_id()
        and ca.customer_id = applications.customer_id
        and ca.member_id = app.current_staff_member_id()
    )
  )
);

create policy application_status_history_staff_select
on public.application_status_history
for select
to authenticated
using (
  app.current_staff_member_id() is not null
  and exists (
    select 1 from public.applications a
    where a.id = application_status_history.application_id
      and a.customer_id = application_status_history.customer_id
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

create policy application_reviews_staff_select
on public.application_reviews
for select
to authenticated
using (
  app.current_staff_member_id() is not null
  and exists (
    select 1 from public.applications a
    where a.id = application_reviews.application_id
      and a.customer_id = application_reviews.customer_id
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

create or replace function public.staff_assert_customer_access(
  p_customer_id uuid,
  p_roles text[]
)
returns uuid
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_member_id uuid := app.current_staff_member_id();
  v_org uuid := app.current_staff_organization_id();
  v_role text := app.current_staff_role();
begin
  if v_member_id is null then
    raise exception 'staff_auth_required';
  end if;

  if v_role is null or not (v_role = any(p_roles)) then
    raise exception 'staff_role_not_permitted';
  end if;

  if not exists (
    select 1 from public.customer_identities where id = p_customer_id
  ) then
    raise exception 'customer_not_found';
  end if;

  if v_role not in ('owner', 'admin') and not exists (
    select 1 from public.customer_assignments ca
    where ca.organization_id = v_org
      and ca.customer_id = p_customer_id
      and ca.member_id = v_member_id
  ) then
    raise exception 'customer_not_assigned';
  end if;

  return v_org;
end;
$$;

revoke all on function public.staff_assert_customer_access(uuid, text[]) from public;

create or replace function public.staff_create_application(
  p_customer_id uuid,
  p_title text,
  p_destination_name text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_org uuid := public.staff_assert_customer_access(
    p_customer_id,
    array['owner', 'admin', 'operator']
  );
  v_title text := nullif(btrim(p_title), '');
  v_destination text := nullif(btrim(p_destination_name), '');
  v_id uuid;
begin
  if v_title is null or v_destination is null then
    raise exception 'application_fields_required';
  end if;

  insert into public.applications (
    customer_id, tenant_id, title, destination_name, status
  )
  values (p_customer_id, v_org, v_title, v_destination, 'draft')
  returning id into v_id;

  insert into public.application_status_history (
    application_id, customer_id, to_status, note, actor_type
  )
  values (v_id, p_customer_id, 'draft', 'Application created', 'staff');

  return jsonb_build_object('application_id', v_id, 'status', 'draft');
end;
$$;

create or replace function public.staff_update_application(
  p_application_id uuid,
  p_title text,
  p_destination_name text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_app record;
  v_title text := nullif(btrim(p_title), '');
  v_destination text := nullif(btrim(p_destination_name), '');
begin
  select * into v_app from public.applications where id = p_application_id;
  if v_app.id is null then raise exception 'application_not_found'; end if;
  perform public.staff_assert_customer_access(v_app.customer_id, array['owner', 'admin', 'operator']);
  if v_title is null or v_destination is null then raise exception 'application_fields_required'; end if;
  if v_app.status not in ('draft', 'in_preparation', 'changes_requested') then
    raise exception 'application_not_editable';
  end if;
  update public.applications
  set title = v_title, destination_name = v_destination
  where id = p_application_id;
  return jsonb_build_object('application_id', p_application_id, 'status', v_app.status);
end;
$$;

create or replace function public.staff_submit_application_for_review(p_application_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_app record;
begin
  select * into v_app from public.applications where id = p_application_id;
  if v_app.id is null then raise exception 'application_not_found'; end if;
  perform public.staff_assert_customer_access(v_app.customer_id, array['owner', 'admin', 'operator']);
  if v_app.status not in ('draft', 'in_preparation', 'changes_requested') then
    raise exception 'application_not_submittable';
  end if;
  update public.applications set status = 'awaiting_internal_review' where id = p_application_id;
  insert into public.application_status_history (
    application_id, customer_id, from_status, to_status, note, actor_type
  ) values (
    p_application_id, v_app.customer_id, v_app.status, 'awaiting_internal_review',
    'Submitted for internal review', 'staff'
  );
  return jsonb_build_object('application_id', p_application_id, 'status', 'awaiting_internal_review');
end;
$$;

create or replace function public.staff_record_application_review(
  p_application_id uuid,
  p_decision text,
  p_note text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_app record;
  v_member_id uuid := app.current_staff_member_id();
  v_role text := app.current_staff_role();
  v_next_status text;
  v_review_id uuid;
begin
  if p_decision not in ('approved', 'changes_requested') then
    raise exception 'invalid_review_decision';
  end if;

  select * into v_app from public.applications where id = p_application_id;
  if v_app.id is null then raise exception 'application_not_found'; end if;

  if v_role <> 'reviewer' then
    raise exception 'reviewer_role_required';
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

  v_next_status := case when p_decision = 'approved' then 'awaiting_customer_approval' else 'changes_requested' end;

  insert into public.application_reviews (
    application_id, customer_id, reviewer_member_id, decision, note
  )
  values (p_application_id, v_app.customer_id, v_member_id, p_decision, nullif(btrim(p_note), ''))
  returning id into v_review_id;

  update public.applications set status = v_next_status where id = p_application_id;

  insert into public.application_status_history (
    application_id, customer_id, from_status, to_status, note, actor_type
  ) values (
    p_application_id, v_app.customer_id, v_app.status, v_next_status,
    case when p_decision = 'approved' then 'Internal review approved' else 'Changes requested by reviewer' end,
    'staff'
  );

  return jsonb_build_object(
    'review_id', v_review_id,
    'application_id', p_application_id,
    'decision', p_decision,
    'status', v_next_status
  );
end;
$$;

revoke all on function public.staff_create_application(uuid, text, text) from public;
revoke all on function public.staff_update_application(uuid, text, text) from public;
revoke all on function public.staff_submit_application_for_review(uuid) from public;
revoke all on function public.staff_record_application_review(uuid, text, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant select on public.application_reviews to authenticated;
    grant execute on function public.staff_create_application(uuid, text, text) to authenticated;
    grant execute on function public.staff_update_application(uuid, text, text) to authenticated;
    grant execute on function public.staff_submit_application_for_review(uuid) to authenticated;
    grant execute on function public.staff_record_application_review(uuid, text, text) to authenticated;
  end if;
end
$$;
