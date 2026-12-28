-- Owner decision 2026-12-27: customers do not approve through the portal.
-- The Operator shows the final snapshot to the customer and records an
-- operator-attested approval; only then can the Operator submit. The approval
-- still binds to the exact immutable snapshot and records which staff member
-- attested it.

alter table public.application_customer_approvals
  add column if not exists approval_method text not null default 'customer_portal'
    check (approval_method in ('customer_portal', 'operator_attested')),
  add column if not exists recorded_by_member_id uuid
    references public.organization_members (id) on delete restrict;

alter table public.application_customer_approvals
  drop constraint if exists application_customer_approvals_method_shape;

alter table public.application_customer_approvals
  add constraint application_customer_approvals_method_shape
  check (
    (approval_method = 'customer_portal' and recorded_by_member_id is null)
    or (
      approval_method = 'operator_attested'
      and recorded_by_member_id is not null
      and decision = 'approved'
    )
  );

comment on table public.application_customer_approvals is
  'Append-only customer approval decisions bound to one immutable snapshot. Customer portal capture or operator-attested assisted approval.';
comment on column public.application_customer_approvals.approval_method is
  'How approval was captured: customer_portal (legacy/optional) or operator_attested (staff showed the snapshot to the customer outside the portal).';
comment on column public.application_customer_approvals.recorded_by_member_id is
  'Staff member who attested customer approval; required for operator_attested rows.';

drop policy if exists application_customer_approvals_staff_select
on public.application_customer_approvals;
create policy application_customer_approvals_staff_select
on public.application_customer_approvals
for select
to authenticated
using (
  app.current_staff_member_id() is not null
  and not public.customer_deletion_is_pending(customer_id)
  and exists (
    select 1
    from public.applications a
    where a.id = application_customer_approvals.application_id
      and a.customer_id = application_customer_approvals.customer_id
      and a.tenant_id = app.current_staff_organization_id()
  )
  and (
    app.current_staff_role() in ('owner', 'admin')
    or exists (
      select 1
      from public.customer_assignments ca
      where ca.organization_id = app.current_staff_organization_id()
        and ca.customer_id = application_customer_approvals.customer_id
        and ca.member_id = app.current_staff_member_id()
    )
  )
);

create or replace function public.staff_record_assisted_customer_approval(
  p_application_id uuid,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_member_id uuid := app.current_staff_member_id();
  v_org uuid := app.current_staff_organization_id();
  v_app public.applications;
  v_snapshot public.application_snapshots;
  v_approval_id uuid;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if v_member_id is null or v_org is null then
    raise exception 'staff_auth_required';
  end if;

  if p_application_id is null then
    raise exception 'application_not_found';
  end if;

  select * into v_app
  from public.applications
  where id = p_application_id
  for update;

  if v_app.id is null or v_app.tenant_id is distinct from v_org then
    raise exception 'application_not_found';
  end if;

  perform public.staff_assert_customer_access(
    v_app.customer_id,
    array['owner', 'admin', 'operator']
  );

  if public.customer_deletion_is_pending(v_app.customer_id) then
    raise exception 'customer_deletion_pending';
  end if;

  if v_app.status <> 'awaiting_customer_approval' then
    raise exception 'application_not_awaiting_customer_approval';
  end if;

  select * into v_snapshot
  from public.application_snapshots
  where application_id = v_app.id
    and customer_id = v_app.customer_id
  order by snapshot_number desc
  limit 1;

  if v_snapshot.id is null then
    raise exception 'application_snapshot_required';
  end if;

  insert into public.application_customer_approvals (
    application_id,
    customer_id,
    decision,
    note,
    snapshot_id,
    approval_method,
    recorded_by_member_id
  )
  values (
    v_app.id,
    v_app.customer_id,
    'approved',
    v_note,
    v_snapshot.id,
    'operator_attested',
    v_member_id
  )
  returning id into v_approval_id;

  update public.applications
  set status = 'approved'
  where id = v_app.id;

  insert into public.application_status_history (
    application_id,
    customer_id,
    from_status,
    to_status,
    note,
    actor_type
  )
  values (
    v_app.id,
    v_app.customer_id,
    v_app.status,
    'approved',
    'Customer approved (operator-attested)',
    'staff'
  );

  return jsonb_build_object(
    'approval_id', v_approval_id,
    'application_id', v_app.id,
    'status', 'approved',
    'snapshot_id', v_snapshot.id,
    'approval_method', 'operator_attested'
  );
end;
$$;

revoke all on function public.staff_record_assisted_customer_approval(uuid, text)
  from public, anon;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.staff_record_assisted_customer_approval(uuid, text)
      to authenticated;
  end if;
end
$$;
