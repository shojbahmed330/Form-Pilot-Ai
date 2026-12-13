-- Consolidated hardening for customer deletion finalization.
--
-- Guards:
--   1. The request must be in verification_pending with verification_status=verified.
--   2. No storage target may remain pending or failed.
--   3. Existing residual database rows still block finalization.
--
-- This is a forward migration; applied history is not rewritten.

create or replace function public.customer_deletion_finalize(
  p_request_id uuid,
  p_customer_reference_hash text,
  p_completed_at timestamptz default now(),
  p_backup_status text default 'provider_expiry_unverified'
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_request public.customer_deletion_requests%rowtype;
  v_deadline_breached boolean;
begin
  select *
  into v_request
  from public.customer_deletion_requests
  where id = p_request_id
  for update;

  if not found then
    raise exception 'deletion_request_not_found';
  end if;

  if v_request.state <> 'verification_pending'
    or v_request.verification_status <> 'verified' then
    raise exception 'deletion_not_verified';
  end if;

  if exists (
    select 1
    from public.customer_deletion_storage_targets
    where request_id = p_request_id
      and status in ('pending', 'failed')
  ) then
    raise exception 'storage_cleanup_incomplete';
  end if;

  if v_request.customer_id is not null then
    if exists (
      select 1 from public.customer_identities where id = v_request.customer_id
    ) then
      raise exception 'customer_data_still_present';
    end if;

    if exists (
      select 1 from public.customer_document_objects where customer_id = v_request.customer_id
    ) then
      raise exception 'customer_documents_still_present';
    end if;

    if exists (
      select 1 from public.customer_profile_fields where customer_id = v_request.customer_id
    ) or exists (
      select 1 from public.customer_profile_versions where customer_id = v_request.customer_id
    ) or exists (
      select 1 from public.shop_access_grants where customer_id = v_request.customer_id
    ) or exists (
      select 1 from public.shop_customer_links where customer_id = v_request.customer_id
    ) then
      raise exception 'customer_data_still_present';
    end if;
  end if;

  v_deadline_breached :=
    v_request.deadline_breached_at is not null
    or p_completed_at >= v_request.deadline_at;

  update public.customer_deletion_requests
  set state = 'completed',
      customer_id = null,
      completed_at = p_completed_at,
      verification_status = 'verified',
      backup_status = p_backup_status,
      deadline_breached_at = case
        when v_deadline_breached then coalesce(deadline_breached_at, p_completed_at)
        else deadline_breached_at
      end,
      updated_at = now()
  where id = p_request_id;

  delete from public.customer_deletion_jobs where request_id = p_request_id;
  delete from public.customer_deletion_steps where request_id = p_request_id;
  delete from public.customer_deletion_storage_targets where request_id = p_request_id;

  insert into public.customer_deletion_tombstones (
    request_id,
    customer_reference_hash,
    completed_at,
    verification_status,
    backup_status,
    deadline_breached
  )
  values (
    p_request_id,
    p_customer_reference_hash,
    p_completed_at,
    'verified',
    p_backup_status,
    v_deadline_breached
  )
  on conflict (request_id) do nothing;

  insert into public.customer_deletion_audit (
    request_id,
    customer_reference_hash,
    event,
    detail_code,
    occurred_at
  )
  values (
    p_request_id,
    p_customer_reference_hash,
    'deletion_completed',
    case when v_deadline_breached then 'deadline_breached' else null end,
    p_completed_at
  );

  return jsonb_build_object(
    'request_id', p_request_id,
    'completed_at', p_completed_at,
    'verification_status', 'verified',
    'backup_status', p_backup_status,
    'deadline_breached', v_deadline_breached
  );
end;
$$;

revoke all on function public.customer_deletion_finalize(uuid, text, timestamptz, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.customer_deletion_finalize(uuid, text, timestamptz, text) to service_role;
  end if;
end
$$;
