import type { SavedReply } from "@/lib/saved-reply";
import { openDatabase } from "@/lib/supabase/lazy";

/** A thread's newest two messages: the last question and its answer. */
export async function newestMessages(thread: string, signal: AbortSignal): Promise<SavedReply[]> {
  const { data, error } = await (await openDatabase()).from("polya_messages")
    .select("id, role, content, sources, blocks, meta")
    .eq("conversation_id", thread)
    .order("created_at", { ascending: false })
    .limit(2)
    .abortSignal(signal);
  if (error) throw error;
  return data;
}
