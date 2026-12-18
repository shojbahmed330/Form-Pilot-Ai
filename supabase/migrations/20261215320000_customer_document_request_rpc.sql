-- Step 2 follow-up: customer-session access to the QR document-request flow.
--
-- The base migration (20261215310000) exposes the requirement/request/token RPCs
-- to `service_role` only. The customer portal is a browser client, so a customer
-- must be able to redeem an opaque link and register an upload from their own
-- authenticated session.
--
-- Guarantees added here:
--   * Both functions are `authenticated`-only security definers that resolve the
--     owning customer from `auth.uid()`; they never accept a customer ID argument.
--   * The raw token is never returned: the browser hashes it with SHA-256 and the
--     digest is matched against `document_upload_tokens.token_hash` in SQL, so the
--     full redeem RPC (which returns request data) is never granted to customers.
--   * Item details are only returned when the token, the request, and the caller's
--     customer identity all agree; otherwise a reason code is returned.
--   * Upload registration is bound to the same token, so an expired, revoked,
--     exhausted, or foreign request cannot be written to.

create or replace function public.customer_document_request_redeem(p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_customer_id uuid := app.current_customer_id();
  v_token public.document_upload_tokens;
  v_request public.document_requests;
  v_application record;
  v_items jsonb;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;

  if v_customer_id is null or app.current_role() <> 'customer' then
    return jsonb_build_object('ok', false, 'reason', 'unauthenticated');
  end if;

  if public.customer_deletion_is_pending(v_customer_id) then
    return jsonb_build_object('ok', false, 'reason', 'deletion_pending');
  end if;

  -- Lock order is token then request, matching cancellation and the service
  -- redemption path. The token is locked first so concurrent single-use
  -- redemptions cannot both consume the same link.
  select * into v_token
  from public.document_upload_tokens
  where token_hash = p_token_hash
  for update;

  if v_token.id is null or v_token.customer_id <> v_customer_id then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;

  if v_token.revoked_at is not null then
    return jsonb_build_object('ok', false, 'reason', 'revoked');
  end if;

  if v_token.expires_at <= now() then
    return jsonb_build_object('ok', false, 'reason', 'expired');
  end if;

  if v_token.used_count >= v_token.max_uses then
    return jsonb_build_object('ok', false, 'reason', 'exhausted');
  end if;

  select * into v_request
  from public.document_requests
  where id = v_token.request_id
    and customer_id = v_customer_id
  for update;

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

  -- Count the link use only after the request is proven to belong to the caller.
  update public.document_upload_tokens
  set used_count = used_count + 1,
      last_used_at = now()
  where id = v_token.id;

  insert into public.document_request_events (request_id, customer_id, event, actor_type)
  values (v_request.id, v_request.customer_id, 'token_redeemed', 'customer');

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

create or replace function public.customer_document_request_register_upload(
  p_token_hash text,
  p_request_id uuid,
  p_requirement_item_id uuid,
  p_document_version_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_customer_id uuid := app.current_customer_id();
  v_token public.document_upload_tokens;
  v_request public.document_requests;
  v_item public.document_request_items;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'document_upload_token_invalid';
  end if;

  if v_customer_id is null or app.current_role() <> 'customer' then
    raise exception 'customer_auth_required';
  end if;

  if public.customer_deletion_is_pending(v_customer_id) then
    raise exception 'customer_deletion_pending';
  end if;

  select * into v_token
  from public.document_upload_tokens
  where token_hash = p_token_hash
    and customer_id = v_customer_id
    and request_id = p_request_id;

  if v_token.id is null then
    raise exception 'document_upload_token_invalid';
  end if;

  if v_token.revoked_at is not null then
    raise exception 'document_upload_token_invalid';
  end if;

  if v_token.expires_at <= now() then
    raise exception 'document_upload_token_invalid';
  end if;

  select * into v_request
  from public.document_requests
  where id = p_request_id
    and customer_id = v_customer_id
  for update;

  if v_request.id is null then
    raise exception 'document_request_not_found';
  end if;

  if v_request.status in ('cancelled', 'expired') or v_request.expires_at <= now() then
    raise exception 'document_request_closed';
  end if;

  select * into v_item
  from public.document_request_items
  where request_id = p_request_id
    and requirement_item_id = p_requirement_item_id
  for update;

  if v_item.id is null then
    raise exception 'document_request_item_not_found';
  end if;

  if v_item.status in ('ready', 'available', 'cancelled') then
    raise exception 'document_request_item_closed';
  end if;

  if not exists (
    select 1
    from public.customer_document_versions version
    join public.customer_documents document
      on document.id = version.document_id
     and document.customer_id = version.customer_id
    where version.id = p_document_version_id
      and version.customer_id = v_customer_id
      and (
        v_item.document_category is null
        or document.category = v_item.document_category
      )
  ) then
    raise exception 'document_request_upload_mismatch';
  end if;

  update public.document_request_items
  set status = 'scan_pending',
      resolved_document_version_id = p_document_version_id,
      resolved_at = now(),
      updated_at = now()
  where id = v_item.id;

  update public.document_requests
  set status = 'scan_pending'
  where id = v_request.id;

  insert into public.document_request_events (request_id, customer_id, event, actor_type, detail)
  values (
    v_request.id,
    v_request.customer_id,
    'upload_registered',
    'customer',
    jsonb_build_object(
      'requirement_item_id', p_requirement_item_id,
      'document_version_id', p_document_version_id
    )
  );

  return jsonb_build_object(
    'request_id', v_request.id,
    'request_item_id', v_item.id,
    'status', 'scan_pending'
  );
end;
$$;

revoke all on function public.customer_document_request_redeem(text) from public, anon;
revoke all on function public.customer_document_request_register_upload(text, uuid, uuid, uuid)
  from public, anon;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.customer_document_request_redeem(text) to authenticated;
    grant execute on function public.customer_document_request_register_upload(text, uuid, uuid, uuid)
      to authenticated;
  end if;
end
$$;
