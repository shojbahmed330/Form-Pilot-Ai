-- Chat conversation history for the staff chat workspace.
-- Conversations and messages are server-managed (service role); browser roles
-- have no direct table access and read them only through the authenticated API.

create table public.chat_conversations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations (id) on delete cascade,
  member_id uuid not null
    references public.organization_members (id) on delete cascade,
  title text not null default 'New chat'
    check (length(btrim(title)) between 1 and 200),
  context jsonb not null default '{}'::jsonb
    check (jsonb_typeof(context) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index chat_conversations_owner_idx
  on public.chat_conversations (organization_id, member_id, updated_at desc);

create trigger chat_conversations_set_updated_at
before update on public.chat_conversations
for each row execute function public.set_updated_at();

create table public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null
    references public.chat_conversations (id) on delete cascade,
  organization_id uuid not null
    references public.organizations (id) on delete cascade,
  member_id uuid not null
    references public.organization_members (id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null check (length(content) between 1 and 8000),
  kind text check (kind is null or length(kind) between 1 and 40),
  metadata jsonb not null default '{}'::jsonb
    check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now()
);

create index chat_messages_conversation_idx
  on public.chat_messages (conversation_id, created_at asc);
create index chat_messages_owner_idx
  on public.chat_messages (organization_id, member_id, created_at desc);

alter table public.chat_conversations enable row level security;
alter table public.chat_messages enable row level security;

revoke all on table public.chat_conversations from public;
revoke all on table public.chat_messages from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on table public.chat_conversations from anon;
    revoke all on table public.chat_messages from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on table public.chat_conversations from authenticated;
    revoke all on table public.chat_messages from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all privileges on table public.chat_conversations to service_role;
    grant all privileges on table public.chat_messages to service_role;
  end if;
end
$$;
