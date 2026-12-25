-- One saved answer per question in a mock exam. Two devices handing in together
-- could each save a full set; the second now fails with 23505, and polya-study
-- returns the report the first one made.
--
-- Additive. To reverse: drop index public.polya_practice_attempts_mock_question_key.

create unique index if not exists polya_practice_attempts_mock_question_key
  on public.polya_practice_attempts (mock_id, question_id)
  where mock_id is not null;
