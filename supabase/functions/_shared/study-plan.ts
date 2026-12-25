// An exam's study plan. On its own so a page that lists plans doesn't load the whole coach.

export interface PlanItem {
  id: string;
  topic_id: string | null;
  text: string;
  done: boolean;
}

export interface PlanDay {
  /** YYYY-MM-DD */
  date: string;
  focus: string;
  items: PlanItem[];
}

export interface StudyPlan {
  days: PlanDay[];
  note: string;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isString = (value: unknown): value is string => typeof value === "string";
const cap = (value: string, max: number) => (value.length <= max ? value : value.slice(0, max));

export function asPlan(value: unknown): StudyPlan | null {
  if (!isObject(value) || !Array.isArray(value.days)) return null;
  const days: PlanDay[] = [];
  for (const day of value.days) {
    if (!isObject(day) || !isString(day.date) || !isString(day.focus) || !Array.isArray(day.items)) return null;
    const items: PlanItem[] = [];
    for (const item of day.items) {
      if (!isObject(item) || !isString(item.id) || !isString(item.text)) return null;
      items.push({
        id: item.id,
        topic_id: isString(item.topic_id) ? item.topic_id : null,
        text: cap(item.text, 300),
        done: item.done === true,
      });
    }
    days.push({ date: day.date, focus: cap(day.focus, 200), items });
  }
  return { days, note: isString(value.note) ? cap(value.note, 600) : "" };
}

/** Unfinished tasks from days before `today`, unless a later day repeats or finishes them. */
export function unfinishedTasks(plan: StudyPlan | null, today: string): PlanItem[] {
  const days = plan?.days ?? [];
  const key = (task: PlanItem) => task.text.trim().toLowerCase();
  const planned = new Set(days.filter((day) => day.date >= today).flatMap((day) => day.items.map(key)));
  const late = new Map<string, PlanItem>();
  for (const day of days) {
    if (day.date >= today) continue;
    for (const task of day.items) {
      if (task.done) late.delete(key(task));
      else if (!planned.has(key(task))) late.set(key(task), task);
    }
  }
  return [...late.values()];
}
