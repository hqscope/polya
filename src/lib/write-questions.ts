import { AI_BUSY_POLYA_STUDY } from "@/lib/ai-busy";
import { FunctionError } from "@/lib/functions";
import { questionsUnderWay, shareWrites, type WriteListener, type WriteMark, type WriteStage } from "@/lib/shared-write";
import { openFunctionStream, readEvents } from "@/lib/sse";
import type { QuestionRow } from "@/lib/study";
import { createBrowserSupabaseClient } from "@/lib/supabase/browser";
import { POLYA_ERROR_GENERIC } from "@/lib/user-message";
import { withWriteRetry } from "@/lib/write-retry";

const markKey = (topicId: string) => `polya.writing:${topicId}`;

function readMark(topicId: string): WriteMark | null {
  try {
    return JSON.parse(localStorage.getItem(markKey(topicId)) ?? "null") as WriteMark | null;
  } catch {
    return null;
  }
}

function saveMark(topicId: string, mark: WriteMark): void {
  try {
    localStorage.setItem(markKey(topicId), JSON.stringify(mark));
  } catch {
    // Without storage, only this page knows about the write.
  }
}

/** The student's clock and the server's can differ a little. */
const CLOCK_SLACK_MS = 60_000;

/** Questions saved for a topic since a write began that this page doesn't have and nobody has answered. */
async function savedSince(topicId: string, since: number, known: ReadonlySet<string>): Promise<QuestionRow[]> {
  const { data, error } = await createBrowserSupabaseClient()
    .from("polya_practice_questions")
    .select("id, topic_id, topic_ids, stem, parts, sources, status, origin, hide_topic, created_at, tries:polya_practice_attempts(id)")
    .eq("topic_id", topicId)
    .eq("status", "active")
    .eq("origin", "bank")
    .gte("created_at", new Date(since - CLOCK_SLACK_MS).toISOString())
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data as (QuestionRow & { tries: unknown[] })[])
    .filter((question) => !known.has(question.id) && question.tries.length === 0);
}

async function streamQuestions(examId: string, topicId: string, stream: boolean, to: WriteListener<QuestionRow>): Promise<void> {
  const startedAt = Date.now();
  const done = () => saveMark(topicId, { startedAt, done: true });
  saveMark(topicId, { startedAt, done: false });
  if (!stream) to.onStage("writing");
  const opened = await openFunctionStream(
    "polya-study",
    { action: "generate_questions", exam_id: examId, topic_id: topicId, stream },
    undefined,
    { busy: AI_BUSY_POLYA_STUDY, unavailable: POLYA_ERROR_GENERIC },
  ).catch((error: unknown) => {
    // One that fails at once never reached the server; one cut off later is still being written there.
    if (Date.now() - startedAt < 2_000) done();
    throw error;
  });
  if (!opened.ok) {
    done();
    throw new FunctionError(opened.message, opened.code ?? "internal", opened.status);
  }
  // The whole set at once: written ahead, or by the function from before it could stream.
  if (opened.response.headers.get("content-type")?.includes("json")) {
    const { questions } = await opened.response.json() as { questions: QuestionRow[] };
    done();
    questions.forEach(to.onQuestion);
    return;
  }
  let finished = false;
  let failure: FunctionError | null = null;
  await readEvents(opened.response, ({ event, data }) => {
    if (event === "stage") to.onStage((data as { stage: WriteStage }).stage);
    else if (event === "question") to.onQuestion((data as { question: QuestionRow }).question);
    else if (event === "done") finished = true;
    else if (event === "error") {
      const { error, code } = data as { error: string; code: string };
      failure = new FunctionError(error, code, opened.response.status);
    }
  });
  if (finished || failure) done();
  if (failure) throw failure;
  if (!finished) throw new FunctionError(POLYA_ERROR_GENERIC, "internal", 0);
}

const share = shareWrites<QuestionRow>();

/**
 * Writes a topic's next questions, handing over each one as soon as it's
 * checked. Written `ahead`, nobody is waiting, so the set is checked together,
 * which takes one model call fewer.
 */
export function writeQuestions(
  examId: string,
  topicId: string,
  listener: WriteListener<QuestionRow>,
  { known, ahead }: { known: ReadonlySet<string>; ahead: boolean },
): Promise<void> {
  return share(`${examId}:${topicId}`, listener, async (to) => {
    const underWay = () => questionsUnderWay({
      mark: () => readMark(topicId), look: (since) => savedSince(topicId, since, known),
    }).catch(() => []);
    const saved = await underWay();
    if (saved.length > 0) return saved.forEach(to.onQuestion);
    try {
      await withWriteRetry(async () => {
        if (to.wanted()) await streamQuestions(examId, topicId, !ahead, to);
      }, { retries: ahead ? 0 : undefined });
    } catch (error) {
      // Cut off from a write that's still running: pick up what it saves.
      const rest = readMark(topicId)?.done === false ? await underWay() : [];
      if (rest.length === 0) throw error;
      rest.forEach(to.onQuestion);
    }
  });
}
