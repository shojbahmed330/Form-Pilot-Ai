-- Step 2 follow-up: customer-session status view for an already-opened request.
--
-- The QR token is single-consumption to open the authenticated upload flow
-- (OD-05). Once opened, the customer portal refreshes status by request ID
-- through this security-definer function, which resolves the owning customer
-- from auth.uid(), never accepts a customer ID, and returns only safe fields.

create or replace function public.customer_document_request_view(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_customer_id uuid := app.current_customer_id();
  v_request public.document_requests;
  v_application record;
  v_items jsonb;
begin
  if v_customer_id is null or app.current_role() <> 'customer' then
    return jsonb_build_object('ok', false, 'reason', 'unauthenticated');
  end if;

  if public.customer_deletion_is_pending(v_customer_id) then
    return jsonb_build_object('ok', false, 'reason', 'deletion_pending');
  end if;

  select * into v_request
  from public.document_requests
  where id = p_request_id
    and customer_id = v_customer_id;

  if v_request.id is null then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;

  if v_request.status = 'cancelled' then
    return jsonb_build_object('ok', false, 'reason', 'cancelled');
  end if;

  if v_request.status = 'expired' or v_request.expires_at <= now() then
    return jsonb_build_object('ok', false, 'reason', 'request_expired');
  end if;

  select title, destination_name into v_application
  from public.applications
  where id = v_request.application_id
    and customer_id = v_customer_id;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', dri.id,
        'requirement_item_id', dri.requirement_item_id,
        'kind', ri.kind,
        'key', ri.key,
        'label', ri.label,
        'status', dri.status,
        'document_category', ri.document_category,
        'accepted_mime_types', ri.accepted_mime_types,
        'max_size_bytes', ri.max_size_bytes,
        'format_hint', ri.format_hint
      )
      order by ri.created_at, ri.key
    ),
    '[]'::jsonb
  )
  into v_items
  from public.document_request_items dri
  join public.requirement_items ri on ri.id = dri.requirement_item_id
  where dri.request_id = v_request.id;

  return jsonb_build_object(
    'ok', true,
    'request_id', v_request.id,
    'customer_id', v_request.customer_id,
    'status', v_request.status,
    'expires_at', v_request.expires_at,
    'application_title', v_application.title,
    'application_destination', v_application.destination_name,
    'items', v_items
  );
end;
$$;

revoke all on function public.customer_document_request_view(uuid) from public, anon;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.customer_document_request_view(uuid) to authenticated;
  end if;
end
$$;

-- When a vault scan first becomes clean, refresh every document request item
-- that resolved to that version so the request advances to ready automatically
-- and emits its notification/audit events.
create or replace function public.document_request_refresh_for_version()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_request_id uuid;
begin
  for v_request_id in
    select distinct request_id
    from public.document_request_items
    where resolved_document_version_id = new.id
  loop
    perform public.document_request_refresh(v_request_id);
  end loop;

  return new;
end;
$$;

revoke all on function public.document_request_refresh_for_version()
  from public, anon, authenticated;

drop trigger if exists customer_document_versions_refresh_requests
  on public.customer_document_versions;
create trigger customer_document_versions_refresh_requests
after update of scan_status on public.customer_document_versions
for each row
when (new.scan_status = 'clean' and old.scan_status is distinct from 'clean')
execute function public.document_request_refresh_for_version();
