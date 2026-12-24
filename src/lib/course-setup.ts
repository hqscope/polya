import { courseHint, matchesSchool, type CourseHint } from "./course-handoff.ts";
import { courseMatches, courseWords } from "./course-search.ts";
import type { CanvasConnection, CanvasCourseOption, StartedCourse } from "./types.ts";

// polya-import caps one request at 20. The picker must never silently drop the rest.
export const COURSE_BATCH_SIZE = 20;

export type SetupMethod = "canvas" | "extension" | "website" | "files" | null;

export function setupMethod(value: string | string[] | undefined, hint: CourseHint | null): SetupMethod {
  // An incoming Canvas link only chooses a school and course, never a connection method.
  if (hint) return null;
  return value === "canvas" || value === "extension" || value === "website" || value === "files" ? value : null;
}

/** Website, files-only and demo courses use a prefixed id and have nothing in
 * Canvas to check again. */
export function isCanvasCourse(canvasCourseId: string): boolean {
  return canvasCourseId !== "" && !/^(?:site:|files:|fixture-)/.test(canvasCourseId);
}

export interface LibraryCourse {
  id: string;
  canvas_course_id: string;
  connection_id: string | null;
  import_status: string;
}

export function schoolName(connection: CanvasConnection): string {
  try {
    return new URL(connection.base_url).hostname;
  } catch {
    return "Saved Canvas";
  }
}

export function savedSchools(connections: CanvasConnection[], hint: CourseHint | null) {
  return connections.filter((connection) => connection.status === "active"
    && (!hint || matchesSchool(connection.base_url, hint)));
}

// User + Canvas course ID is unique in the current schema, including across
// schools. Never import over another school or link to it from this picker.
export function libraryDestination(course: LibraryCourse, connectionId: string): string | null {
  if (!course.connection_id || course.connection_id !== connectionId) return null;
  return `/app/courses/${course.id}${course.import_status === "failed" ? "/materials" : ""}`;
}

export function uniqueCourses(courses: CanvasCourseOption[]) {
  return [...new Map(courses.map((course) => [course.canvas_course_id, course])).values()];
}

export type CourseSearch =
  | { kind: "text"; value: string }
  | { kind: "course"; value: string; id: string }
  | { kind: "school" | "invalid"; value: "" };

// A pasted link is only an exact filter over the active list. Never navigate
// to it or keep assignment paths, query strings or fragments in component state.
export function courseSearch(input: string, school: string): CourseSearch {
  const value = input.trim();
  if (/^#\d*$/.test(value)) return { kind: "course", value, id: value.slice(1) };
  if (!value.includes("://") && !value.includes("/courses/") && !value.startsWith("//")) {
    return { kind: "text", value: input };
  }

  const invalid = { kind: "invalid", value: "" } as const;
  if (/[\s\\]/.test(value)) return invalid;
  const match = /^https:\/\/([a-z0-9.-]+)(?::443)?\/courses\/(\d+)(?=\/|[?#]|$)/i.exec(value);
  if (!match) return invalid;
  const hint = courseHint({ canvasHost: match[1], canvasCourseId: match[2] });
  if (!hint) return invalid;
  // URL normalization must not lead to a different course via dot segments.
  try {
    const url = new URL(value);
    if (url.pathname.split("/")[2] !== hint.canvasCourseId || !url.pathname.startsWith("/courses/")) return invalid;
  } catch {
    return invalid;
  }
  if (!matchesSchool(school, hint)) return { kind: "school", value: "" };
  return { kind: "course", value: "#" + hint.canvasCourseId, id: hint.canvasCourseId };
}

export function matchingCourses(courses: CanvasCourseOption[], search: CourseSearch, term: string) {
  if (search.kind === "course") return courses.filter((course) => course.canvas_course_id === search.id);
  if (search.kind !== "text") return [];
  const words = courseWords(search.value);
  return courses.filter((course) => (!term || course.term_name === term) &&
    courseMatches(words, course.name, course.code, course.term_name));
}

/** Only offer newly received courses and real transitions into importing.
 * A website, a failed import or a course that was already importing is not
 * evidence of a handoff from the extension. A hint also needs the right ID.
 * The caller must still verify the school before offering direct shortcuts. */
export function extensionArrivals(
  baseline: LibraryCourse[],
  current: LibraryCourse[],
  hint: CourseHint | null,
): LibraryCourse[] {
  const previous = new Map(baseline.map((row) => [row.id, row.import_status]));
  return current.filter((row) => {
    if (!/^[1-9]\d{0,19}$/.test(row.canvas_course_id)) return false;
    if (hint && row.canvas_course_id !== hint.canvasCourseId) return false;
    if (row.import_status !== "importing" && row.import_status !== "complete") return false;
    return !previous.has(row.id) || (previous.get(row.id) !== "importing" && row.import_status === "importing");
  });
}

export function selectedCourses(courses: CanvasCourseOption[], selected: Set<string>, library: Map<string, LibraryCourse>) {
  return courses.map((course) => course.canvas_course_id).filter((id) => selected.has(id) && !library.has(id));
}

// An import can partially succeed. Keep unstarted choices in the picker, and
// ignore unrelated/duplicate rows instead of opening one as a result.
export function importOutcome(
  requested: string[],
  started: StartedCourse[],
  connectionId: string,
) {
  const completed = new Map<string, LibraryCourse>();
  for (const item of started) {
    if (!requested.includes(item.canvas_course_id) || !item.course_id) continue;
    completed.set(item.canvas_course_id, {
      id: item.course_id,
      canvas_course_id: item.canvas_course_id,
      connection_id: connectionId,
      import_status: "importing",
    });
  }
  return {
    added: [...completed.values()],
    remaining: requested.filter((id) => !completed.has(id)),
  };
}
