-- Step 2 service-role support for document requests:
--   * trusted staff application-management check (mirrors RLS semantics with
--     an active applications.manage grant)
--   * terminal staff cancellation RPC that revokes outstanding tokens
--   * token_issued audit trigger on hashed token creation
--   * refresh handles time-based expiry and returns counts for closed requests

create or replace function public.document_request_staff_can_manage(
  p_application_id uuid,
  p_auth_user_id uuid,
  p_organization_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select exists (
    select 1
    from public.applications a
    join public.customer_identities ci on ci.id = a.customer_id
    join public.organization_members m
      on m.auth_user_id = p_auth_user_id
     and m.organization_id = p_organization_id
     and m.status = 'active'
    join public.organizations o
      on o.id = m.organization_id
     and o.status = 'active'
    where a.id = p_application_id
      and a.tenant_id = p_organization_id
      and ci.status = 'active'
      and not public.customer_deletion_is_pending(a.customer_id)
      and exists (
        select 1
        from public.shop_access_grants g
        where g.customer_id = a.customer_id
          and g.tenant_id = p_organization_id
          and g.status = 'active'
          and (g.expires_at is null or g.expires_at > now())
          and 'applications.manage' = any(g.purposes)
      )
      and (
        m.role in ('owner', 'admin')
        or exists (
          select 1
          from public.customer_assignments ca
          where ca.organization_id = p_organization_id
            and ca.customer_id = a.customer_id
            and ca.member_id = m.id
        )
      )
  );
$$;

comment on function public.document_request_staff_can_manage(uuid, uuid, uuid) is
  'Service-role staff authorization check for managing customer document requests. Requires active member, active tenant, active applications.manage grant, owner/admin or assignment, and no pending deletion.';

revoke all on function public.document_request_staff_can_manage(uuid, uuid, uuid)
  from public, anon, authenticated;

create or replace function public.document_upload_token_audit_issued()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  -- Only non-sensitive metadata is recorded; the token hash is never copied
  -- into the audit detail.
  insert into public.document_request_events (
    request_id, customer_id, event, actor_type, detail
  )
  values (
    new.request_id,
    new.customer_id,
    'token_issued',
    'staff',
    jsonb_build_object(
      'token_id', new.id,
      'max_uses', new.max_uses,
      'expires_at', new.expires_at
    )
  );

  return new;
end;
$$;

revoke all on function public.document_upload_token_audit_issued()
  from public, anon, authenticated;

drop trigger if exists document_upload_tokens_audit_issued
  on public.document_upload_tokens;
create trigger document_upload_tokens_audit_issued
after insert on public.document_upload_tokens
for each row execute function public.document_upload_token_audit_issued();

create or replace function public.document_request_refresh(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_request public.document_requests;
  v_previous_status text;
  v_new_status text;
  v_total integer;
  v_ready integer;
begin
  select * into v_request
  from public.document_requests
  where id = p_request_id
  for update;

  if v_request.id is null then
    raise exception 'document_request_not_found';
  end if;

  select
    count(*) filter (where status <> 'cancelled'),
    count(*) filter (where status = 'ready')
  into v_total, v_ready
  from public.document_request_items
  where request_id = v_request.id;

  if v_request.status = 'cancelled' then
    return jsonb_build_object(
      'request_id', v_request.id,
      'status', 'cancelled',
      'ready_items', 0,
      'total_items', v_total,
      'resume', false
    );
  end if;

  if v_request.status = 'expired' then
    return jsonb_build_object(
      'request_id', v_request.id,
      'status', 'expired',
      'ready_items', v_ready,
      'total_items', v_total,
      'resume', false
    );
  end if;

  -- A completed request is terminal and must not be re-opened or expired by a
  -- later refresh call; only open work expires on the clock.
  if v_request.status <> 'ready' and v_request.expires_at <= now() then
    update public.document_requests
    set status = 'expired'
    where id = v_request.id;

    insert into public.document_request_events (
      request_id, customer_id, event, actor_type
    )
    values (v_request.id, v_request.customer_id, 'request_expired', 'system');

    return jsonb_build_object(
      'request_id', v_request.id,
      'status', 'expired',
      'ready_items', v_ready,
      'total_items', v_total,
      'resume', false
    );
  end if;

  v_previous_status := v_request.status;

  update public.document_request_items dri
  set status = case
        when v.id is null then 'pending'
        when d.status = 'active'
          and v.scan_status = 'clean'
          and (d.expires_at is null or d.expires_at > now()) then 'ready'
        when v.scan_status = 'pending' then 'scan_pending'
        when v.scan_status = 'clean' then 'rejected'
        else 'rejected'
      end,
      updated_at = now()
  from (
    select
      item.id as item_id,
      version.id as version_id
    from public.document_request_items item
    left join public.customer_document_versions version
      on version.id = item.resolved_document_version_id
     and version.customer_id = v_request.customer_id
    left join public.customer_documents document
      on document.id = version.document_id
     and document.customer_id = version.customer_id
    where item.request_id = v_request.id
  ) resolved
  left join public.customer_document_versions v on v.id = resolved.version_id
  left join public.customer_documents d on d.id = v.document_id
  where dri.id = resolved.item_id
    and dri.status <> 'cancelled';

  select
    count(*),
    count(*) filter (where status = 'ready')
  into v_total, v_ready
  from public.document_request_items
  where request_id = v_request.id
    and status <> 'cancelled';

  if v_total = 0 then
    v_new_status := 'cancelled';
  elsif v_ready = v_total then
    v_new_status := 'ready';
  elsif exists (
    select 1 from public.document_request_items
    where request_id = v_request.id and status = 'scan_pending'
  ) then
    v_new_status := 'scan_pending';
  elsif v_ready > 0 then
    v_new_status := 'partially_ready';
  elsif exists (
    select 1 from public.document_request_items
    where request_id = v_request.id and status in ('uploaded', 'validating')
  ) then
    v_new_status := 'validating';
  else
    v_new_status := 'open';
  end if;

  update public.document_requests
  set status = v_new_status
  where id = v_request.id;

  insert into public.document_request_events (request_id, customer_id, event, actor_type, detail)
  values (
    v_request.id,
    v_request.customer_id,
    'refresh',
    'system',
    jsonb_build_object(
      'previous_status', v_previous_status,
      'status', v_new_status,
      'ready_items', v_ready,
      'total_items', v_total
    )
  );

  if v_new_status = 'ready' and v_previous_status <> 'ready' then
    insert into public.customer_notifications (
      customer_id, kind, title, body, source_type, source_id
    )
    values (
      v_request.customer_id,
      'document_request',
      'Your requested documents are ready',
      'All requested items passed validation and security scanning. Your application can continue.',
      'document_request',
      v_request.id
    );

    insert into public.document_request_events (request_id, customer_id, event, actor_type)
    values (v_request.id, v_request.customer_id, 'request_ready', 'system');
  end if;

  return jsonb_build_object(
    'request_id', v_request.id,
    'status', v_new_status,
    'ready_items', v_ready,
    'total_items', v_total,
    'resume', v_new_status = 'ready'
  );
end;
$$;

create or replace function public.document_request_cancel(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_request public.document_requests;
  v_previous_status text;
  v_total integer;
begin
  -- Lock outstanding tokens before the request row so cancellation shares the
  -- same lock order as token redemption (token -> request).
  perform 1
  from public.document_upload_tokens
  where request_id = p_request_id
    and revoked_at is null
  order by id
  for update;

  select * into v_request
  from public.document_requests
  where id = p_request_id
  for update;

  if v_request.id is null then
    raise exception 'document_request_not_found';
  end if;

  select count(*) into v_total
  from public.document_request_items
  where request_id = v_request.id;

  if v_request.status = 'cancelled' then
    return jsonb_build_object(
      'request_id', v_request.id,
      'status', 'cancelled',
      'ready_items', 0,
      'total_items', v_total,
      'resume', false
    );
  end if;

  if v_request.status = 'ready' then
    raise exception 'document_request_ready';
  end if;

  v_previous_status := v_request.status;

  update public.document_request_items
  set status = 'cancelled',
      updated_at = now()
  where request_id = v_request.id
    and status <> 'cancelled';

  update public.document_requests
  set status = 'cancelled'
  where id = v_request.id;

  update public.document_upload_tokens
  set revoked_at = coalesce(revoked_at, now())
  where request_id = v_request.id
    and revoked_at is null;

  insert into public.document_request_events (
    request_id, customer_id, event, actor_type, detail
  )
  values (
    v_request.id,
    v_request.customer_id,
    'request_cancelled',
    'staff',
    jsonb_build_object('previous_status', v_previous_status)
  );

  return jsonb_build_object(
    'request_id', v_request.id,
    'status', 'cancelled',
    'ready_items', 0,
    'total_items', v_total,
    'resume', false
  );
end;
$$;

revoke all on function public.document_request_refresh(uuid) from public, anon, authenticated;
revoke all on function public.document_request_cancel(uuid) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.document_request_staff_can_manage(uuid, uuid, uuid)
      to service_role;
    grant execute on function public.document_request_refresh(uuid) to service_role;
    grant execute on function public.document_request_cancel(uuid) to service_role;
  end if;
end
$$;
