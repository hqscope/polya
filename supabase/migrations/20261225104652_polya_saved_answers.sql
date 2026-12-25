-- ============================================================================
-- Saved answers follow the student between devices.
--
-- One row per reply a student saved. The reply itself stays in polya_messages;
-- this only points at it, and goes with the chat, the course or the account.
-- Until now the list lived in one browser's storage, and each browser adds its
-- own list here the next time a course is opened: the primary key keeps a reply
-- saved on two devices to one row.
--
-- A student reads, adds and removes only their own rows, and can only save a
-- reply from their own chats. There is no update: a save is added or removed.
--
-- polya_ objects only; additive. To reverse: drop table public.polya_saved_answers.
-- ============================================================================

create table if not exists public.polya_saved_answers (
  user_id uuid not null references auth.users (id) on delete cascade,
  message_id uuid not null references public.polya_messages (id) on delete cascade,
  saved_at timestamptz not null default timezone('utc', now()),
  primary key (user_id, message_id)
);

comment on table public.polya_saved_answers is
  'Replies a student saved to find again. Read, added and removed by that student only.';

create index if not exists polya_saved_answers_message_idx
  on public.polya_saved_answers (message_id);

alter table public.polya_saved_answers enable row level security;
revoke all on table public.polya_saved_answers from anon, authenticated;
grant select, insert, delete on table public.polya_saved_answers to authenticated;

create policy "polya_saved_answers_select_own" on public.polya_saved_answers
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "polya_saved_answers_insert_own" on public.polya_saved_answers
  for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.polya_messages m
      where m.id = message_id and m.user_id = (select auth.uid()) and m.role = 'assistant'
    )
  );

create policy "polya_saved_answers_delete_own" on public.polya_saved_answers
  for delete to authenticated
  using ((select auth.uid()) = user_id);
