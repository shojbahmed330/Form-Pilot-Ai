-- Step 2 (local-safe): Requirement sets, gap reports, document requests, and
-- hashed QR upload tokens. AI-discovered requirements are drafts with
-- provenance and cannot become validated while any item is inferred.
-- Hosted apply requires separate owner approval.

create table public.requirement_sets (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null,
  customer_id uuid not null,
  tenant_id uuid references public.organizations (id) on delete restrict,
  shop_id uuid,
  version integer not null check (version > 0),
  status text not null default 'draft'
    check (status in ('draft', 'validated', 'needs_review', 'superseded', 'rejected')),
  integration_revision text,
  created_by text not null check (length(btrim(created_by)) between 1 and 120),
  created_at timestamptz not null default now(),
  supersedes_requirement_set_id uuid references public.requirement_sets (id)
    on delete set null,
  constraint requirement_sets_application_fk
    foreign key (customer_id, application_id)
    references public.applications (customer_id, id)
    on delete cascade,
  constraint requirement_sets_application_version_key
    unique (application_id, version),
  constraint requirement_sets_id_application_key
    unique (id, application_id, customer_id)
);

comment on table public.requirement_sets is
  'Versioned requirement sets discovered by the AI/operator. Items carry provenance; inferred items cannot be validated without review.';
comment on column public.requirement_sets.status is
  'draft/needs_review are untrusted; validated requires all items explicit.';

create index requirement_sets_application_idx
  on public.requirement_sets (application_id, version desc);
create index requirement_sets_customer_idx
  on public.requirement_sets (customer_id, created_at desc);

create table public.requirement_items (
  id uuid primary key default gen_random_uuid(),
  requirement_set_id uuid not null
    references public.requirement_sets (id) on delete cascade,
  kind text not null check (kind in ('field', 'document', 'constraint', 'blocker')),
  key text not null check (key ~ '^[a-z][a-z0-9_.-]{0,63}$'),
  label text not null check (length(btrim(label)) between 1 and 300),
  mandatory boolean not null default true,
  source_url text not null check (source_url ~ '^https?://'),
  source_locator text not null check (length(btrim(source_locator)) between 1 and 500),
  source_hash text not null check (source_hash ~ '^[0-9a-f]{64}$'),
  confidence numeric(4, 3) not null check (confidence >= 0 and confidence <= 1),
  origin text not null check (origin in ('explicit', 'inferred')),
  discovered_at timestamptz not null,
  document_category text
    check (document_category in ('passport', 'id_card', 'proof_of_address', 'other')),
  accepted_mime_types text[]
    check (
      accepted_mime_types is null
      or (
        array_length(accepted_mime_types, 1) between 1 and 10
        and array_to_string(accepted_mime_types, ',') ~ '^[A-Za-z0-9.+,/ -]+$'
      )
    ),
  max_size_bytes bigint
    check (max_size_bytes is null or (max_size_bytes > 0 and max_size_bytes <= 52428800)),
  format_hint text check (format_hint is null or length(format_hint) <= 500),
  allow_expired boolean not null default false,
  condition text check (condition is null or length(condition) <= 1000),
  metadata jsonb not null default '{}'::jsonb
    check (jsonb_typeof(metadata) = 'object' and pg_column_size(metadata) <= 8192),
  created_at timestamptz not null default now(),
  constraint requirement_items_set_key_key unique (requirement_set_id, key),
  constraint requirement_items_set_id_key unique (requirement_set_id, id),
  constraint requirement_items_document_category
    check (
      (kind = 'document' and document_category is not null)
      or (kind <> 'document' and document_category is null)
    )
);

comment on table public.requirement_items is
  'Individual requirement items with source URL, locator, hash, confidence, and explicit/inferred origin.';

create index requirement_items_set_idx
  on public.requirement_items (requirement_set_id);

create table public.gap_reports (
  id uuid primary key default gen_random_uuid(),
  requirement_set_id uuid not null,
  application_id uuid not null,
  customer_id uuid not null,
  status text not null
    check (status in ('complete', 'requires_customer_action', 'requires_review')),
  summary jsonb not null default '{}'::jsonb
    check (jsonb_typeof(summary) = 'object' and pg_column_size(summary) <= 4096),
  created_at timestamptz not null default now(),
  constraint gap_reports_requirement_set_fk
    foreign key (requirement_set_id, application_id, customer_id)
    references public.requirement_sets (id, application_id, customer_id)
    on delete cascade
);

