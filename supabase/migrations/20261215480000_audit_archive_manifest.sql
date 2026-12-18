-- Step 8 local-safe: audit retention archival manifest. U-29 audit rows remain
-- append-only/immutable; retention is enforced by creating an immutable hash
-- manifest for an approved period instead of deleting audit events.

create table public.organization_audit_archives (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations (id) on delete restrict,
  period_start timestamptz not null,
  period_end timestamptz not null,
  event_count integer not null check (event_count > 0),
  events_sha256 text not null check (events_sha256 ~ '^[0-9a-f]{64}$'),
  created_by_member_id uuid
    references public.organization_members (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint organization_audit_archives_period_order check (period_end > period_start)
);

comment on table public.organization_audit_archives is
  'Immutable hash manifests for audit retention/archival. Audit events themselves are never deleted under U-29.';

create index organization_audit_archives_org_created_idx
  on public.organization_audit_archives (organization_id, created_at desc);

create or replace function public.organization_audit_archives_reject_mutation()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
begin
  raise exception 'audit_archive_immutable';
end;
$$;

create trigger organization_audit_archives_immutable
before update or delete on public.organization_audit_archives
for each row execute function public.organization_audit_archives_reject_mutation();

alter table public.organization_audit_archives enable row level security;

create policy organization_audit_archives_staff_select
on public.organization_audit_archives
for select
to authenticated
using (
  app.current_staff_member_id() is not null
  and organization_id = app.current_staff_organization_id()
  and app.current_staff_role() in ('owner', 'admin')
);

revoke all on public.organization_audit_archives from public, anon, authenticated;
revoke all on function public.organization_audit_archives_reject_mutation()
  from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant select on public.organization_audit_archives to authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all privileges on public.organization_audit_archives to service_role;
  end if;
end
$$;

create or replace function public.organization_audit_archive_range(
  p_organization_id uuid,
  p_before timestamptz,
  p_limit integer default 5000
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_before timestamptz := coalesce(p_before, now());
  v_events jsonb;
  v_count integer;
  v_first timestamptz;
  v_last timestamptz;
  v_hash text;
  v_archive public.organization_audit_archives;
  v_actor uuid := app.current_staff_member_id();
begin
  if p_organization_id is null or not exists (
    select 1 from public.organizations o
    where o.id = p_organization_id and o.status = 'active'
  ) then
    raise exception 'organization_not_found';
  end if;

  if p_limit is null or p_limit < 1 or p_limit > 10_000 then
    raise exception 'audit_archive_limit_invalid';
  end if;

  select
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', e.id,
          'organization_id', e.organization_id,
          'actor_member_id', e.actor_member_id,
          'actor_type', e.actor_type,
          'action', e.action,
          'target_type', e.target_type,
          'target_id', e.target_id,
          'metadata', e.metadata,
          'created_at', e.created_at
        )
        order by e.created_at asc, e.id asc
      ),
      '[]'::jsonb
    ),
    count(*),
    min(e.created_at),
    max(e.created_at)
  into v_events, v_count, v_first, v_last
  from (
    select *
    from public.organization_audit_events
    where organization_id = p_organization_id
      and created_at < v_before
    order by created_at asc, id asc
    limit p_limit
  ) as e;

  if v_count = 0 then
    raise exception 'audit_archive_empty';
  end if;

  v_hash := encode(sha256(convert_to(v_events::text, 'UTF8')), 'hex');

  insert into public.organization_audit_archives (
    organization_id,
    period_start,
    period_end,
    event_count,
    events_sha256,
    created_by_member_id
  )
  values (
    p_organization_id,
    least(v_first, v_before - interval '1 microsecond'),
    greatest(v_before, v_first + interval '1 microsecond'),
    v_count,
    v_hash,
    v_actor
  )
  returning * into v_archive;

  insert into public.organization_audit_events (
    organization_id,
    actor_member_id,
    actor_type,
    action,
    target_type,
    target_id,
    metadata
  )
  values (
    p_organization_id,
    v_actor,
    case when v_actor is null then 'system' else 'staff' end,
    'audit.archived',
    'organization',
    p_organization_id::text,
    jsonb_build_object(
      'archive_id', v_archive.id,
      'event_count', v_count,
      'events_sha256', v_hash,
      'period_start', v_archive.period_start,
      'period_end', v_archive.period_end
    )
  );

  return jsonb_build_object(
    'ok', true,
    'archive_id', v_archive.id,
    'organization_id', v_archive.organization_id,
    'period_start', v_archive.period_start,
    'period_end', v_archive.period_end,
    'event_count', v_archive.event_count,
    'events_sha256', v_archive.events_sha256,
    'created_at', v_archive.created_at
  );
end;
$$;

revoke all on function public.organization_audit_archive_range(uuid, timestamptz, integer)
  from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.organization_audit_archive_range(uuid, timestamptz, integer)
      to service_role;
  end if;
end
$$;
