-- Step 1G (local-safe): trusted staff document-read check.
-- Mirrors the customer_documents_staff_select RLS policy exactly so the API's
-- service-role repository cannot grant broader access than an authenticated
-- staff JWT would receive. Returns a boolean only; no document data leaks.

create or replace function public.document_staff_can_read(
  p_customer_id uuid,
  p_auth_user_id uuid,
  p_organization_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select
    exists (
      select 1
      from public.organization_members m
      join public.organizations o on o.id = m.organization_id
      where m.auth_user_id = p_auth_user_id
        and m.organization_id = p_organization_id
        and m.status = 'active'
        and o.status = 'active'
    )
    and not public.customer_deletion_is_pending(p_customer_id)
    and exists (
      select 1
      from public.shop_access_grants g
      where g.customer_id = p_customer_id
        and g.tenant_id = p_organization_id
        and g.status = 'active'
        and (g.expires_at is null or g.expires_at > now())
        and 'documents.read' = any(g.purposes)
    )
    and (
      exists (
        select 1
        from public.organization_members m
        where m.auth_user_id = p_auth_user_id
          and m.organization_id = p_organization_id
          and m.status = 'active'
          and m.role in ('owner', 'admin')
      )
      or exists (
        select 1
        from public.customer_assignments ca
        join public.organization_members m
          on m.id = ca.member_id
         and m.organization_id = ca.organization_id
        where ca.organization_id = p_organization_id
          and ca.customer_id = p_customer_id
          and m.auth_user_id = p_auth_user_id
          and m.status = 'active'
      )
    );
$$;

comment on function public.document_staff_can_read(uuid, uuid, uuid) is
  'Service-role staff authorization check for customer document reads. Mirrors the staff RLS policy: active member, active tenant grant with documents.read, owner/admin or assignment, and no pending deletion.';

revoke all on function public.document_staff_can_read(uuid, uuid, uuid) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.document_staff_can_read(uuid, uuid, uuid) to service_role;
  end if;
end
$$;
