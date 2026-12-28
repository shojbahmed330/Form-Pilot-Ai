-- Operator Submit end-to-end: when an automation job completes external
-- submission, mark the linked application as submitted and record status
-- history. The automation job transition RPC updates automation_jobs; this
-- trigger keeps the application record in sync.

create or replace function public.automation_jobs_sync_submitted_application()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_app public.applications;
begin
  if new.status = 'submitted' and old.status is distinct from 'submitted' then
    select * into v_app
    from public.applications
    where id = new.application_id
      and customer_id = new.customer_id
    for update;

    if v_app.id is not null and v_app.status <> 'submitted' then
      update public.applications
      set status = 'submitted',
          submitted_at = coalesce(submitted_at, now())
      where id = v_app.id;

      insert into public.application_status_history (
        application_id,
        customer_id,
        from_status,
        to_status,
        note,
        actor_type
      )
      values (
        v_app.id,
        v_app.customer_id,
        v_app.status,
        'submitted',
        'Application submitted via automation job',
        'worker'
      );
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists automation_jobs_sync_submitted_application
  on public.automation_jobs;
create trigger automation_jobs_sync_submitted_application
after update of status on public.automation_jobs
for each row execute function public.automation_jobs_sync_submitted_application();

revoke all on function public.automation_jobs_sync_submitted_application()
  from public, anon, authenticated;
