-- Local rollback-only tests for the Global Website Registry: default deny,
-- explicit hostname (no wildcard subdomain) approval, admin RPC workflow,
-- audit trail, customer support requests, and direct-write denial.

begin;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin bypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
end
$$;

grant usage on schema public to service_role;
grant usage on schema public to authenticated;

insert into public.customer_identities (id, status)
values ('c1111111-1111-4111-8111-111111111111', 'active');

insert into public.customer_auth_identities (customer_id, auth_user_id)
values ('c1111111-1111-4111-8111-111111111111', 'a1111111-1111-4111-8111-111111111111');

insert into public.organizations (id, name, slug)
values ('bbbb1111-1111-4111-8111-111111111111', 'Website Registry Org', 'website-registry-org');

insert into public.organization_members (
  id, organization_id, auth_user_id, display_name, role, status
)
values (
  'cccc1111-1111-4111-8111-111111111111',
  'bbbb1111-1111-4111-8111-111111111111',
  'd1111111-1111-4111-8111-111111111111',
  'Owner', 'owner', 'active'
);

-- Platform Super Admin is a separate platform-level authority (bootstrapped by service role).
select public.platform_super_admin_grant(
  'd1111111-1111-4111-8111-111111111111', 'Platform Creator', 'rollback test'
);

-- Second Business for cross-business isolation checks.
insert into public.organizations (id, name, slug)
values ('bbbb2222-2222-4222-8222-222222222222', 'Second Business', 'second-business-org');

insert into public.organization_members (
  id, organization_id, auth_user_id, display_name, role, status
)
values
  (
    'cccc2222-2222-4222-8222-222222222222',
    'bbbb2222-2222-4222-8222-222222222222',
    'd2222222-2222-4222-8222-222222222222',
    'Second Owner', 'owner', 'active'
  ),
  (
    'cccc3333-3333-4333-8333-333333333333',
    'bbbb2222-2222-4222-8222-222222222222',
    'd3333333-3333-4333-8333-333333333333',
    'Second Operator', 'operator', 'active'
  );

create temp table registry_ids (name text primary key, id uuid) on commit drop;
grant select, insert on registry_ids to authenticated;

-- Default deny for unverified hostnames and seeded in-review BD entries.
do $$
begin
  if public.website_registry_is_host_allowed('bpsc.gov.bd') then
    raise exception 'seeded in-review entry unexpectedly allowed';
  end if;
  if public.website_registry_is_host_allowed('unverified.example.com') then
    raise exception 'unverified domain unexpectedly allowed';
  end if;
  if public.website_registry_is_host_allowed('sub.bpsc.gov.bd') then
    raise exception 'unlisted subdomain unexpectedly allowed';
  end if;
end
$$;

-- Admin creates an entry + explicit hostnames via trusted RPC.
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'd1111111-1111-4111-8111-111111111111', 'role', 'authenticated')::text,
  true
);

do $$
declare
  v_entry jsonb;
  v_entry_id uuid;
  v_hostname_id uuid;
