"use server";

import { getAuthenticatedAppUser } from "@/lib/auth/session";
import { loadUsageRecord } from "@/lib/load-usage-record";
import type { RecordConversation } from "@/lib/usage-record";
import { isRecordId } from "../../supabase/functions/_shared/material-focus.ts";

/** The page's conversations with Polya's replies word for word. Null when they can't be read. */
export async function recordReplies(courseId: string, conversationId?: string): Promise<RecordConversation[] | null> {
  if (!isRecordId(courseId) || (conversationId !== undefined && !isRecordId(conversationId))) return null;
  const { user, supabase, outage } = await getAuthenticatedAppUser();
  if (outage || !user) return null;
  return loadUsageRecord(supabase, user.id, courseId, conversationId).then((record) => record.conversations, () => null);
}
