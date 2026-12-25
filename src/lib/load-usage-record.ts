import { allRows } from "@/lib/all-rows";
import type { getAuthenticatedAppUser } from "@/lib/auth/session";
import { conversationTitle } from "@/lib/conversations";
import {
  practiceRecords, recordTurns, type MessageRow, type PracticeQuestionRow, type PracticeRecord, type PracticeTryRow,
  type RecordConversation,
} from "@/lib/usage-record";

type Supabase = Awaited<ReturnType<typeof getAuthenticatedAppUser>>["supabase"];
interface ConversationRow {
  id: string;
  title: string | null;
  exam_id: string | null;
  created_at: string;
}

// Ids go in the address, which has a length limit.
const IDS = 50;

async function rowsOf<T>(page: Parameters<typeof allRows>[0]): Promise<T[]> {
  const { data, error } = await allRows<T>(page);
  if (error) throw new Error("usage-unavailable");
  return data;
}

/** One conversation (with its exam's practice), or everything in the course. */
export async function loadUsageRecord(
  supabase: Supabase, userId: string, courseId: string, conversationId?: string,
): Promise<{ conversations: RecordConversation[]; practice: PracticeRecord[] }> {
  const threads = await rowsOf<ConversationRow>((from, to) => {
    const query = supabase.from("polya_conversations").select("id, title, exam_id, created_at")
      .eq("user_id", userId).eq("course_id", courseId).not("last_message_at", "is", null);
    return (conversationId ? query.eq("id", conversationId) : query).order("created_at").order("id").range(from, to);
  });
  const batches = Array.from({ length: Math.ceil(threads.length / IDS) }, (_, i) =>
    threads.slice(i * IDS, (i + 1) * IDS).map(({ id }) => id));
  const examId = conversationId ? threads[0]?.exam_id : undefined;

  const [exams, messages] = await Promise.all([
    rowsOf<{ id: string; title: string }>((from, to) => {
      const query = supabase.from("polya_exams").select("id, title").eq("user_id", userId).eq("course_id", courseId);
      return (examId ? query.eq("id", examId) : query).order("created_at").order("id").range(from, to);
    }),
    Promise.all(batches.map((ids) => rowsOf<MessageRow>((from, to) => supabase.from("polya_messages")
      .select("id, conversation_id, role, content, sources, blocks, meta, policy_mode, created_at")
      .eq("user_id", userId).in("conversation_id", ids).order("created_at").order("id").range(from, to)))),
  ]);

  const examIds = examId === null ? [] : exams.map(({ id }) => id);
  const [questions, attempts] = examIds.length === 0 ? [[], []] : await Promise.all([
    rowsOf<PracticeQuestionRow>((from, to) => supabase.from("polya_practice_questions")
      .select("id, exam_id, stem, parts").eq("user_id", userId).in("exam_id", examIds).order("id").range(from, to)),
    rowsOf<PracticeTryRow>((from, to) => supabase.from("polya_practice_attempts")
      .select("id, question_id, exam_id, responses, results, created_at")
      .eq("user_id", userId).in("exam_id", examIds).order("created_at").order("id").range(from, to)),
  ]);

  const byThread = Map.groupBy(messages.flat(), (row) => row.conversation_id);
  const examTitle = new Map(exams.map((exam) => [exam.id, exam.title]));
  return {
    conversations: threads.map((thread) => ({
      id: thread.id,
      title: thread.exam_id
        ? `Exam coach: ${examTitle.get(thread.exam_id) ?? conversationTitle(thread.title)}`
        : conversationTitle(thread.title),
      at: thread.created_at,
      turns: recordTurns(byThread.get(thread.id) ?? []),
    })),
    practice: practiceRecords({ exams, questions, attempts }),
  };
}
