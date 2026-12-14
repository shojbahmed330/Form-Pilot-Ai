-- Task 20 continuation: customer self-service account deletion request.
-- Wraps the existing deletion lifecycle function with authenticated customer
-- identity validation; no service-role credentials are required by the client.

create or replace function public.customer_request_account_deletion()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_customer_id uuid := app.current_customer_id();
  v_request_id uuid := gen_random_uuid();
  v_job_id uuid := gen_random_uuid();
  v_result jsonb;
begin
  if v_customer_id is null then
    raise exception 'customer_auth_required';
  end if;

  if not exists (
    select 1 from public.customer_identities
    where id = v_customer_id and status = 'active'
  ) then
    raise exception 'customer_not_active';
  end if;

  v_result := public.customer_deletion_create_request(
    v_request_id,
    v_job_id,
    v_customer_id,
    null,
    null,
    now()
  );

  return jsonb_build_object(
    'created', (v_result ->> 'created')::boolean,
    'request_id', v_result ->> 'request_id',
    'deadline_at', (
      select deadline_at
      from public.customer_deletion_requests
      where id = (v_result ->> 'request_id')::uuid
    )
  );
end;
$$;

revoke all on function public.customer_request_account_deletion() from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.customer_request_account_deletion() to authenticated;
  end if;
end
$$;
