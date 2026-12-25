-- A student reads, saves and removes only their own answers, and can only save
-- a reply from their own chats. Run with `supabase test db` against the local
-- stack. Everything here is rolled back.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(11);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'saver@example.test'),
  ('00000000-0000-0000-0000-0000000000a2', 'other@example.test');

insert into public.polya_courses (id, user_id, canvas_course_id, name) values
  ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000a1', 'files:a', 'A'),
  ('00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-0000000000a2', 'files:b', 'B');

insert into public.polya_conversations (id, user_id, course_id) values
  ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000c1'),
  ('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000c2');

insert into public.polya_messages (id, user_id, conversation_id, role, content) values
  ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000d1', 'assistant', 'mine'),
  ('00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000d1', 'user', 'my question'),
  ('00000000-0000-0000-0000-0000000000e3', '00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000d2', 'assistant', 'theirs');

insert into public.polya_saved_answers (user_id, message_id) values
  ('00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000e3');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';

select lives_ok($$insert into public.polya_saved_answers (user_id, message_id) values
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000e1')$$, 'a student saves a reply of theirs');
select lives_ok($$insert into public.polya_saved_answers (user_id, message_id) values
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000e1')
  on conflict (user_id, message_id) do nothing$$, 'saving it again from another device is fine');
select is((select count(*)::int from public.polya_saved_answers), 1, 'and is one row, with nobody else''s in view');
select throws_ok($$insert into public.polya_saved_answers (user_id, message_id) values
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000e2')$$, '42501', null, 'a question can''t be saved');
select throws_ok($$insert into public.polya_saved_answers (user_id, message_id) values
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000e3')$$, '42501', null, 'someone else''s reply can''t be saved');
select throws_ok($$insert into public.polya_saved_answers (user_id, message_id) values
  ('00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000e1')$$, '42501', null, 'nothing is saved for someone else');
select throws_ok($$update public.polya_saved_answers set saved_at = now()$$, '42501', null, 'a save isn''t edited');
select lives_ok($$delete from public.polya_saved_answers$$, 'a student clears their list');

set local role anon;
select throws_ok($$select * from public.polya_saved_answers$$, '42501', null, 'signed out, there is nothing to read');

reset role;
select is((select count(*)::int from public.polya_saved_answers), 1, 'clearing it left the other student''s answer');
delete from public.polya_conversations where id = '00000000-0000-0000-0000-0000000000d2';
select is((select count(*)::int from public.polya_saved_answers), 0, 'a saved answer goes with its chat');

select * from finish();
rollback;
