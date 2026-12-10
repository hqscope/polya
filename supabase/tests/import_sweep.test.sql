-- The import sweeper kicks a student's worker whenever one of their sources is
-- claimable, whatever the course's import status. Run with `supabase test db`
-- against the local stack. Everything here is rolled back, so the queued HTTP
-- requests are never sent.
begin;

create extension if not exists pgtap with schema extensions;
create extension if not exists pg_net;
set local search_path = public, extensions;

select plan(5);

-- The sweeper does nothing until the pump secret exists.
select vault.create_secret('test-pump-secret', 'polya_pump_secret');

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'queued-in-complete@example.test'),
  ('00000000-0000-0000-0000-0000000000a2', 'all-done@example.test'),
  ('00000000-0000-0000-0000-0000000000a3', 'leased@example.test'),
  ('00000000-0000-0000-0000-0000000000a4', 'needs-finalizing@example.test');

insert into public.polya_courses (id, user_id, canvas_course_id, name, import_status) values
  ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000a1', 'site:a', 'A', 'complete'),
  ('00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-0000000000a2', 'site:b', 'B', 'complete'),
  ('00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000a3', 'site:c', 'C', 'importing'),
  ('00000000-0000-0000-0000-0000000000c4', '00000000-0000-0000-0000-0000000000a4', 'site:d', 'D', 'importing');

insert into public.polya_sources (user_id, course_id, origin, canvas_id, source_kind, title, status, claimed_at) values
  -- A page a site re-check queued after its course was marked complete.
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000c1', 'site_page', 'a1', 'html', 'Page', 'queued', null),
  ('00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000c2', 'site_page', 'b1', 'html', 'Page', 'ready', null),
  -- A live worker holds this one.
  ('00000000-0000-0000-0000-0000000000a3', '00000000-0000-0000-0000-0000000000c3', 'site_page', 'c1', 'html', 'Page', 'fetching', timezone('utc', now())),
  ('00000000-0000-0000-0000-0000000000a4', '00000000-0000-0000-0000-0000000000c4', 'site_page', 'd1', 'html', 'Page', 'ready', null);

select lives_ok($$select public.polya_sweep_stalled_imports()$$, 'the sweep runs');

select ok(
  exists (select 1 from net.http_request_queue where convert_from(body, 'UTF8') like '%00000000-0000-0000-0000-0000000000a1%'),
  'a queued source in a complete course is pumped'
);
select ok(
  exists (select 1 from net.http_request_queue where convert_from(body, 'UTF8') like '%00000000-0000-0000-0000-0000000000a4%'),
  'an importing course with nothing pending is pumped to finalize it'
);
select ok(
  not exists (select 1 from net.http_request_queue where convert_from(body, 'UTF8') like '%00000000-0000-0000-0000-0000000000a2%'),
  'a student with nothing pending is left alone'
);
select ok(
  not exists (select 1 from net.http_request_queue where convert_from(body, 'UTF8') like '%00000000-0000-0000-0000-0000000000a3%'),
  'a source a live worker holds is left alone'
);

select * from finish();
rollback;
