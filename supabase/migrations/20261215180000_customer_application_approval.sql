-- Task 20 continuation: customer approval/change-request response for an application.
-- Internal review approval is separate; this records the customer's decision.

create table public.application_customer_approvals (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null,
  customer_id uuid not null,
  decision text not null check (decision in ('approved', 'changes_requested')),
  note text,
  created_at timestamptz not null default now(),
  constraint application_customer_approvals_application_fk
    foreign key (customer_id, application_id)
    references public.applications (customer_id, id)
    on delete cascade
);

comment on table public.application_customer_approvals is
  'Append-only customer approval decisions. Internal review decisions are stored separately.';

create index application_customer_approvals_application_idx
  on public.application_customer_approvals (application_id, created_at desc);

alter table public.application_customer_approvals enable row level security;

create policy application_customer_approvals_customer_select
on public.application_customer_approvals
for select
to authenticated
using (
  app.current_role() = 'customer'
  and customer_id = app.current_customer_id()
  and not public.customer_deletion_is_pending(customer_id)
  and exists (
    select 1 from public.applications a
    where a.id = application_customer_approvals.application_id
      and a.customer_id = application_customer_approvals.customer_id
  )
);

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

  v_next_status := case when p_decision = 'approved' then 'approved' else 'changes_requested' end;

  insert into public.application_customer_approvals (
    application_id, customer_id, decision, note
  )
  values (p_application_id, v_customer_id, p_decision, nullif(btrim(p_note), ''))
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
    'status', v_next_status
  );
end;
$$;

revoke all on function public.customer_respond_application_approval(uuid, text, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.customer_respond_application_approval(uuid, text, text) to authenticated;
  end if;
end
$$;
