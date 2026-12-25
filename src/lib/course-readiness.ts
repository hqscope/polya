import { statusGroup, type MaterialStatus } from "./materials.ts";

export type Readiness = { ready: number; working: number; attention: number };

type CountRow = { course_id: string; ready: number; in_progress: number; total: number };

// The security-invoker view returns one row per course with sources. A missing
// row means empty only when the complete result was successfully retrieved.
export function courseReadiness(
  result: { data: CountRow[] | null; error: unknown; count?: number | null },
) {
  const rows = new Map<string, Readiness | null>();
  const complete = !result.error && result.data && (result.count == null || result.data.length === result.count);
  for (const row of result.error ? [] : result.data ?? []) {
    const { course_id, ready, in_progress: working, total } = row;
    const valid = !rows.has(course_id) && [ready, working, total].every((n) => Number.isSafeInteger(n) && n >= 0)
      && ready <= total;
    // A ready file whose new copy is being read is in both.
    rows.set(course_id, valid ? { ready, working, attention: Math.max(0, total - ready - working) } : null);
  }
  return (courseId: string): Readiness | null => {
    if (rows.has(courseId)) return rows.get(courseId) ?? null;
    return complete ? { ready: 0, working: 0, attention: 0 } : null;
  };
}

export function initialMaterialStatus(status: string | string[] | undefined): MaterialStatus {
  return status === "ready" || status === "working" || status === "attention" ? status : "all";
}

// An import can finish between clicking a count and loading Materials or
// during a search. Keep the current search and drop only a stale status.
export function availableMaterialStatus(
  status: MaterialStatus,
  sources: readonly { status: string }[],
): MaterialStatus {
  if (status === "saved" || status === "all") return status;
  return sources.some((source) => statusGroup(source.status) === status) ? status : "all";
}