comment on table public.gap_reports is
  'Immutable snapshot of requirement-to-vault matching; one report per analysis run.';

create index gap_reports_application_idx
  on public.gap_reports (application_id, created_at desc);
create index gap_reports_customer_idx
  on public.gap_reports (customer_id, created_at desc);

create table public.gap_report_items (
  gap_report_id uuid not null references public.gap_reports (id) on delete cascade,
  requirement_item_id uuid not null,
  status text not null
    check (
      status in (
        'ready',
        'missing_information',
        'missing_document',
        'expired',
        'scan_pending',
        'unavailable',
        'needs_replacement',
        'needs_confirmation',
        'needs_review'
      )
    ),
  reason text check (reason is null or length(reason) <= 200),
  resolved_document_id uuid,
  resolved_document_version_id uuid,
  resolved_profile_field text,
  created_at timestamptz not null default now(),
  primary key (gap_report_id, requirement_item_id),
  constraint gap_report_items_requirement_fk
    foreign key (requirement_item_id)
    references public.requirement_items (id) on delete restrict
);

comment on table public.gap_report_items is
  'Per-requirement gap result. Ready items may reference the resolved vault version.';

create table public.document_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.organizations (id) on delete restrict,
  shop_id uuid,
  customer_id uuid not null
    references public.customer_identities (id) on delete cascade,
  application_id uuid not null,
  requirement_set_id uuid not null,
  gap_report_id uuid not null,
  job_id uuid,
  status text not null default 'open'
    check (
      status in (
        'open',
        'notified',
        'uploading',
        'validating',
        'scan_pending',
        'ready',
        'partially_ready',
        'expired',
        'cancelled'
      )
    ),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint document_requests_application_fk
    foreign key (customer_id, application_id)
    references public.applications (customer_id, id)
    on delete cascade,
  constraint document_requests_requirement_set_fk
    foreign key (requirement_set_id, application_id, customer_id)
    references public.requirement_sets (id, application_id, customer_id)
    on delete restrict,
  constraint document_requests_gap_report_fk
    foreign key (gap_report_id)
    references public.gap_reports (id) on delete restrict,
  constraint document_requests_expiry
    check (expires_at > created_at and expires_at <= created_at + interval '30 days')
);

comment on table public.document_requests is
  'Customer-actionable missing document/information request bound to an application, requirement set, and gap report.';

create index document_requests_customer_idx
  on public.document_requests (customer_id, created_at desc);
create index document_requests_application_idx
  on public.document_requests (application_id, created_at desc);
create index document_requests_status_idx
  on public.document_requests (status, expires_at);

create trigger document_requests_set_updated_at
before update on public.document_requests
for each row execute function public.set_updated_at();

create table public.document_request_items (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.document_requests (id) on delete cascade,
  requirement_item_id uuid not null,
  status text not null default 'pending'
    check (
      status in (
        'pending',
        'uploaded',
        'validating',
        'scan_pending',
        'ready',
        'rejected',
        'cancelled'
      )
    ),
  document_category text
    check (document_category in ('passport', 'id_card', 'proof_of_address', 'other')),
  accepted_mime_types text[],
  max_size_bytes bigint check (max_size_bytes is null or max_size_bytes > 0),
  format_hint text,
  resolved_document_version_id uuid,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint document_request_items_request_requirement_key
    unique (request_id, requirement_item_id),
  constraint document_request_items_requirement_fk
    foreign key (requirement_item_id)
    references public.requirement_items (id) on delete restrict
);

comment on table public.document_request_items is
  'Exactly which requirement items a customer must satisfy. Upload completion is not approval; scan/refresh controls ready.';

create index document_request_items_request_idx
  on public.document_request_items (request_id);
create index document_request_items_version_idx
  on public.document_request_items (resolved_document_version_id)
  where resolved_document_version_id is not null;

