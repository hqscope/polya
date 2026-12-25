// "How I used Polya": saved conversations and practice as a page to print.

import { parseEventMeta, parseSegments, type CoachSegment, type EventMeta } from "../../supabase/functions/_shared/coach-blocks.ts";
import { imagesFromMeta } from "../../supabase/functions/_shared/chat-images.ts";
import { normalizeMode, studyRulesFor } from "../../supabase/functions/_shared/study-rules.ts";
import { storedVisuals } from "../../supabase/functions/_shared/visual-turn.ts";
import type { VisualSpec } from "../../supabase/functions/_shared/visuals.ts";
import { segmentCitations, sourceLocation } from "./citations.ts";
import type { TutorSource } from "./sse.ts";
import { scoreLabel, type PartResponse, type PublicPart } from "./study.ts";
import type { PartResult } from "../../supabase/functions/_shared/study-grade.ts";

export interface MessageRow {
  id: string;
  conversation_id: string;
  role: string;
  content: string;
  sources: unknown;
  blocks: unknown;
  meta: unknown;
  policy_mode: string | null;
  created_at: string;
}

/** `note` names something shown that can't be printed. */
export type ReplyPart = { kind: "text" | "note"; text: string };

export type RecordTurn =
  | { id: string; by: "student"; at: string; text: string; photos: string[] }
  | { id: string; by: "event"; at: string; text: string }
  | { id: string; by: "polya"; mode: string | null; parts: ReplyPart[]; sources: { n: number; label: string }[] };

export interface RecordConversation {
  id: string;
  title: string;
  at: string;
  turns: RecordTurn[];
}

function eventText(meta: EventMeta): string | null {
  switch (meta.kind) {
    case "open":
      return null;
    case "attempt":
      return meta.possible !== undefined
        ? `I answered a question: ${meta.earned} of ${meta.possible} points`
        : `I answered a question: ${meta.right} of ${meta.total} right`;
    case "mock_submitted":
      return `I handed in ${meta.title}: ${Math.round(meta.pct)}%`;
  }
}

const visualPart = (spec: VisualSpec): ReplyPart => ({
  kind: "note",
  text: `Polya also showed an interactive ${spec.kind === "html" ? "figure" : spec.kind.replaceAll("_", " ")}: ${spec.title}`,
});

function coachPart(segment: CoachSegment): ReplyPart[] {
  if (segment.type === "text") return [{ kind: "text", text: segment.text }];
  if (segment.type === "visual") return segment.spec ? [visualPart(segment.spec)] : [];
  const { block } = segment;
  switch (block.type) {
    case "question":
      return [{ kind: "text", text: `Practice question: ${block.question.stem}` }];
    case "error_logged":
      return [{ kind: "note", text: `Added to my mistakes: ${block.error.what}` }];
    case "plan":
      return [{ kind: "note", text: `Made a study plan for ${block.plan.days.length} days` }];
    case "mock":
      return [{ kind: "note", text: `Set up a mock exam: ${block.mock.title}` }];
    default:
      return [];
  }
}

export function recordTurns(rows: readonly MessageRow[]): RecordTurn[] {
  return rows.flatMap((row): RecordTurn[] => {
    const { id, created_at: at } = row;
    if (row.role === "assistant") {
      const parts = parseSegments(row.blocks)?.flatMap(coachPart) ??
        [{ kind: "text" as const, text: row.content }, ...storedVisuals(row.meta).map(({ spec }) => visualPart(spec))];
      const cited = new Set(parts.flatMap(({ text }) =>
        segmentCitations(text).flatMap((piece) => piece.kind === "cite" ? [piece.n] : [])));
      const sources = (Array.isArray(row.sources) ? row.sources as TutorSource[] : [])
        .filter(({ n }) => cited.has(n))
        .map((source) => ({ n: source.n, label: `${source.title}, ${sourceLocation(source)}` }));
      return [{ id, by: "polya", mode: row.policy_mode, parts, sources }];
    }
    const event = parseEventMeta(row.meta);
    if (event) {
      const text = eventText(event);
      return text ? [{ id, by: "event", at, text }] : [];
    }
    return [{ id, by: "student", at, text: row.content, photos: imagesFromMeta(row.meta) }];
  });
}

/** Each study mode a conversation's replies followed, in order. */
export function modesUsed(turns: readonly RecordTurn[]): string[] {
  return turns
    .flatMap((turn) => (turn.by === "polya" && turn.mode ? [studyRulesFor(normalizeMode(turn.mode)).label] : []))
    .filter((mode, i, all) => mode !== all[i - 1]);
}

export interface PracticeQuestionRow {
  id: string;
  exam_id: string;
  stem: string;
  parts: PublicPart[];
}

export interface PracticeTryRow {
  id: string;
  question_id: string;
  exam_id: string;
  responses: PartResponse[];
  results: PartResult[];
  created_at: string;
}

export interface PracticeRecord {
  examId: string;
  title: string;
  questions: {
    id: string;
    stem: string;
    prompts: string[];
    tries: { id: string; at: string; answers: string[]; score: string }[];
  }[];
}

function answerText(part: PublicPart, response: PartResponse | undefined): string {
  let answer = "";
  if (response?.kind === "numeric") answer = response.answer;
  else if (response?.kind === "free_response") answer = response.text;
  else if (response && "options" in part) {
    const picked = response.kind === "mc" ? [response.choice] : response.choices;
    answer = picked.flatMap((i) => part.options[i] ?? []).join("; ");
  }
  return answer.trim() || "No answer";
}

/** Each exam's questions with every try the student made, oldest first. */
export function practiceRecords({ exams, questions, attempts }: {
  exams: readonly { id: string; title: string }[];
  questions: readonly PracticeQuestionRow[];
  attempts: readonly PracticeTryRow[];
}): PracticeRecord[] {
  const byQuestion = new Map<string, PracticeTryRow[]>();
  for (const attempt of [...attempts].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))) {
    byQuestion.set(attempt.question_id, [...(byQuestion.get(attempt.question_id) ?? []), attempt]);
  }
  const asked = new Map(questions.map((question) => [question.id, question]));
  return exams.flatMap((exam) => {
    const tried = [...byQuestion].flatMap(([id, tries]) => {
      const question = asked.get(id);
      return question?.exam_id !== exam.id ? [] : [{
        id,
        stem: question.stem,
        prompts: question.parts.map((part) => part.prompt),
        tries: tries.map((attempt) => ({
          id: attempt.id,
          at: attempt.created_at,
          answers: question.parts.map((part, i) => answerText(part, attempt.responses[i])),
          score: scoreLabel(question.parts, attempt.results),
        })),
      }];
    });
    return tried.length ? [{ examId: exam.id, title: exam.title, questions: tried }] : [];
  });
}

/** Dates and times as they read in one time zone. */
export function recordZone(timeZone: string) {
  const day = new Intl.DateTimeFormat("en-US", { timeZone, dateStyle: "medium" });
  const time = new Intl.DateTimeFormat("en-US", { timeZone, dateStyle: "medium", timeStyle: "short" });
  const name = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longGeneric" })
    .formatToParts().find((part) => part.type === "timeZoneName")!.value;
  return {
    name,
    day: (at: string | number) => day.format(new Date(at)),
    // Browsers put a narrow no-break space before AM and PM; some print fonts lack it.
    time: (at: string | number) => time.format(new Date(at)).replace("\u202f", " "),
  };
}
