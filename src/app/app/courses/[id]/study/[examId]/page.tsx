import { redirect } from "next/navigation";

import { getAppSupabase, getAuthenticatedAppUser } from "@/lib/auth/session";
import { redirectToLogin } from "@/lib/auth/login-redirect";
import { allRows } from "@/lib/all-rows";
import CourseHeader from "@/components/course/CourseHeader";
import CoachView from "@/components/coach/CoachView";
import type { CardState } from "@/components/coach/CoachThread";
import { gradedFromRows, questionIdsIn, toCoachMessages, type AttemptForCard, type StoredMessage } from "@/lib/coach";
import type { TutorSource } from "@/lib/sse";
import type {
  AttemptRow,
  CourseFile,
  GradedAttempt,
  ExamFileMark,
  ExamRow,
  MockRow,
  QuestionRow,
  StudyErrorRow,
  TopicRow,
} from "@/lib/study";
import { TOPIC_SELECT } from "@/lib/study";
import { isRecordId } from "../../../../../../../supabase/functions/_shared/material-focus.ts";
import { replacedId } from "../../../../../../../supabase/functions/_shared/file-replacement.ts";
import { closeKeySources } from "../../../../../../../supabase/functions/_shared/closed-sources.ts";
import { canReadMaterial } from "../../../../../../../supabase/functions/_shared/material-access.ts";

export const metadata = { title: "Study" };

const THREAD_LIMIT = 100;
// A search result can be further back than the page normally shows.
const LINKED_THREAD_LIMIT = 300;

type ExamPageFile = Parameters<typeof canReadMaterial>[0] & Parameters<typeof replacedId>[0] & CourseFile;
type Supabase = Awaited<ReturnType<typeof getAuthenticatedAppUser>>["supabase"];

/**
 * The coach thread, newest rows in order, and every card in it rebuilt
 * with its latest answer and the key that answer unlocked. Null when any of it
 * can't be read: a failed read isn't an empty thread, and without the answers,
 * answered questions would come back looking unanswered.
 */
async function loadThread(supabase: Supabase, examId: string, limit: number) {
  const conversation = await supabase
    .from("polya_conversations")
    .select("id")
    .eq("exam_id", examId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (conversation.error) return null;
  const conversationId = (conversation.data?.id as string | undefined) ?? null;
  const thread = { conversationId, messages: [] as ReturnType<typeof toCoachMessages>, cards: {} as Record<string, CardState> };
  if (!conversationId) return thread;

  const { data: rows, error } = await supabase
    .from("polya_messages")
    .select("id, role, content, sources, blocks, meta")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) return null;
  const messages = toCoachMessages(((rows ?? []) as StoredMessage[]).reverse());
  const ids = questionIdsIn(messages);
  if (ids.length === 0) return { ...thread, messages };

  const [attempts, keys, sourceRows] = await Promise.all([
    supabase
      .from("polya_practice_attempts")
      .select("question_id, responses, results, score, all_correct, created_at")
      .in("question_id", ids),
    supabase.from("polya_practice_keys").select("question_id, answers, explanation").in("question_id", ids),
    supabase.from("polya_practice_questions").select("id, sources").in("id", ids),
  ]);
  if (attempts.error || keys.error) return null;
  if (sourceRows.error) console.warn("[polya] question sources didn't load:", sourceRows.error.message);
  const sourcesBy = new Map(((sourceRows.data ?? []) as { id: string; sources: TutorSource[] }[]).map((q) => [q.id, q.sources ?? []]));
  const cards = gradedFromRows(
    (attempts.data ?? []) as AttemptForCard[],
    (keys.data ?? []) as { question_id: string; answers: GradedAttempt["answers"]; explanation: string }[],
    (questionId) => sourcesBy.get(questionId) ?? [],
  );
  return { ...thread, messages, cards: Object.fromEntries(cards) };
}

