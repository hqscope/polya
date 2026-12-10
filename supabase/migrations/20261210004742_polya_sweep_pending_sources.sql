-- ============================================================================
-- The import sweeper also picks up pending sources in courses that aren't
-- "importing".
--
-- The sweeper only looked at users with an importing course. A course
-- website's scheduled re-check queues changed pages and then sets its course
-- back to importing, as two separate writes. When the second write didn't
-- happen (the background check ended between them, or a worker finalizing the
-- course read its sources just before the pages were queued and marked it
-- complete just after), the pages stayed queued in a complete course, and
-- nothing ever claimed them. One page had waited since 2026-11-13.
--
-- Pending work is now found from the sources themselves: a user is kicked
-- when any of their sources is claimable now, whatever its course's status,
-- or when an importing course has nothing pending and needs finalizing. The
-- worker already claims sources across all of a user's courses.
--
-- Mechanics (vault secret, anon key, URL, lease) are unchanged from
-- 20260718045811_polya_sources_backoff.sql. Additive-only; polya_ objects
-- only; applied remotely via MCP apply_migration (CLAUDE.md hard rules).
-- ============================================================================

create or replace function public.polya_sweep_stalled_imports()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  tok uuid;
  secret text;
  fn_url text := 'https://vcadcdgnwxjlgaoqktkd.supabase.co/functions/v1/polya-import';
  anon_key text := 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZjYWRjZGdud3hqbGdhb3FrdGtkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzE2MzU4NDQsImV4cCI6MjA4NzIxMTg0NH0.71j6kwkwwSeG9Jppu4IUyHORM033NFyXKemOd5kuDWk';
begin
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'polya_pump_secret';
  if secret is null then
    return; -- not configured (e.g. local dev) — nothing to do
  end if;

  for r in
    -- a source is claimable right now (lease expired AND backoff elapsed),
    -- in any course
    select s.user_id
    from public.polya_sources s
    where s.status in ('queued', 'fetching', 'parsing', 'embedding')
      and (s.claimed_at is null or s.claimed_at < timezone('utc', now()) - interval '2 minutes')
      and (s.next_attempt_at is null or s.next_attempt_at <= timezone('utc', now()))
    union
    -- or an importing course finished all its sources and awaits finalization
    select c.user_id
    from public.polya_courses c
    where c.import_status = 'importing'
      and not exists (
        select 1
        from public.polya_sources s2
        where s2.course_id = c.id
          and s2.status in ('queued', 'fetching', 'parsing', 'embedding')
      )
  loop
    tok := public.polya_acquire_import_lease(r.user_id, 150);
    if tok is not null then
      perform net.http_post(
        url := fn_url,
        body := jsonb_build_object('action', 'pump', 'user_id', r.user_id, 'lease_token', tok),
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || anon_key,
          'x-polya-pump-secret', secret
        )
      );
    end if;
  end loop;
end;
$$;

revoke all on function public.polya_sweep_stalled_imports() from public, anon, authenticated;
