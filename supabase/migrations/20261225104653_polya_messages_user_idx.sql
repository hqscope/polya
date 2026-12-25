-- ============================================================================
-- History search looks through all of one student's messages, newest first.
-- Messages were only indexed by chat, so that search read every student's.
--
-- polya_ objects only; additive. To reverse: drop index public.polya_messages_user_recent_idx.
-- ============================================================================

create index if not exists polya_messages_user_recent_idx
  on public.polya_messages (user_id, created_at desc);
