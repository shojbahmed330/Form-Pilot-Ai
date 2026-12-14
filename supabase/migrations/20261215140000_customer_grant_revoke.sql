-- Task 20 continuation: customer-initiated revocation of their own shop access grant.
-- A-27 requires customer-revocable, purpose-specific access. The function runs
-- security definer but validates the authenticated customer mapping and only
-- updates that customer's own active grant. No direct client update policy is
-- added to shop_access_grants.

create or replace function public.customer_revoke_access_grant(p_grant_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_customer_id uuid := app.current_customer_id();
  v_revoked_at timestamptz;
  v_grant_id uuid;
begin
  if v_customer_id is null then
    raise exception 'customer_auth_required';
  end if;

  if public.customer_deletion_is_pending(v_customer_id) then
    raise exception 'customer_deletion_pending';
  end if;

  update public.shop_access_grants
  set
    status = 'revoked',
    revoked_at = now()
  where id = p_grant_id
    and customer_id = v_customer_id
    and status = 'active'
  returning id, revoked_at into v_grant_id, v_revoked_at;

  if v_grant_id is null then
    raise exception 'grant_not_found_or_not_active';
  end if;

  return jsonb_build_object(
    'grant_id', v_grant_id,
    'status', 'revoked',
    'revoked_at', v_revoked_at
  );
end;
$$;

revoke all on function public.customer_revoke_access_grant(uuid) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.customer_revoke_access_grant(uuid) to authenticated;
  end if;
end
$$;
