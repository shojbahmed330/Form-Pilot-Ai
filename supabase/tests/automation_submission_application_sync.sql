-- Local rollback-only test for automation submission syncing application status.

begin;

insert into public.customer_identities (id, status)
values ('93011111-1111-4111-8111-111111111111', 'active');

insert into public.organizations (id, name, slug)
values ('93012222-2222-4222-8222-222222222222', 'Submit Agency', 'submit-agency');

insert into public.applications (
  id, customer_id, tenant_id, title, destination_name, status
)
values (
  '93013333-3333-4333-8333-333333333333',
  '93011111-1111-4111-8111-111111111111',
  '93012222-2222-4222-8222-222222222222',
  'Submitted App',
  'Example University',
  'approved'
);

insert into public.automation_jobs (
  id,
  tenant_id,
  customer_id,
  application_id,
  status,
  instruction_text,
  instruction_hash,
  idempotency_key
)
values (
  '93014444-4444-4444-8444-444444444444',
  '93012222-2222-4222-8222-222222222222',
  '93011111-1111-4111-8111-111111111111',
  '93013333-3333-4333-8333-333333333333',
  'submitting',
  'Apply for test customer',
  repeat('a', 64),
  'submit-sync-test-0001'
);

update public.automation_jobs
set status = 'submitted'
where id = '93014444-4444-4444-8444-444444444444';

do $$
begin
  if (
    select status from public.applications
    where id = '93013333-3333-4333-8333-333333333333'
  ) <> 'submitted'
  or (
    select submitted_at from public.applications
    where id = '93013333-3333-4333-8333-333333333333'
  ) is null then
    raise exception 'submitted automation job did not mark application submitted';
  end if;

  if not exists (
    select 1 from public.application_status_history
    where application_id = '93013333-3333-4333-8333-333333333333'
      and from_status = 'approved'
      and to_status = 'submitted'
      and actor_type = 'worker'
  ) then
    raise exception 'submitted application status history missing';
  end if;

  -- Terminal automation jobs are immutable; only one history row is written.
  if (
    select count(*) from public.application_status_history
    where application_id = '93013333-3333-4333-8333-333333333333'
      and to_status = 'submitted'
  ) <> 1 then
    raise exception 'unexpected submitted status history rows';
  end if;

  begin
    update public.automation_jobs
    set status = 'submitted'
    where id = '93014444-4444-4444-8444-444444444444';
    raise exception 'terminal automation job update should be rejected';
  exception
    when raise_exception then
      if sqlerrm <> 'automation_job_terminal_immutable' then
        raise;
      end if;
  end;
end
$$;

rollback;
