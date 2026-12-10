-- ============================================================================
-- Feedback a signed-in student sends from the app ("Send feedback").
--
-- One row per message. `product` names the app it came from ('polya' today),
-- so the extension and Lectra can write here later without a schema change;
-- the table keeps the polya_ prefix because this repo only creates polya_
-- objects in the shared project (CLAUDE.md, migration rule 5).
--
-- Insert-only for the sender: a signed-in user can add rows for themselves
-- and nothing else. Nobody reads or changes rows through anon or
-- authenticated; read them with service-role SQL, like polya_events. Rows go
-- with the account (on delete cascade).
--
-- polya_ objects only; additive. To reverse: drop table public.polya_feedback.
-- ============================================================================

create table if not exists public.polya_feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  product text not null check (product ~ '^[a-z][a-z0-9_-]{1,31}$'),
  category text not null check (category in ('problem', 'idea', 'other')),
  body text not null check (char_length(btrim(body)) between 1 and 4000),
  app_version text check (char_length(app_version) between 1 and 64),
  created_at timestamptz not null default timezone('utc', now())
);

comment on table public.polya_feedback is
  'Feedback sent from inside an app (product = polya today; extension and lectra later). Insert-only for the sender; read with the service role.';

create index if not exists polya_feedback_product_time_idx
  on public.polya_feedback (product, created_at desc);
create index if not exists polya_feedback_user_idx
  on public.polya_feedback (user_id);

alter table public.polya_feedback enable row level security;
revoke all on table public.polya_feedback from anon, authenticated;
grant insert on table public.polya_feedback to authenticated;

create policy "polya_feedback_insert_own" on public.polya_feedback
  for insert to authenticated
  with check ((select auth.uid()) = user_id);
