-- Local rollback-only test for multi-organization staff workspaces.

begin;

insert into public.organizations (id, name, slug)
values
  ('b1000000-0000-4000-8000-000000000001', 'Shop A', 'shop-a'),
  ('b1000000-0000-4000-8000-000000000002', 'Shop B', 'shop-b'),
  ('b1000000-0000-4000-8000-000000000003', 'Shop C', 'shop-c');

insert into public.shops (id, organization_id, name, status)
values
  ('c1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'Shop A Main', 'active'),
  ('c1000000-0000-4000-8000-000000000002', 'b1000000-0000-4000-8000-000000000002', 'Shop B Main', 'active'),
  ('c1000000-0000-4000-8000-000000000003', 'b1000000-0000-4000-8000-000000000003', 'Shop C Main', 'active');

-- Same auth user is Owner of Shop A (earlier) and Operator of Shop B (later).
insert into public.organization_members (
  id, organization_id, auth_user_id, display_name, role, status, created_at
)
values
  ('d1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'Multi Owner', 'owner', 'active', now() - interval '2 days'),
  ('d1000000-0000-4000-8000-000000000002', 'b1000000-0000-4000-8000-000000000002', 'e1000000-0000-4000-8000-000000000001', 'Multi Operator', 'operator', 'active', now() - interval '1 day');

insert into public.organization_invitations (
  organization_id, email, role, status, token_hash, expires_at
)
values
  ('b1000000-0000-4000-8000-000000000001', 'a-invite@example.test', 'operator', 'pending', repeat('1', 64), now() + interval '7 days'),
  ('b1000000-0000-4000-8000-000000000002', 'b-invite@example.test', 'operator', 'pending', repeat('2', 64), now() + interval '7 days');

insert into public.platform_super_admins (auth_user_id, display_name, status)
values ('e1000000-0000-4000-8000-000000000001', 'Multi Owner', 'active');

set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', 'e1000000-0000-4000-8000-000000000001',
    'email', 'multi@example.test',
    'role', 'authenticated'
  )::text,
  true
);

do $$
declare
  v_row record;
  v_json jsonb;
  v_count integer;
begin
  -- Both memberships are listed; earliest active membership is selected by default.
  select count(*) into v_count from public.staff_list_my_workspaces();
  if v_count <> 2 then
    raise exception 'expected 2 workspaces, got %', v_count;
  end if;

  select * into v_row
  from public.staff_list_my_workspaces()
  where is_active;
  if v_row.organization_id <> 'b1000000-0000-4000-8000-000000000001' or v_row.role <> 'owner' then
    raise exception 'expected Shop A owner as default active workspace';
  end if;

  if app.current_staff_member_id() <> 'd1000000-0000-4000-8000-000000000001'
     or app.current_staff_organization_id() <> 'b1000000-0000-4000-8000-000000000001'
     or app.current_staff_role() <> 'owner' then
    raise exception 'current staff helpers should resolve Shop A owner';
  end if;

  -- Cross-organization RLS: as Shop A owner, Shop B invitation must stay hidden.
  select count(*) into v_count from public.organization_invitations;
  if v_count <> 1 then
    raise exception 'expected only Shop A invitation visible, got %', v_count;
  end if;
  if exists (
    select 1 from public.organization_invitations
    where organization_id = 'b1000000-0000-4000-8000-000000000002'
  ) then
    raise exception 'cross-organization invitation leak';
  end if;

  -- Switch active workspace to Shop B; role/member helpers must follow.
  perform public.staff_set_active_organization('b1000000-0000-4000-8000-000000000002');

  select * into v_row
  from public.staff_list_my_workspaces()
  where is_active;
  if v_row.organization_id <> 'b1000000-0000-4000-8000-000000000002' or v_row.role <> 'operator' then
    raise exception 'expected Shop B operator as active workspace after switch';
  end if;

  if app.current_staff_member_id() <> 'd1000000-0000-4000-8000-000000000002'
     or app.current_staff_organization_id() <> 'b1000000-0000-4000-8000-000000000002'
     or app.current_staff_role() <> 'operator' then
    raise exception 'current staff helpers should resolve Shop B operator after switch';
  end if;

  -- Operator cannot create a shop.
  begin
    perform public.staff_create_shop('Not Allowed');
    raise exception 'operator should not create shop';
  exception
    when others then
      if sqlerrm not like '%staff_admin_required%' then raise; end if;
  end;

  -- Non-member organization cannot be selected.
  begin
    perform public.staff_set_active_organization('b1000000-0000-4000-8000-000000000003');
    raise exception 'non-member switch must fail';
  exception
    when others then
      if sqlerrm not like '%workspace_not_member%' then raise; end if;
  end;

  -- Switch back to Shop A owner and create a shop in that organization.
  perform public.staff_set_active_organization('b1000000-0000-4000-8000-000000000001');
  perform public.staff_create_shop('Shop A Second Branch');
  if not exists (
    select 1 from public.shops
    where organization_id = 'b1000000-0000-4000-8000-000000000001'
      and name = 'Shop A Second Branch'
  ) then
    raise exception 'created shop missing in Shop A';
  end if;
  if not exists (
    select 1 from public.organization_audit_events
    where organization_id = 'b1000000-0000-4000-8000-000000000001'
      and action = 'shop.created'
  ) then
    raise exception 'shop.created audit event missing';
  end if;

  -- Platform super admin creates a new organization with its first shop.
  v_json := public.platform_create_organization_with_shop(
    'Brand New Shop', 'brand-new-shop', 'Brand New Main'
  );
  if (v_json ->> 'slug') <> 'brand-new-shop' then
    raise exception 'created organization slug mismatch';
  end if;

  if app.current_staff_organization_id() <> (v_json ->> 'organization_id')::uuid
     or app.current_staff_role() <> 'owner' then
    raise exception 'new organization should become active workspace as owner';
  end if;

  if not exists (
    select 1 from public.shops
    where organization_id = (v_json ->> 'organization_id')::uuid
      and name = 'Brand New Main'
  ) then
    raise exception 'first shop missing in new organization';
  end if;

  if not exists (
    select 1 from public.organization_settings
    where organization_id = (v_json ->> 'organization_id')::uuid
  ) then
    raise exception 'default organization settings missing for new organization';
  end if;

  select count(*) into v_count from public.staff_list_my_workspaces();
  if v_count <> 3 then
    raise exception 'expected 3 workspaces after organization creation, got %', v_count;
  end if;

  -- Duplicate slug is rejected.
  begin
    perform public.platform_create_organization_with_shop('Duplicate', 'brand-new-shop', 'Other');
    raise exception 'duplicate slug must fail';
  exception
    when others then
      if sqlerrm not like '%organization_slug_taken%' then raise; end if;
  end;
end
$$;

-- Non-super-admin cannot create organizations.
reset role;
delete from public.platform_super_admins where auth_user_id = 'e1000000-0000-4000-8000-000000000001';
set local role authenticated;
do $$
begin
  begin
    perform public.platform_create_organization_with_shop('Nope', 'nope-org', 'Nope Shop');
    raise exception 'non-super-admin must not create organizations';
  exception
    when others then
      if sqlerrm not like '%platform_super_admin_required%' then raise; end if;
  end;
end
$$;

reset role;
rollback;
