-- Local rollback-only test for chat conversation history tables/privileges.

begin;

do $$
begin
  if has_table_privilege('anon', 'public.chat_conversations', 'SELECT')
     or has_table_privilege('authenticated', 'public.chat_conversations', 'SELECT')
     or has_table_privilege('anon', 'public.chat_messages', 'SELECT')
     or has_table_privilege('authenticated', 'public.chat_messages', 'SELECT') then
    raise exception 'browser roles must not read chat history tables directly';
  end if;
  if not has_table_privilege('service_role', 'public.chat_conversations', 'SELECT')
     or not has_table_privilege('service_role', 'public.chat_messages', 'SELECT') then
    raise exception 'service_role must access chat history tables';
  end if;
end
$$;

insert into public.organizations (id, name, slug)
values ('c2000000-0000-4000-8000-000000000001', 'History Org', 'history-org');

insert into public.organization_members (id, organization_id, auth_user_id, display_name, role, status)
values (
  'd2000000-0000-4000-8000-000000000001',
  'c2000000-0000-4000-8000-000000000001',
  'a2000000-0000-4000-8000-000000000001',
  'History Operator',
  'operator',
  'active'
);

insert into public.chat_conversations (id, organization_id, member_id, title, context)
values (
  'e2000000-0000-4000-8000-000000000001',
  'c2000000-0000-4000-8000-000000000001',
  'd2000000-0000-4000-8000-000000000001',
  'Apply for computer operator',
  '{"sessionId":"s1","jobId":"j1"}'::jsonb
);

insert into public.chat_messages (conversation_id, organization_id, member_id, role, content, kind, metadata)
values
  (
    'e2000000-0000-4000-8000-000000000001',
    'c2000000-0000-4000-8000-000000000001',
    'd2000000-0000-4000-8000-000000000001',
    'user',
    'apply for computer operator at https://example.com/apply',
    null,
    '{}'::jsonb
  ),
  (
    'e2000000-0000-4000-8000-000000000001',
    'c2000000-0000-4000-8000-000000000001',
    'd2000000-0000-4000-8000-000000000001',
    'assistant',
    'Started application',
    'job_created',
    '{"job":{"id":"j1","status":"ai_processing"}}'::jsonb
  );

do $$
begin
  if (select count(*) from public.chat_messages
      where conversation_id = 'e2000000-0000-4000-8000-000000000001') <> 2 then
    raise exception 'expected two chat messages';
  end if;

  delete from public.chat_conversations
  where id = 'e2000000-0000-4000-8000-000000000001';

  if exists (
    select 1 from public.chat_messages
    where conversation_id = 'e2000000-0000-4000-8000-000000000001'
  ) then
    raise exception 'conversation delete should cascade to messages';
  end if;
end
$$;

rollback;
