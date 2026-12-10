-- ============================================================================
-- A source whose lease ran out counts as a failed attempt.
--
-- The pump releases a source's lease (claimed_at = null) after every step,
-- including a failed one. A lease that is still set when the next claim comes
-- round therefore means the worker holding it died mid-step (out of memory or
-- out of time) and recorded nothing. Until now that cost the source nothing:
-- a source that killed every worker (a 15 MB notebook read over the memory
-- limit, 2026-12) was re-claimed every sweep forever and its course stayed
-- "importing". Counting the attempt here lets process.ts fail it once
-- attempts reaches MAX_ATTEMPTS, like any other repeated failure.
--
-- Only the SET clause changes; the selection, ordering and grants are the
-- ones from 20260718045811_polya_sources_backoff.sql.
--
-- polya_ objects only; additive. To reverse: re-run the two function bodies
-- from 20260718045811_polya_sources_backoff.sql.
-- ============================================================================

create or replace function public.polya_claim_import_work(p_user_id uuid, p_course_id uuid)
returns setof public.polya_sources
language sql
security definer
set search_path = public
as $$
  update public.polya_sources
  set claimed_at = timezone('utc', now()),
      attempts = attempts + (claimed_at is not null)::int
  where id = (
    select s.id
    from public.polya_sources s
    where s.user_id = p_user_id
      and s.course_id = p_course_id
      and s.status in ('queued', 'fetching', 'parsing', 'embedding')
      and (s.claimed_at is null or s.claimed_at < timezone('utc', now()) - interval '2 minutes')
      and (s.next_attempt_at is null or s.next_attempt_at <= timezone('utc', now()))
    order by s.created_at
    limit 1
    for update skip locked
  )
  returning *;
$$;

revoke all on function public.polya_claim_import_work(uuid, uuid) from public, anon, authenticated;
grant execute on function public.polya_claim_import_work(uuid, uuid) to service_role;

create or replace function public.polya_claim_import_batch(
  p_user_id uuid,
  p_course_id uuid,
  p_limit integer default 4
)
returns setof public.polya_sources
language sql
security definer
set search_path = public
as $$
  update public.polya_sources
  set claimed_at = timezone('utc', now()),
      attempts = attempts + (claimed_at is not null)::int
  where id in (
    select s.id
    from public.polya_sources s
    where s.user_id = p_user_id
      and (p_course_id is null or s.course_id = p_course_id)
      and s.status in ('queued', 'fetching', 'parsing', 'embedding')
      and (s.claimed_at is null or s.claimed_at < timezone('utc', now()) - interval '2 minutes')
      and (s.next_attempt_at is null or s.next_attempt_at <= timezone('utc', now()))
    order by s.created_at
    limit greatest(1, least(coalesce(p_limit, 4), 10))
    for update skip locked
  )
  returning *;
$$;

revoke all on function public.polya_claim_import_batch(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.polya_claim_import_batch(uuid, uuid, integer) to service_role;