begin
  v_entry := public.staff_website_registry_upsert_entry(
    null, 'registry-test.gov.bd', 'government', 'BD', 'South Asia',
    'Registry Test Portal', 'https://registry-test.gov.bd/', 'Synthetic test entry',
    true, 'official_source_review', 'https://bangladesh.gov.bd/', true,
    'unreviewed', null, 'standard', 'synthetic test',
    array['registry-test.gov.bd', 'sub.registry-test.gov.bd']
  );
  v_entry_id := (v_entry ->> 'id')::uuid;
  insert into registry_ids values ('entry', v_entry_id);

  if v_entry ->> 'status' <> 'in_review' then
    raise exception 'expected in_review entry, got %', v_entry ->> 'status';
  end if;

  begin
    perform public.staff_website_registry_set_entry_status(v_entry_id, 'approved');
    raise exception 'entry approved without ToS/hostname';
  exception
    when others then
      if sqlerrm not like '%website_registry_verification_incomplete%' then
        raise;
      end if;
  end;

  v_entry := public.staff_website_registry_upsert_entry(
    v_entry_id, 'registry-test.gov.bd', 'government', 'BD', 'South Asia',
    'Registry Test Portal', 'https://registry-test.gov.bd/', 'Synthetic test entry',
    true, 'official_source_review', 'https://bangladesh.gov.bd/', true,
    'approved', 'https://registry-test.gov.bd/terms', 'standard', 'ToS approved in test',
    null
  );

  begin
    perform public.staff_website_registry_upsert_hostname(
      v_entry_id, 'evil.example.com', true, false
    );
    raise exception 'hostname outside domain accepted';
  exception
    when others then
      if sqlerrm not like '%website_registry_hostname_outside_domain%' then
        raise;
      end if;
  end;

  select id into v_hostname_id
  from public.website_registry_hostnames
  where entry_id = v_entry_id and hostname = 'registry-test.gov.bd';

  perform public.staff_website_registry_set_hostname_status(v_hostname_id, 'approved');
end
$$;

reset role;

do $$
begin
  if public.website_registry_is_host_allowed('registry-test.gov.bd') then
    raise exception 'entry not yet approved but hostname allowed';
  end if;
end
$$;

set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'd1111111-1111-4111-8111-111111111111', 'role', 'authenticated')::text,
  true
);

do $$
declare
  v_result jsonb;
begin
  v_result := public.staff_website_registry_set_entry_status_reasoned(
    (select id from registry_ids where name = 'entry'), 'approved', 'Global ownership/HTTPS/ToS reviewed'
  );
  if v_result ->> 'status' <> 'approved' then
    raise exception 'entry approval failed';
  end if;

  if not exists (
    select 1 from public.website_registry_audit_events
    where entry_id = (select id from registry_ids where name = 'entry')
      and action = 'entry_status_changed'
      and actor_role = 'super_admin'
      and actor_auth_user_id = 'd1111111-1111-4111-8111-111111111111'::uuid
      and reason = 'Global ownership/HTTPS/ToS reviewed'
      and created_at is not null
  ) then
    raise exception 'global approval audit event missing actor/role/reason';
  end if;

  begin
    perform public.staff_website_registry_set_entry_status_reasoned(
      (select id from registry_ids where name = 'entry'), 'suspended', null
    );
    raise exception 'reasonless global status change must fail';
  exception
    when others then
      if sqlerrm not like '%website_registry_reason_required%' then
        raise;
      end if;
  end;

  -- Business-level approval is a second, separate layer for this Business only.
  v_result := public.staff_business_website_approve(
    (select id from registry_ids where name = 'entry'), 'Business approval for test', null
  );
  if v_result ->> 'organization_id' <> 'bbbb1111-1111-4111-8111-111111111111' then
    raise exception 'business approval was not scoped to the business';
  end if;

  if not exists (
    select 1 from public.website_registry_audit_events
    where entry_id = (select id from registry_ids where name = 'entry')
      and action = 'business_website_approved'
      and business_id = 'bbbb1111-1111-4111-8111-111111111111'::uuid
      and actor_role = 'owner'
      and reason = 'Business approval for test'
      and created_at is not null
  ) then
    raise exception 'business approval audit event missing actor/business/reason';
  end if;
end
$$;

reset role;

