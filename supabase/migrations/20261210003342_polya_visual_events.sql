-- Interactive visuals in tutor and coach answers: one row per event, so we can
-- see which visuals students use, which quiz items they get right, and which
-- specs fail to validate or render. No message text is stored here.
--
-- Clients insert their own shown / interacted / quiz_answered / render_error /
-- feedback rows (insert-only RLS, and only for a conversation they own); the
-- edge functions insert validation_error rows with the service role. No
-- select grant: read with service-role SQL, like polya_events.
create table if not exists public.polya_visual_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  conversation_id uuid references public.polya_conversations (id) on delete cascade,
  message_id uuid references public.polya_messages (id) on delete cascade,
  surface text not null check (surface in ('tutor', 'coach', 'study')),
  visual_index smallint not null default 0 check (visual_index between 0 and 9),
  kind text not null check (
    kind in ('function_plot', 'distribution_explorer', 'step_reveal', 'labeled_diagram', 'quiz', 'flashcards', 'html', 'unknown')
  ),
  model text check (char_length(model) between 1 and 64),
  event text not null check (
    event in ('shown', 'interacted', 'quiz_answered', 'render_error', 'validation_error', 'feedback')
  ),
  item_index smallint check (item_index between 0 and 9),
  correct boolean,
  error_code text check (error_code ~ '^[a-z_]{1,40}$'),
  thumbs smallint check (thumbs in (-1, 1)),
  created_at timestamptz not null default timezone('utc', now()),
  constraint polya_visual_events_quiz_fields check (
    (event = 'quiz_answered') = (item_index is not null and correct is not null)
  ),
  constraint polya_visual_events_feedback_fields check ((event = 'feedback') = (thumbs is not null)),
  constraint polya_visual_events_error_fields check (
    (event in ('render_error', 'validation_error')) = (error_code is not null)
  )
);

create index if not exists polya_visual_events_event_time_idx
  on public.polya_visual_events (event, created_at);
create index if not exists polya_visual_events_conversation_idx
  on public.polya_visual_events (conversation_id);
create index if not exists polya_visual_events_message_idx
  on public.polya_visual_events (message_id);

alter table public.polya_visual_events enable row level security;
revoke all on table public.polya_visual_events from anon, authenticated;
grant insert on table public.polya_visual_events to authenticated;

create policy "polya_visual_events_insert_own" on public.polya_visual_events
  for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and event <> 'validation_error'
    and (
      conversation_id is null
      or exists (
        select 1 from public.polya_conversations c
        where c.id = conversation_id and c.user_id = (select auth.uid())
      )
    )
    and (
      message_id is null
      or exists (
        select 1 from public.polya_messages m
        where m.id = message_id and m.user_id = (select auth.uid())
      )
    )
  );
