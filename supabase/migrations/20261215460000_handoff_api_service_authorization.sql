-- Step 6/7 follow-up: allow the trusted API service role to evaluate the same
-- staff customer-management authorization used by staff SQL RPCs before
-- listing/completing/cancelling human handoff sessions for a tenant/customer.

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.automation_staff_can_manage_customer(uuid, uuid, uuid)
      to service_role;
  end if;
end
$$;
