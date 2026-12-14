-- Task 20 continuation: customer-safe activity feed from existing records.
-- security_invoker keeps underlying RLS active; the view further restricts to
-- the authenticated customer and blocks pending-deletion accounts.

create or replace view public.customer_activity
with (security_invoker = true) as
select *
from (
  select
    h.customer_id,
    h.created_at as occurred_at,
    'application_status'::text as event_type,
    h.application_id as source_id,
    ('Application status: ' || h.to_status)::text as title,
    coalesce(h.note, '')::text as description
  from public.application_status_history h

  union all

  select
    g.customer_id,
    g.granted_at as occurred_at,
    'access_granted'::text as event_type,
    g.id as source_id,
    'Access granted'::text as title,
    array_to_string(g.purposes, ', ') as description
  from public.shop_access_grants g

  union all

  select
    g.customer_id,
    g.revoked_at as occurred_at,
    'access_revoked'::text as event_type,
    g.id as source_id,
    'Access revoked'::text as title,
    array_to_string(g.purposes, ', ') as description
  from public.shop_access_grants g
  where g.revoked_at is not null

  union all

  select
    v.customer_id,
    v.created_at as occurred_at,
    'profile_version'::text as event_type,
    v.id as source_id,
    ('Profile version ' || v.version::text) as title,
    coalesce(v.change_reason, '')::text as description
  from public.customer_profile_versions v
) events
where events.customer_id = app.current_customer_id()
  and not public.customer_deletion_is_pending(events.customer_id);

comment on view public.customer_activity is
  'Customer-scoped activity feed derived from status history, access grants, and profile versions. No internal scanner/reviewer notes are exposed.';

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant select on public.customer_activity to authenticated;
  end if;
end
$$;
