-- A file and the new copy meant to replace it count as one file, so one that
-- couldn't be read twice is one that needs attention, not two.
--
-- `total` is what's ready, being read and in need of attention added up, so
-- what's left after the other two always needs attention. A ready file whose
-- copy is being read or couldn't be read is in two of those. A copy whose file
-- was removed counts by itself.
--
-- A copy is an upload whose canvas_id is `replaces:<source id>`
-- (supabase/functions/_shared/file-replacement.ts, replacedId).
--
-- Works with the web app from before and after it. Same columns,
-- security_invoker and grants as 20260925043007. To reverse: run that file's
-- select again with `create or replace`.

create or replace view public.polya_course_source_counts
with (security_invoker = true)
as
select
  f.course_id,
  (count(*) filter (where f.ready) + count(*) filter (where f.working)
    + count(*) filter (where f.unread and not f.working))::int as total,
  (count(*) filter (where f.ready))::int as ready,
  (count(*) filter (where f.working))::int as in_progress
from (
  select
    s.course_id,
    bool_or(s.status = 'ready') as ready,
    bool_or(s.status in ('queued', 'fetching', 'parsing', 'embedding')) as working,
    bool_or(s.status not in ('ready', 'queued', 'fetching', 'parsing', 'embedding')) as unread
  from public.polya_sources s
  group by
    s.course_id,
    case
      when s.origin in ('upload_file', 'upload_transcript') and s.canvas_id ~* '^replaces:[0-9a-f-]{36}'
        then lower(substr(s.canvas_id, 10, 36))
      else s.id::text
    end
) f
group by f.course_id;
