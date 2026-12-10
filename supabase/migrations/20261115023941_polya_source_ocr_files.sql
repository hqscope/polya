-- ============================================================================
-- Large-PDF OCR: one upload per file, shared by all of its parse batches.
--
-- A PDF over 6 MB is transcribed whole (ocr.ts): each 10-page batch sends the
-- entire file to Claude by Files API id. Until now every batch uploaded the
-- file again and deleted it after, so no batch could read the one before it
-- from the prompt cache. This table keeps the upload's id between batches
-- (each batch runs in its own pump invocation), keyed by source, so later
-- batches reuse it and hit the cache.
--
-- At most one row per source (the primary key is the lock: when two workers
-- race, the second insert is ignored and that worker deletes its own upload
-- after its batch). content_sha256 is the hash of the uploaded bytes, so a
-- refreshed file never reuses an upload of its old bytes. The row is deleted,
-- and the upload with it, when the source finishes, fails, or its course is
-- removed; uploads also expire on their own an hour after uploaded_at.
--
-- A separate table rather than columns on polya_sources: students can select
-- their own polya_sources rows (table-level grant), and the file id is server
-- state only. Service role only: RLS on, no policies, nothing granted to anon
-- or authenticated.
--
-- polya_ objects only; additive. To reverse: drop table public.polya_source_ocr_files.
-- ============================================================================

create table if not exists public.polya_source_ocr_files (
  source_id uuid primary key references public.polya_sources(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  file_id text not null,
  content_sha256 text not null,
  uploaded_at timestamptz not null default timezone('utc', now())
);

comment on table public.polya_source_ocr_files is
  'Files API upload of a large PDF kept between its OCR parse batches, so later batches read it from the prompt cache. One per source; deleted when the source finishes or fails. Service role only.';

alter table public.polya_source_ocr_files enable row level security;
revoke all on table public.polya_source_ocr_files from anon, authenticated;
