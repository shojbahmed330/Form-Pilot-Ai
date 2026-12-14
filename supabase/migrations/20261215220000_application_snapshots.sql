-- Task 20 continuation: immutable application snapshots bound to customer approval.
-- An internal reviewer approval freezes the application content. Customer approval
-- must reference that frozen snapshot; snapshots can never be updated or deleted.

create table public.application_snapshots (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null,
  customer_id uuid not null,
  tenant_id uuid,
  snapshot_number integer not null check (snapshot_number > 0),
  title text not null check (length(btrim(title)) > 0),
  destination_name text not null check (length(btrim(destination_name)) > 0),
  fields jsonb not null default '[]'::jsonb check (jsonb_typeof(fields) = 'array'),
  created_by_member_id uuid
    references public.organization_members (id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint application_snapshots_application_fk
    foreign key (customer_id, application_id)
    references public.applications (customer_id, id)
    on delete restrict,
  constraint application_snapshots_application_number_unique
    unique (application_id, snapshot_number),
  constraint application_snapshots_id_application_key
    unique (id, application_id)
);

comment on table public.application_snapshots is
  'Append-only immutable snapshots of application content frozen at internal reviewer approval. Customer approval binds to one snapshot id.';

create index application_snapshots_application_idx
  on public.application_snapshots (application_id, snapshot_number desc);
create index application_snapshots_customer_idx
  on public.application_snapshots (customer_id, created_at desc);

create or replace function public.application_snapshots_reject_mutation()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
begin
  raise exception 'application_snapshot_immutable';
end;
$$;

create trigger application_snapshots_immutable
before update or delete on public.application_snapshots
for each row execute function public.application_snapshots_reject_mutation();

alter table public.application_customer_approvals
  add column if not exists snapshot_id uuid;

alter table public.application_customer_approvals
  drop constraint if exists application_customer_approvals_snapshot_fk;

alter table public.application_customer_approvals
  add constraint application_customer_approvals_snapshot_fk
  foreign key (snapshot_id, application_id)
  references public.application_snapshots (id, application_id)
  on delete restrict;

alter table public.application_snapshots enable row level security;

create policy application_snapshots_customer_select
on public.application_snapshots
for select
to authenticated
using (
  app.current_role() = 'customer'
  and customer_id = app.current_customer_id()
  and not public.customer_deletion_is_pending(customer_id)
  and exists (
    select 1
    from public.applications a
    where a.id = application_snapshots.application_id
      and a.customer_id = application_snapshots.customer_id
  )
);

create policy application_snapshots_staff_select
on public.application_snapshots
for select
to authenticated
using (
  app.current_staff_member_id() is not null
  and tenant_id = app.current_staff_organization_id()
  and not public.customer_deletion_is_pending(customer_id)
  and (
    app.current_staff_role() in ('owner', 'admin')
    or exists (
      select 1
      from public.customer_assignments ca
      where ca.organization_id = app.current_staff_organization_id()
        and ca.customer_id = application_snapshots.customer_id
        and ca.member_id = app.current_staff_member_id()
    )
  )
);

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
  v_snapshot_id uuid;
  v_snapshot_number integer;
  v_fields jsonb;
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

  if p_decision = 'approved' then
    select coalesce(max(snapshot_number), 0) + 1
    into v_snapshot_number
    from public.application_snapshots
    where application_id = p_application_id;

    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'field_key', f.field_key,
          'field_value', f.field_value,
          'source', f.source,
          'verification_status', f.verification_status
        )
        order by f.field_key
      ),
      '[]'::jsonb
    )
    into v_fields
    from public.application_fields f
    where f.application_id = p_application_id;

    insert into public.application_snapshots (
      application_id,
      customer_id,
      tenant_id,
      snapshot_number,
      title,
      destination_name,
      fields,
      created_by_member_id
    )
    values (
      p_application_id,
      v_app.customer_id,
      v_app.tenant_id,
      v_snapshot_number,
      v_app.title,
      v_app.destination_name,
      v_fields,
      v_member_id
    )
    returning id into v_snapshot_id;
  end if;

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
    'status', v_next_status,
    'snapshot_id', v_snapshot_id
  );
end;
$$;

create or replace function public.customer_respond_application_approval(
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
  v_customer_id uuid := app.current_customer_id();
  v_app record;
  v_snapshot record;
  v_next_status text;
  v_approval_id uuid;
begin
  if v_customer_id is null then
    raise exception 'customer_auth_required';
  end if;

  if public.customer_deletion_is_pending(v_customer_id) then
    raise exception 'customer_deletion_pending';
  end if;

  if p_decision not in ('approved', 'changes_requested') then
    raise exception 'invalid_customer_approval_decision';
  end if;

  select * into v_app
  from public.applications
  where id = p_application_id
    and customer_id = v_customer_id;

  if v_app.id is null then
    raise exception 'application_not_found';
  end if;

  if v_app.status <> 'awaiting_customer_approval' then
    raise exception 'application_not_awaiting_customer_approval';
  end if;

  select * into v_snapshot
  from public.application_snapshots
  where application_id = p_application_id
    and customer_id = v_customer_id
  order by snapshot_number desc
  limit 1;

  if v_snapshot.id is null then
    raise exception 'application_snapshot_required';
  end if;

  v_next_status := case when p_decision = 'approved' then 'approved' else 'changes_requested' end;

  insert into public.application_customer_approvals (
    application_id, customer_id, decision, note, snapshot_id
  )
  values (
    p_application_id,
    v_customer_id,
    p_decision,
    nullif(btrim(p_note), ''),
    v_snapshot.id
  )
  returning id into v_approval_id;

  update public.applications
  set status = v_next_status
  where id = p_application_id;

  insert into public.application_status_history (
    application_id, customer_id, from_status, to_status, note, actor_type
  )
  values (
    p_application_id,
    v_customer_id,
    v_app.status,
    v_next_status,
    case when p_decision = 'approved' then 'Customer approved' else 'Customer requested changes' end,
    'customer'
  );

  return jsonb_build_object(
    'approval_id', v_approval_id,
    'application_id', p_application_id,
    'decision', p_decision,
    'status', v_next_status,
    'snapshot_id', v_snapshot.id
  );
end;
$$;

revoke all on function public.application_snapshots_reject_mutation() from public;
revoke all on function public.staff_record_application_review(uuid, text, text) from public;
revoke all on function public.customer_respond_application_approval(uuid, text, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant select on public.application_snapshots to authenticated;
    grant execute on function public.staff_record_application_review(uuid, text, text) to authenticated;
    grant execute on function public.customer_respond_application_approval(uuid, text, text) to authenticated;
  end if;
end
$$;