create trigger document_request_items_set_updated_at
before update on public.document_request_items
for each row execute function public.set_updated_at();

create table public.document_upload_tokens (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  request_id uuid not null references public.document_requests (id) on delete cascade,
  customer_id uuid not null
    references public.customer_identities (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  max_uses integer not null default 1 check (max_uses between 1 and 5),
  used_count integer not null default 0 check (used_count >= 0),
  last_used_at timestamptz,
  revoked_at timestamptz,
  constraint document_upload_tokens_ttl
    check (expires_at > created_at and expires_at <= created_at + interval '900 seconds'),
  constraint document_upload_tokens_used_count
    check (used_count <= max_uses)
);

comment on table public.document_upload_tokens is
  'Opaque QR upload tokens stored only as SHA-256 hashes. Bound to one request/customer, short TTL, bounded uses.';

create index document_upload_tokens_request_idx
  on public.document_upload_tokens (request_id);

create table public.document_request_events (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.document_requests (id) on delete cascade,
  customer_id uuid not null,
  event text not null
    check (
      event in (
        'created',
        'token_issued',
        'token_redeemed',
        'token_rejected',
        'upload_registered',
        'refresh',
        'request_ready',
        'request_expired',
        'request_cancelled',
        'resumed'
      )
    ),
  actor_type text not null
    check (actor_type in ('customer', 'staff', 'system', 'worker')),
  detail jsonb not null default '{}'::jsonb
    check (jsonb_typeof(detail) = 'object' and pg_column_size(detail) <= 4096),
  created_at timestamptz not null default now(),
  constraint document_request_events_request_customer_fk
    foreign key (request_id)
    references public.document_requests (id) on delete cascade
);

comment on table public.document_request_events is
  'Append-only audit trail for token issue/use, uploads, refresh, and request completion. Service-role only.';

create index document_request_events_request_idx
  on public.document_request_events (request_id, created_at asc);

-- Allow document-request notifications without changing existing kinds.
alter table public.customer_notifications
  drop constraint if exists customer_notifications_kind_check;
alter table public.customer_notifications
  add constraint customer_notifications_kind_check
  check (kind in ('application_status', 'access', 'profile', 'account', 'document_request'));

create or replace function public.document_request_notify_created()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  insert into public.customer_notifications (
    customer_id, kind, title, body, source_type, source_id
  )
  values (
    new.customer_id,
    'document_request',
    'Documents or information needed',
    'Your service provider requested missing items for an application. Open FormPilot to review the secure checklist.',
    'document_request',
    new.id
  );

  insert into public.document_request_events (request_id, customer_id, event, actor_type)
  values (new.id, new.customer_id, 'created', 'staff');

  return new;
end;
$$;

create trigger document_requests_notify_created
after insert on public.document_requests
for each row execute function public.document_request_notify_created();

-- Atomically redeem a hashed token for an authenticated customer. The token
-- alone never grants access: the auth user must own the bound customer.
create or replace function public.document_upload_token_redeem(
  p_token_hash text,
  p_auth_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_token public.document_upload_tokens;
  v_request public.document_requests;
  v_application public.applications;
  v_items jsonb;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'document_upload_token_invalid';
  end if;

  if p_auth_user_id is null then
    return jsonb_build_object('ok', false, 'reason', 'unauthenticated');
  end if;

  select * into v_token
  from public.document_upload_tokens
  where token_hash = p_token_hash
  for update;

  if v_token.id is null then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;

  if not exists (
    select 1
    from public.customer_auth_identities cai
    where cai.customer_id = v_token.customer_id
      and cai.auth_user_id = p_auth_user_id
  ) then
    insert into public.document_request_events (request_id, customer_id, event, actor_type)
    values (v_token.request_id, v_token.customer_id, 'token_rejected', 'customer');

    return jsonb_build_object('ok', false, 'reason', 'not_authorized');
  end if;

  if public.customer_deletion_is_pending(v_token.customer_id) then
    return jsonb_build_object('ok', false, 'reason', 'deletion_pending');
  end if;

  if v_token.revoked_at is not null then
    return jsonb_build_object('ok', false, 'reason', 'revoked');
  end if;

  if v_token.expires_at <= now() then
    return jsonb_build_object('ok', false, 'reason', 'expired');
  end if;

  if v_token.used_count >= v_token.max_uses then
    return jsonb_build_object('ok', false, 'reason', 'exhausted');
  end if;

  select * into v_request
  from public.document_requests
  where id = v_token.request_id
  for update;

  if v_request.id is null then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;

  if v_request.status = 'cancelled' then
    return jsonb_build_object('ok', false, 'reason', 'cancelled');
  end if;

  if v_request.status = 'expired' or v_request.expires_at <= now() then
    return jsonb_build_object('ok', false, 'reason', 'request_expired');
  end if;

  update public.document_upload_tokens
  set used_count = used_count + 1,
      last_used_at = now()
  where id = v_token.id;

  select * into v_application
  from public.applications
  where id = v_request.application_id
    and customer_id = v_request.customer_id;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', dri.id,
        'requirement_item_id', dri.requirement_item_id,
        'kind', ri.kind,
        'key', ri.key,
        'label', ri.label,
        'status', dri.status,
        'document_category', ri.document_category,
        'accepted_mime_types', ri.accepted_mime_types,
        'max_size_bytes', ri.max_size_bytes,
        'format_hint', ri.format_hint
      )
      order by ri.created_at, ri.key
    ),
    '[]'::jsonb
  )
  into v_items
  from public.document_request_items dri
  join public.requirement_items ri on ri.id = dri.requirement_item_id
  where dri.request_id = v_request.id;

  insert into public.document_request_events (request_id, customer_id, event, actor_type)
  values (v_request.id, v_request.customer_id, 'token_redeemed', 'customer');

  return jsonb_build_object(
    'ok', true,
    'request_id', v_request.id,
    'customer_id', v_request.customer_id,
    'status', v_request.status,
    'expires_at', v_request.expires_at,
    'application_title', v_application.title,
    'application_destination', v_application.destination_name,
    'items', v_items
  );