export default async function ExamPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; examId: string }>;
  searchParams: Promise<{ review?: string | string[]; answer?: string | string[]; practice?: string | string[] }>;
}) {
  const { id, examId } = await params;
  const { review, answer, practice } = await searchParams;
  const answerId = isRecordId(answer) ? answer : undefined;

  // Reads start alongside the session check. Row access rules keep every one of
  // them to the signed-in student's own rows.
  const supabase = await getAppSupabase();
  const reading = Promise.all([
    supabase.from("polya_courses").select("name").eq("id", id).maybeSingle(),
    supabase
      .from("polya_exams")
      .select("id, course_id, title, exam_date, scope_note, examples_note, plan")
      .eq("id", examId)
      .eq("course_id", id)
      .maybeSingle(),
    supabase
      .from("polya_study_topics")
      .select(TOPIC_SELECT)
      .eq("exam_id", examId)
      .order("position", { ascending: true }),
    allRows<QuestionRow>((from, to) => supabase
      .from("polya_practice_questions")
      .select("id, topic_id, topic_ids, stem, parts, status, origin, hide_topic, created_at")
      .eq("exam_id", examId)
      .order("created_at", { ascending: false }).order("id")
      .range(from, to)),
    allRows<AttemptRow>((from, to) => supabase
      .from("polya_practice_attempts")
      .select("id, question_id, topic_id, topic_ids, score, all_correct, created_at")
      .eq("exam_id", examId)
      .order("created_at", { ascending: false }).order("id")
      .range(from, to)),
    supabase.from("polya_exam_sources").select("source_id, kind").eq("exam_id", examId),
    allRows<ExamPageFile>((from, to) => supabase
      .from("polya_sources")
      .select("id, title, status, content_role, module_name, folder_path, origin, canvas_id")
      .eq("course_id", id)
      .order("created_at", { ascending: true }).order("id")
      .range(from, to)),
    loadThread(supabase, examId, answerId ? LINKED_THREAD_LIMIT : THREAD_LIMIT),
    supabase
      .from("polya_study_errors")
      .select("id, topic_id, question_id, what, why, fix, created_at")
      .eq("exam_id", examId)
      .order("created_at", { ascending: false })
      .limit(200),
    supabase
      .from("polya_mock_exams")
      .select("id, title, minutes, status, question_ids, started_at, due_at, submitted_at, score, created_at")
      .eq("exam_id", examId)
      // Keep open mocks in view even after many newer reports.
      .order("submitted_at", { ascending: false, nullsFirst: true })
      .order("created_at", { ascending: false })
      .limit(20),
    supabase.from("polya_course_policies").select("mode").eq("course_id", id).maybeSingle(),
  ]);

  const { user, outage } = await getAuthenticatedAppUser();
  if (outage) throw new Error("auth-outage");
  if (!user) return redirectToLogin();
  const [course, exam, topics, questions, attempts, marks, files, thread, errors, mocks, policy] = await reading;

  // A failed load shows the retry notice, not an empty exam.
  if (course.error || exam.error || topics.error || questions.error || attempts.error || !thread) {
    throw new Error("study-unavailable");
  }
  if (!course.data) redirect("/app");
  if (!exam.data) redirect(`/app/courses/${id}/study`);
  // The mistake log and mock exams are extras: the coach still opens without them.
  if (errors.error) console.warn("[polya] mistakes didn't load:", errors.error.message);
  if (mocks.error) console.warn("[polya] mock exams didn't load:", mocks.error.message);

  // With the study mode unread, no file is offered: a key could slip through.
  const examFiles: CourseFile[] = (files.data ?? []).filter((file) => !replacedId(file)).map((file) => ({
    id: file.id, title: file.title, status: file.status,
    askable: !policy.error && canReadMaterial(file, policy.data?.mode ?? "guided"),
  }));

  // An unread study mode keeps keys closed too.
  const mode = policy.error ? "practice" : (policy.data?.mode as string | undefined) ?? "guided";
  const replies = thread.messages.filter((message) => message.kind === "assistant");
  const cards = Object.values(thread.cards);
  const shown = await closeKeySources(supabase, mode, [
    ...replies.map((reply) => reply.sources),
    ...cards.map((card) => card.graded.sources),
  ]);
  replies.forEach((reply, i) => { reply.sources = shown[i]!; });
  cards.forEach((card, i) => { card.graded.sources = shown[replies.length + i]!; });

  const startReview = review === "due";
  const reviewMockId = typeof review === "string" && !startReview ? review : null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <CourseHeader courseId={id} courseName={course.data.name} />
      <CoachView
        key={answerId}
        userId={user.id}
        courseId={id}
        exam={exam.data as ExamRow}
        topics={(topics.data ?? []) as TopicRow[]}
        questions={questions.data}
        attempts={attempts.data}
        marks={(marks.data ?? []) as ExamFileMark[]}
        files={examFiles}
        errors={(errors.data ?? []) as StudyErrorRow[]}
        mocks={(mocks.data ?? []) as MockRow[]}
        mocksAvailable={!mocks.error}
        conversationId={thread.conversationId}
        initialMessages={thread.messages}
        initialCards={thread.cards}
        initialMessageId={answerId}
        reviewMockId={reviewMockId}
        startReview={startReview}
        startTopicId={isRecordId(practice) ? practice : null}
      />
    </div>
  );
}
