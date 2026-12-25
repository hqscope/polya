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

// The most rows one request returns.
const PAGE = 1000;
// Ids go in the address, which has a length limit.
const IDS = 50;

async function allRows<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const { data, error } = await page(rows.length, rows.length + PAGE - 1);
    if (error) throw new Error("usage-unavailable");
    const next = data as T[];
    rows.push(...next);
    if (next.length < PAGE) return rows;
  }
}

/** One conversation (with its exam's practice), or everything in the course. */
export async function loadUsageRecord(
  supabase: Supabase, userId: string, courseId: string, conversationId?: string,
): Promise<{ conversations: RecordConversation[]; practice: PracticeRecord[] }> {
  const threads = await allRows<ConversationRow>((from, to) => {
    const query = supabase.from("polya_conversations").select("id, title, exam_id, created_at")
      .eq("user_id", userId).eq("course_id", courseId).not("last_message_at", "is", null);
    return (conversationId ? query.eq("id", conversationId) : query).order("created_at").order("id").range(from, to);
  });
  const batches = Array.from({ length: Math.ceil(threads.length / IDS) }, (_, i) =>
    threads.slice(i * IDS, (i + 1) * IDS).map(({ id }) => id));
  const examId = conversationId ? threads[0]?.exam_id : undefined;

  const [exams, messages] = await Promise.all([
    allRows<{ id: string; title: string }>((from, to) => {
      const query = supabase.from("polya_exams").select("id, title").eq("user_id", userId).eq("course_id", courseId);
      return (examId ? query.eq("id", examId) : query).order("created_at").order("id").range(from, to);
    }),
    Promise.all(batches.map((ids) => allRows<MessageRow>((from, to) => supabase.from("polya_messages")
      .select("id, conversation_id, role, content, sources, blocks, meta, policy_mode, created_at")
      .eq("user_id", userId).in("conversation_id", ids).order("created_at").order("id").range(from, to)))),
  ]);

  const examIds = examId === null ? [] : exams.map(({ id }) => id);
  const [questions, attempts] = examIds.length === 0 ? [[], []] : await Promise.all([
    allRows<PracticeQuestionRow>((from, to) => supabase.from("polya_practice_questions")
      .select("id, exam_id, stem, parts").eq("user_id", userId).in("exam_id", examIds).order("id").range(from, to)),
    allRows<PracticeTryRow>((from, to) => supabase.from("polya_practice_attempts")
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