end;
$$;

-- Recompute request item/request state from the actual vault rows. Only a
-- clean, active, unexpired document version can become ready.
create or replace function public.document_request_refresh(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_request public.document_requests;
  v_previous_status text;
  v_new_status text;
  v_total integer;
  v_ready integer;
begin
  select * into v_request
  from public.document_requests
  where id = p_request_id
  for update;

  if v_request.id is null then
    raise exception 'document_request_not_found';
  end if;

  if v_request.status in ('cancelled', 'expired') then
    return jsonb_build_object(
      'request_id', v_request.id,
      'status', v_request.status,
      'resume', false
    );
  end if;

  v_previous_status := v_request.status;

  update public.document_request_items dri
  set status = case
        when v.id is null then 'pending'
        when d.status = 'active'
          and v.scan_status = 'clean'
          and (d.expires_at is null or d.expires_at > now()) then 'ready'
        when v.scan_status = 'pending' then 'scan_pending'
        when v.scan_status = 'clean' then 'rejected'
        else 'rejected'
      end,
      updated_at = now()
  from (
    select
      item.id as item_id,
      version.id as version_id
    from public.document_request_items item
    left join public.customer_document_versions version
      on version.id = item.resolved_document_version_id
     and version.customer_id = v_request.customer_id
    left join public.customer_documents document
      on document.id = version.document_id
     and document.customer_id = version.customer_id
    where item.request_id = v_request.id
  ) resolved
  left join public.customer_document_versions v on v.id = resolved.version_id
  left join public.customer_documents d on d.id = v.document_id
  where dri.id = resolved.item_id
    and dri.status <> 'cancelled';

  select
    count(*),
    count(*) filter (where status = 'ready')
  into v_total, v_ready
  from public.document_request_items
  where request_id = v_request.id
    and status <> 'cancelled';

  if v_total = 0 then
    v_new_status := 'cancelled';
  elsif v_ready = v_total then
    v_new_status := 'ready';
  elsif exists (
    select 1 from public.document_request_items
    where request_id = v_request.id and status = 'scan_pending'
  ) then
    v_new_status := 'scan_pending';
  elsif v_ready > 0 then
    v_new_status := 'partially_ready';
  elsif exists (
    select 1 from public.document_request_items
    where request_id = v_request.id and status in ('uploaded', 'validating')
  ) then
    v_new_status := 'validating';
  else
    v_new_status := 'open';
  end if;

  update public.document_requests
  set status = v_new_status
  where id = v_request.id;

  insert into public.document_request_events (request_id, customer_id, event, actor_type, detail)
  values (
    v_request.id,
    v_request.customer_id,
    'refresh',
    'system',
    jsonb_build_object(
      'previous_status', v_previous_status,
      'status', v_new_status,
      'ready_items', v_ready,
      'total_items', v_total
    )
  );

  if v_new_status = 'ready' and v_previous_status <> 'ready' then
    insert into public.customer_notifications (
      customer_id, kind, title, body, source_type, source_id
    )
    values (
      v_request.customer_id,
      'document_request',
      'Your requested documents are ready',
      'All requested items passed validation and security scanning. Your application can continue.',
      'document_request',
      v_request.id
    );

    insert into public.document_request_events (request_id, customer_id, event, actor_type)
    values (v_request.id, v_request.customer_id, 'request_ready', 'system');
  end if;

  return jsonb_build_object(
    'request_id', v_request.id,
    'status', v_new_status,
    'ready_items', v_ready,
    'total_items', v_total,
    'resume', v_new_status = 'ready'
  );
end;
$$;

create or replace function public.document_request_register_upload(
  p_request_id uuid,
  p_requirement_item_id uuid,
  p_document_version_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_request public.document_requests;
  v_item public.document_request_items;
begin
  select * into v_request
  from public.document_requests
  where id = p_request_id
  for update;

  if v_request.id is null then
    raise exception 'document_request_not_found';
  end if;

  if v_request.status in ('cancelled', 'expired') or v_request.expires_at <= now() then
    raise exception 'document_request_closed';
  end if;

  select * into v_item
  from public.document_request_items
  where request_id = p_request_id
    and requirement_item_id = p_requirement_item_id
  for update;

  if v_item.id is null then
    raise exception 'document_request_item_not_found';
  end if;

  if not exists (
    select 1
    from public.customer_document_versions version
    join public.customer_documents document
      on document.id = version.document_id
     and document.customer_id = version.customer_id
    where version.id = p_document_version_id
      and version.customer_id = v_request.customer_id
      and (
        v_item.document_category is null
        or document.category = v_item.document_category
      )
  ) then
    raise exception 'document_request_upload_mismatch';
  end if;

  update public.document_request_items
  set status = 'scan_pending',
      resolved_document_version_id = p_document_version_id,
      resolved_at = now(),
      updated_at = now()
  where id = v_item.id;

  update public.document_requests
  set status = 'scan_pending'
  where id = v_request.id;

  insert into public.document_request_events (request_id, customer_id, event, actor_type, detail)
  values (
    v_request.id,
    v_request.customer_id,
    'upload_registered',
    'customer',
    jsonb_build_object(
      'requirement_item_id', p_requirement_item_id,
      'document_version_id', p_document_version_id
    )
  );

  return jsonb_build_object(
    'request_id', v_request.id,
    'request_item_id', v_item.id,
    'status', 'scan_pending'
  );
end;
$$;

alter table public.requirement_sets enable row level security;
alter table public.requirement_items enable row level security;
alter table public.gap_reports enable row level security;
alter table public.gap_report_items enable row level security;
alter table public.document_requests enable row level security;
alter table public.document_request_items enable row level security;
alter table public.document_upload_tokens enable row level security;
alter table public.document_request_events enable row level security;

create policy requirement_sets_customer_select
on public.requirement_sets
for select
to authenticated
using (
  app.current_role() = 'customer'
  and customer_id = app.current_customer_id()
  and not public.customer_deletion_is_pending(customer_id)
);

create policy requirement_sets_staff_select
on public.requirement_sets
for select
to authenticated
using (
  app.current_staff_member_id() is not null
  and tenant_id = app.current_staff_organization_id()
  and not public.customer_deletion_is_pending(customer_id)
  and (
    app.current_staff_role() in ('owner', 'admin')
    or exists (
      select 1 from public.customer_assignments ca
      where ca.organization_id = app.current_staff_organization_id()
        and ca.customer_id = requirement_sets.customer_id
        and ca.member_id = app.current_staff_member_id()
    )
  )
  and public.staff_has_customer_grant(requirement_sets.customer_id, 'documents.read')
);

create policy requirement_items_customer_select
on public.requirement_items
for select
to authenticated
using (
  exists (
    select 1 from public.requirement_sets rs
    where rs.id = requirement_items.requirement_set_id
  )
);

create policy requirement_items_staff_select
on public.requirement_items
for select
to authenticated
using (
  exists (
    select 1 from public.requirement_sets rs
    where rs.id = requirement_items.requirement_set_id
  )
);

create policy gap_reports_customer_select
on public.gap_reports
for select
to authenticated
using (
  app.current_role() = 'customer'
  and customer_id = app.current_customer_id()
  and not public.customer_deletion_is_pending(customer_id)
);

create policy gap_reports_staff_select
on public.gap_reports
for select
to authenticated
using (
  exists (
    select 1 from public.requirement_sets rs
    where rs.id = gap_reports.requirement_set_id
  )
);

create policy gap_report_items_customer_select
on public.gap_report_items
for select
to authenticated
using (
  exists (
    select 1 from public.gap_reports gr
    where gr.id = gap_report_items.gap_report_id
  )
);

create policy gap_report_items_staff_select
on public.gap_report_items
for select
to authenticated
using (
  exists (
    select 1 from public.gap_reports gr
    where gr.id = gap_report_items.gap_report_id
  )
);

create policy document_requests_customer_select
on public.document_requests
for select
to authenticated
using (
  app.current_role() = 'customer'
  and customer_id = app.current_customer_id()
  and not public.customer_deletion_is_pending(customer_id)
);

create policy document_requests_staff_select
on public.document_requests
for select
to authenticated
using (
  app.current_staff_member_id() is not null
  and tenant_id = app.current_staff_organization_id()
  and not public.customer_deletion_is_pending(customer_id)
  and (
    app.current_staff_role() in ('owner', 'admin')
    or exists (
      select 1 from public.customer_assignments ca
      where ca.organization_id = app.current_staff_organization_id()
        and ca.customer_id = document_requests.customer_id
        and ca.member_id = app.current_staff_member_id()
    )
  )
  and public.staff_has_customer_grant(document_requests.customer_id, 'documents.read')
);

create policy document_request_items_customer_select
on public.document_request_items
for select
to authenticated
using (
  exists (
    select 1 from public.document_requests dr
    where dr.id = document_request_items.request_id
  )
);

create policy document_request_items_staff_select
on public.document_request_items
for select
to authenticated
using (
  exists (
    select 1 from public.document_requests dr
    where dr.id = document_request_items.request_id
  )
);

-- Tokens, hashes, and event details are never exposed to authenticated users.
revoke all on public.requirement_sets from public, anon, authenticated;
revoke all on public.requirement_items from public, anon, authenticated;
revoke all on public.gap_reports from public, anon, authenticated;
revoke all on public.gap_report_items from public, anon, authenticated;
revoke all on public.document_requests from public, anon, authenticated;
revoke all on public.document_request_items from public, anon, authenticated;
revoke all on public.document_upload_tokens from public, anon, authenticated;
revoke all on public.document_request_events from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant select on public.requirement_sets to authenticated;
    grant select on public.requirement_items to authenticated;
    grant select on public.gap_reports to authenticated;
    grant select on public.gap_report_items to authenticated;
    grant select on public.document_requests to authenticated;
    grant select on public.document_request_items to authenticated;
  end if;

  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.document_upload_token_redeem(text, uuid) to service_role;
    grant execute on function public.document_request_refresh(uuid) to service_role;
    grant execute on function public.document_request_register_upload(uuid, uuid, uuid)
      to service_role;
  end if;
end
$$;

revoke all on function public.document_upload_token_redeem(text, uuid) from public, anon, authenticated;
revoke all on function public.document_request_refresh(uuid) from public, anon, authenticated;
revoke all on function public.document_request_register_upload(uuid, uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.document_request_notify_created() from public;
