-- Forward fix for customer_deletion_claim_job.
--
-- The original 20261213130000 migration updated an aliased table but used the
-- unaliased table name in RETURNING, which PostgreSQL rejects. This forward
-- migration replaces only the function and preserves applied history.

create or replace function public.customer_deletion_claim_job(
  p_worker_id text,
  p_lease_ms integer default 60000
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_job jsonb;
begin
  update public.customer_deletion_jobs j
  set lease_owner = p_worker_id,
      lease_expires_at = now() + make_interval(secs => p_lease_ms::double precision / 1000.0),
      updated_at = now()
  where j.id = (
    select candidate.id
    from public.customer_deletion_jobs candidate
    join public.customer_deletion_requests r on r.id = candidate.request_id
    where candidate.next_attempt_at <= now()
      and (candidate.lease_expires_at is null or candidate.lease_expires_at <= now())
      and candidate.state not in ('completed', 'failed', 'requires_attention')
      and r.state not in ('completed', 'failed', 'requires_attention')
    order by candidate.next_attempt_at, candidate.created_at
    for update skip locked
    limit 1
  )
  returning to_jsonb(j) into v_job;

  return v_job;
end;
$$;

revoke all on function public.customer_deletion_claim_job(text, integer) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.customer_deletion_claim_job(text, integer) to service_role;
  end if;
end
$$;
