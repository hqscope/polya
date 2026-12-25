import { asPlan, unfinishedTasks, type PlanItem, type StudyPlan } from "../../supabase/functions/_shared/study-plan.ts";
import { progressByTopic, weakestFirst, type ProgressAttempt } from "../../supabase/functions/_shared/study-progress.ts";
import type { MockRow, TopicRow } from "./study.ts";

/** A mock exam is suggested this many days out, once. */
const MOCK_DAYS = 3;

interface Words {
  title: string;
  reason: string;
  action: string;
}

export type NextStep = Words & (
  | { kind: "mock"; mockId: string }
  | { kind: "materials" | "topics" | "new_mock" | "mixed" | "retry" }
  | { kind: "plan"; task: PlanItem }
  | { kind: "topic"; topicId: string }
);

/** The soonest exam still ahead on each date from `earliest` to `latest`; undated ones come last. */
export function soonestByDate<T extends { exam_date: string | null }>(
  exams: readonly T[],
  { earliest, latest }: { earliest: string; latest: string },
): { today: string; exam: T }[] {
  const sorted = [...exams].sort((a, b) => (a.exam_date ?? "9999").localeCompare(b.exam_date ?? "9999"));
  const found: { today: string; exam: T }[] = [];
  for (let at = Date.parse(earliest); at <= Date.parse(latest); at += 86_400_000) {
    const today = new Date(at).toISOString().slice(0, 10);
    const exam = sorted.find(({ exam_date }) => !exam_date || exam_date >= today);
    if (exam) found.push({ today, exam });
  }
  return found;
}

export function daysUntil(examDate: string | null, today: string): number | null {
  return examDate ? Math.round((Date.parse(examDate) - Date.parse(today)) / 86_400_000) : null;
}

/**
 * The one thing to do next for an exam, from what the student has done. The
 * first that applies: a mock in progress, something to practice from, missed
 * questions, today's plan, a mock that's waiting or worth taking now, a topic
 * never practiced, then the weakest topic. Null once the exam has passed.
 */
export function nextStep({ exam, today, topics, attempts, due, mocks, files }: {
  exam: { exam_date: string | null; plan: StudyPlan | null };
  /** YYYY-MM-DD */
  today: string;
  topics: readonly Pick<TopicRow, "id" | "position" | "title">[];
  attempts: readonly ProgressAttempt[];
  /** Missed questions ready to retry, and how many the first set holds. */
  due: { count: number; first: number };
  mocks: readonly Pick<MockRow, "id" | "title" | "status">[];
  files: readonly { status: string }[];
}): NextStep | null {
  const daysLeft = daysUntil(exam.exam_date, today);
  if (daysLeft !== null && daysLeft < 0) return null;

  const running = mocks.find((mock) => mock.status === "in_progress");
  if (running) {
    return { kind: "mock", mockId: running.id, title: `Finish ${running.title}`, reason: "You started it and haven’t handed it in.", action: "Resume" };
  }

  if (topics.length === 0) {
    if (files.some((file) => file.status === "ready")) {
      return { kind: "topics", title: "List what this exam covers", reason: "Practice questions are written topic by topic.", action: "Suggest topics" };
    }
    const reading = files.some((file) => file.status === "pending" || file.status === "processing");
    return reading
      ? { kind: "materials", title: "Your files are being read", reason: "Practice comes from them, so it starts once one is ready.", action: "See your files" }
      : { kind: "materials", title: "Add your course files", reason: "Practice questions come from your notes, slides and readings.", action: "Add files" };
  }

  if (due.count > 0) {
    return {
      kind: "retry",
      title: due.first === 1 ? "Retry a question you missed" : `Retry ${due.first} questions you missed`,
      reason: due.first < due.count ? `${due.count} are ready. Start with these ${due.first}.` : "It’s been at least a day, so it’s a fair test of what stuck.",
      action: "Start",
    };
  }

  const tasks = exam.plan?.days.filter((day) => day.date === today).flatMap((day) => day.items).filter((item) => !item.done) ?? [];
  if (tasks[0]) {
    return {
      kind: "plan",
      task: tasks[0],
      title: tasks[0].text,
      reason: tasks.length > 1 ? `First of ${tasks.length} things left in today’s plan.` : "It’s what’s left in today’s plan.",
      action: "Start with Polya",
    };
  }

  const waiting = mocks.find((mock) => mock.status === "ready");
  if (waiting) {
    return { kind: "mock", mockId: waiting.id, title: `Take ${waiting.title}`, reason: "It’s ready. The clock starts when you do.", action: "Open" };
  }
  if (daysLeft && daysLeft <= MOCK_DAYS && attempts.length > 0 && mocks.length === 0) {
    return {
      kind: "new_mock",
      title: "Take a timed mock exam",
      reason: `Your exam is ${daysLeft === 1 ? "tomorrow" : `in ${daysLeft} days`} and you haven’t tried one yet.`,
      action: "Set one up",
    };
  }

  const progress = progressByTopic(topics, attempts);
  const byPosition = [...topics].sort((a, b) => a.position - b.position);
  const untouched = byPosition.find((topic) => progress.get(topic.id)!.attempts === 0);
  if (untouched) {
    return { kind: "topic", topicId: untouched.id, title: `Practice ${untouched.title}`, reason: "You haven’t answered a question on it yet.", action: "Start" };
  }

  const weakest = byPosition.find((topic) => topic.id === weakestFirst(topics, progress)[0]!.id)!;
  const { status, accuracy } = progress.get(weakest.id)!;
  if (status === "solid") {
    return { kind: "mixed", title: "Keep your topics fresh", reason: "You’re getting most recent questions right in every topic.", action: "Practice" };
  }
  return {
    kind: "topic",
    topicId: weakest.id,
    title: `Practice ${weakest.title}`,
    reason: accuracy! < 0.8
      ? `Your recent score here is ${Math.round(accuracy! * 100)}%${topics.length > 1 ? ", the lowest of your topics" : ""}.`
      : "You’re doing well here. A few more new questions will show if it’s stuck.",
    action: "Start",
  };
}