do $$
begin
  if not public.website_registry_is_host_allowed('registry-test.gov.bd') then
    raise exception 'approved entry/hostname was not allowed';
  end if;
  if public.website_registry_is_host_allowed('sub.registry-test.gov.bd') then
    raise exception 'unapproved subdomain allowed after entry approval';
  end if;
  if public.website_registry_record_usage('unlisted.registry-test.gov.bd', 'site_discovery', 'bbbb1111-1111-4111-8111-111111111111', null) is not false then
    raise exception 'unlisted subdomain usage not denied';
  end if;
  if public.website_registry_record_usage('registry-test.gov.bd', 'site_discovery', 'bbbb1111-1111-4111-8111-111111111111', null) is not true then
    raise exception 'approved primary usage not allowed/logged';
  end if;
  -- Globally approved websites are automatically approved for every active Business.
  if public.website_registry_record_usage('registry-test.gov.bd', 'site_discovery', 'bbbb2222-2222-4222-8222-222222222222', null) is not true then
    raise exception 'globally approved website was not auto-approved for another business';
  end if;
  if not exists (
    select 1 from public.business_website_approvals
    where organization_id = 'bbbb2222-2222-4222-8222-222222222222'
      and website_entry_id = (select id from registry_ids where name = 'entry')
      and status = 'active'
  ) then
    raise exception 'auto business approval row missing for second business';
  end if;
end
$$;

set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'd1111111-1111-4111-8111-111111111111', 'role', 'authenticated')::text,
  true
);

do $$
declare
  v_sub_hostname_id uuid;
  v_result jsonb;
begin
  select id into v_sub_hostname_id
  from public.website_registry_hostnames
  where entry_id = (select id from registry_ids where name = 'entry')
    and hostname = 'sub.registry-test.gov.bd';

  v_result := public.staff_website_registry_set_hostname_status(v_sub_hostname_id, 'approved');
  if v_result ->> 'status' <> 'approved' then
    raise exception 'subdomain hostname approval failed';
  end if;
end
$$;

reset role;

do $$
begin
  if not public.website_registry_is_host_allowed('sub.registry-test.gov.bd') then
    raise exception 'explicitly approved subdomain was not allowed';
  end if;
  if public.website_registry_record_usage('sub.registry-test.gov.bd', 'site_discovery', 'bbbb1111-1111-4111-8111-111111111111', null) is not true then
    raise exception 'approved subdomain usage was not allowed/logged';
  end if;
end
$$;

-- Business Owner (not Super Admin) cannot mutate global registry and cannot
-- approve globally ineligible websites; only their own Business approval is allowed.
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'd2222222-2222-4222-8222-222222222222', 'role', 'authenticated')::text,
  true
);

do $$
declare
  v_entry_id uuid := (select id from registry_ids where name = 'entry');
  v_result jsonb;
begin
  begin
    perform public.staff_website_registry_upsert_entry(
      null, 'hijack.example.com', 'other', 'BD', null, 'Hijack', 'https://hijack.example.com/',
      null, false, null, null, false, 'unreviewed', null, 'standard', null, null
    );
    raise exception 'business owner mutated global registry';
  exception
    when others then
      if sqlerrm not like '%website_registry_super_admin_required%' then
        raise;
      end if;
  end;

  begin
    perform public.staff_business_website_approve(
      (select id from public.website_registry_entries where canonical_domain = 'bpsc.gov.bd'),
      null, null
    );
    raise exception 'business approved globally in-review website';
  exception
    when others then
      if sqlerrm not like '%website_registry_not_globally_eligible%' then
        raise;
      end if;
  end;

  -- Business owner can approve globally-eligible website for own Business only.
  v_result := public.staff_business_website_approve(v_entry_id, 'second business approval', null);
  if v_result ->> 'organization_id' <> 'bbbb2222-2222-4222-8222-222222222222' then
    raise exception 'second business approval scope mismatch';
  end if;
end
$$;

reset role;

do $$
begin
  if public.website_registry_record_usage('registry-test.gov.bd', 'site_discovery', 'bbbb2222-2222-4222-8222-222222222222', null) is not true then
    raise exception 'second business approval did not authorize its own usage';
  end if;
end
$$;

-- Delegation permission: Owner grants, Operator can manage business approval,
-- then Owner revokes and Operator loses permission.
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'd2222222-2222-4222-8222-222222222222', 'role', 'authenticated')::text,
  true
);

do $$
declare
  v_result jsonb;
