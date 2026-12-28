-- Owner decisions 2026-12-27: the same document-request QR/link/code stays
-- active for 30 minutes and supports unlimited uploads during that window.
-- Existing tokens keep their stored max_uses; new tokens default to the
-- practical unlimited cap (PostgreSQL integer maximum).

alter table public.document_upload_tokens
  drop constraint if exists document_upload_tokens_ttl;
alter table public.document_upload_tokens
  add constraint document_upload_tokens_ttl
  check (expires_at > created_at and expires_at <= created_at + interval '1800 seconds');

alter table public.document_upload_tokens
  drop constraint if exists document_upload_tokens_max_uses_check;
alter table public.document_upload_tokens
  drop constraint if exists document_upload_tokens_used_count;

alter table public.document_upload_tokens
  alter column max_uses set default 2147483647;

alter table public.document_upload_tokens
  add constraint document_upload_tokens_max_uses_check
  check (max_uses >= 1 and max_uses <= 2147483647);
alter table public.document_upload_tokens
  add constraint document_upload_tokens_used_count
  check (used_count >= 0 and used_count <= max_uses);

comment on table public.document_upload_tokens is
  'Opaque QR upload tokens stored only as SHA-256 hashes. Bound to one request/customer; 30-minute TTL; unlimited reuse while active (owner decision 2026-12-27).';
comment on column public.document_upload_tokens.max_uses is
  'Optional explicit use cap; default 2147483647 means unlimited within the 30-minute TTL.';