/** Where a step starts from outside its exam's page. The ones that need the page open it. */
export function nextStepLink(courseId: string, examId: string, step: NextStep): { href: string; label: string } {
  const exam = `/app/courses/${courseId}/study/${examId}`;
  switch (step.kind) {
    case "mock":
      return { href: `${exam}/mock/${step.mockId}`, label: step.action };
    case "materials":
      return { href: `/app/courses/${courseId}/materials`, label: step.action };
    case "retry":
      return { href: `${exam}?review=due`, label: step.action };
    case "topic":
      return { href: `${exam}?practice=${step.topicId}`, label: step.action };
    default:
      return { href: exam, label: "Open exam" };
  }
}

type InExam<T> = T & { exam_id: string };

export interface HomeStep {
  examId: string;
  title: string;
  href: string;
}

/**
 * The next step for the soonest dated exam, for each date it could be where the
 * student is. Missed questions and plan tasks are left out: Today lists them.
 */
export function homeStep({ exams, topics, attempts, mocks, rows }: {
  exams: readonly { id: string; course_id: string; exam_date: string | null; plan: unknown }[];
  topics: readonly InExam<Pick<TopicRow, "id" | "position" | "title">>[];
  attempts: readonly InExam<ProgressAttempt>[];
  mocks: readonly InExam<Pick<MockRow, "id" | "title" | "status">>[];
  rows: readonly { examId: string; due: number; first: number }[];
}, dates: { earliest: string; latest: string }): Record<string, HomeStep> {
  const byDate: Record<string, HomeStep> = {};
  for (const { today, exam } of soonestByDate(exams.filter(({ exam_date }) => exam_date), dates)) {
    const inExam = <T,>(all: readonly InExam<T>[]) => all.filter((row) => row.exam_id === exam.id);
    const review = rows.find((row) => row.examId === exam.id);
    const step = nextStep({
      exam: { exam_date: exam.exam_date, plan: asPlan(exam.plan) },
      today,
      topics: inExam(topics),
      attempts: inExam(attempts),
      due: { count: review?.due ?? 0, first: review?.first ?? 0 },
      mocks: inExam(mocks),
      files: [],
    });
    if (!step || step.kind === "materials" || step.kind === "retry" || step.kind === "plan") continue;
    byDate[today] = { examId: exam.id, title: step.title, href: nextStepLink(exam.course_id, exam.id, step).href };
  }
  return byDate;
}

/** Tasks left from earlier days, while there's still a day to move them to. */
export function tasksToMove(exam: { exam_date: string | null; plan: StudyPlan | null }, today: string): PlanItem[] {
  const daysLeft = daysUntil(exam.exam_date, today);
  return daysLeft !== null && daysLeft <= 0 ? [] : unfinishedTasks(exam.plan, today);
}

const REFIT_LIMIT = 12;

/** Names the tasks, so the student sees what they're asking for. */
export function refitRequest(late: readonly PlanItem[]): string {
  return `I didn’t finish these from earlier in my plan. Fit them into the days I have left, or tell me which to skip:\n${
    late.slice(0, REFIT_LIMIT).map((task) => `- ${task.text.trim()}`).join("\n")}`;
}