begin
  v_result := public.staff_organization_permission_grant(
    'cccc3333-3333-4333-8333-333333333333', 'website.business_approve', 'delegate in test'
  );
  if v_result ->> 'status' <> 'active' then
    raise exception 'permission grant failed';
  end if;
end
$$;

select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'd3333333-3333-4333-8333-333333333333', 'role', 'authenticated')::text,
  true
);

do $$
declare
  v_result jsonb;
begin
  v_result := public.staff_business_website_revoke(
    (select id from registry_ids where name = 'entry'), 'operator delegated revoke'
  );
  if v_result ->> 'status' <> 'revoked' then
    raise exception 'delegated operator could not revoke business approval';
  end if;
end
$$;

reset role;

do $$
begin
  if public.website_registry_record_usage('registry-test.gov.bd', 'site_discovery', 'bbbb2222-2222-4222-8222-222222222222', null) is not false then
    raise exception 'revoked business approval still allowed';
  end if;
end
$$;

set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'd2222222-2222-4222-8222-222222222222', 'role', 'authenticated')::text,
  true
);

do $$
declare
  v_result jsonb;
begin
  v_result := public.staff_organization_permission_revoke(
    'cccc3333-3333-4333-8333-333333333333', 'website.business_approve', 'revoked in test'
  );
  if v_result ->> 'status' <> 'revoked' then
    raise exception 'permission revoke failed';
  end if;
end
$$;

reset role;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'd3333333-3333-4333-8333-333333333333', 'role', 'authenticated')::text,
  true
);

do $$
begin
  begin
    perform public.staff_business_website_approve(
      (select id from registry_ids where name = 'entry'), 'should fail', null
    );
    raise exception 'revoked permission still allowed approval';
  exception
    when others then
      if sqlerrm not like '%website_business_permission_required%' then
        raise;
      end if;
  end;
end
$$;

reset role;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'd1111111-1111-4111-8111-111111111111', 'role', 'authenticated')::text,
  true
);

-- Customer can submit a website support request; owner can review it.
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'a1111111-1111-4111-8111-111111111111', 'role', 'authenticated')::text,
  true
);

do $$
declare
  v_result jsonb;
begin
  v_result := public.customer_website_registry_request(
    'requested.example.edu', 'https://requested.example.edu/apply', 'universities', 'BD',
    'Please support this application portal.'
  );
  if not coalesce((v_result ->> 'ok')::boolean, false) then
    raise exception 'customer registry request failed: %', v_result;
  end if;
  insert into registry_ids values ('request', (v_result ->> 'request_id')::uuid);
end
$$;

reset role;
set local role authenticated;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', 'd1111111-1111-4111-8111-111111111111', 'role', 'authenticated')::text,
  true
);

do $$
declare
  v_result jsonb;
  v_entry_id uuid := (select id from registry_ids where name = 'entry');
  v_request_id uuid := (select id from registry_ids where name = 'request');
  v_audit_count integer;
begin
  v_result := public.staff_website_registry_review_request(v_request_id, 'approved', 'Reviewed in test');
  if v_result ->> 'status' <> 'approved' then
    raise exception 'request review failed';
  end if;

  select count(*) into v_audit_count
  from public.website_registry_audit_events
  where action = 'request_reviewed'
     or (entry_id = v_entry_id and action in ('entry_created','entry_tos_changed','hostname_status_changed','entry_status_changed'))
     or action in ('usage_allowed','usage_denied');

  if v_audit_count < 8 then
    raise exception 'expected website registry audit events, found %', v_audit_count;
  end if;

  begin
    insert into public.website_registry_entries (canonical_domain, category_key, country_code, display_name, official_url)
    values ('direct.example.com', 'other', 'BD', 'Direct', 'https://direct.example.com/');
    raise exception 'direct entry insert was allowed';
  exception
    when insufficient_privilege then
      null;
  end;
end
$$;

rollback;
