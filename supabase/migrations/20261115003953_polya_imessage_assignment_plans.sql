-- ============================================================================
-- Polya on iMessage — assignment plans.
--
-- A student can ask Polya to break an assignment into a few dated steps by
-- text. One plan per (student, assignment), stored here with its steps as a
-- small JSON array: [{ "title": text, "date": "YYYY-MM-DD", "done": bool }].
-- The steps are things the student does ("outline problem 2"); Polya never
-- writes the work itself. item_key is the assignment's primary reminder key
-- (canvas:<source id> or gs:<course>:<assignment>), and item_keys holds every
-- key it's known by, so a "done" mark under any of them ends the plan.
--
-- The check-in loop texts the student on a step's day, claimed in
-- polya_imessage_reminders under plan:<plan id>:<date> with the new kind
-- plan_step. Until this is applied, the plan tools report that plans aren't
-- available and the loop skips plan texts; nothing else is affected.
--
-- polya_ objects only; additive (new table, and the kind check only widens).
-- ============================================================================

create table if not exists public.polya_imessage_assignment_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  item_key text not null,
  item_keys text[] not null default '{}',
  assignment_title text not null,
  course_name text,
  due_at timestamptz,
  steps jsonb not null default '[]'::jsonb check (jsonb_typeof(steps) = 'array'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, item_key)
);

comment on table public.polya_imessage_assignment_plans is
  'Assignment plans a student made with Polya by text: dated steps they do themselves. One per (student, assignment). Service role only.';

alter table public.polya_imessage_assignment_plans enable row level security;
revoke all on table public.polya_imessage_assignment_plans from anon, authenticated;

-- Constraint name confirmed on the remote (polya_imessage_reminders_kind_check),
-- last widened by 20261021071045_polya_imessage_exam_reminders.sql.
alter table public.polya_imessage_reminders
  drop constraint if exists polya_imessage_reminders_kind_check;

alter table public.polya_imessage_reminders
  add constraint polya_imessage_reminders_kind_check
  check (kind in (
    'due_soon', 'due_today', 'last_call', 'graded', 'new_assignment',
    'exam_week', 'exam_soon', 'exam_eve', 'exam_day',
    'plan_step'
  ));

comment on table public.polya_imessage_reminders is
  'iMessage reminders already sent, one per (student, item key, kind). Item key: canvas:<source id>, gs:<course>:<assignment>, exam:<exam id>:<exam date>, or plan:<plan id>:<date>. Service role only.';
