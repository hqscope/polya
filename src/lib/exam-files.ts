import { suggestExamFileKind } from "../../supabase/functions/_shared/study-files.ts";
import { courseMatches, courseWords } from "./course-search.ts";
import type { CourseFile, ExamFileMark } from "./study.ts";
import type { createBrowserSupabaseClient } from "./supabase/browser.ts";

export type ExamFileOption = Pick<CourseFile, "id" | "title"> & { suggestion: ExamFileMark["kind"] | null };

// A filename suggests a role, never permission to use it. Keep the course's
// ordering within each group so changing a selection doesn't move the row.
export function examFileOptions(files: CourseFile[], saved: ExamFileMark[] = []): ExamFileOption[] {
  const seen = new Set(saved.map((mark) => mark.source_id));
  const options: ExamFileOption[] = [];
  for (const file of files) {
    if (file.status !== "ready" || seen.has(file.id)) continue;
    seen.add(file.id);
    const title = file.title?.trim() || "Untitled file";
    options.push({ id: file.id, title, suggestion: suggestExamFileKind(title) });
  }
  return options.sort((a, b) => Number(Boolean(b.suggestion)) - Number(Boolean(a.suggestion)));
}

export function findExamFiles(options: ExamFileOption[], query: string) {
  const terms = courseWords(query);
  return options.filter((file) => courseMatches(terms, file.title));
}

// Recheck the current course list after refreshes. An old selection must
// never carry a removed, unready or previously marked file into the write.
export function chosenExamFiles(options: ExamFileOption[], choices: ExamFileMark[]): ExamFileMark[] {
  const available = new Set(options.map((item) => item.id));
  return choices.filter((mark) => available.delete(mark.source_id));
}

export function setExamFileKind(choices: ExamFileMark[], id: string, kind: string): ExamFileMark[] {
  const next = choices.filter((mark) => mark.source_id !== id);
  if (kind === "past_exam" || kind === "formula_sheet") next.push({ source_id: id, kind });
  return next;
}

export async function addExamFiles(
  client: ReturnType<typeof createBrowserSupabaseClient>,
  userId: string,
  examId: string,
  choices: ExamFileMark[],
): Promise<ExamFileMark[]> {
  // Retrying an interrupted response must neither duplicate a file nor
  // overwrite a different choice made from another tab.
  const { error } = await client.from("polya_exam_sources").upsert(
    choices.map(({ source_id, kind }) => ({ exam_id: examId, user_id: userId, source_id, kind })),
    { onConflict: "exam_id,source_id", ignoreDuplicates: true },
  );
  if (error) throw error;
  const { data, error: readError } = await client.from("polya_exam_sources")
    .select("source_id, kind").eq("exam_id", examId).eq("user_id", userId);
  if (readError || !data) throw readError ?? new Error("Could not check exam files");
  return data;
}

export function choicesSaved(saved: ExamFileMark[], choices: ExamFileMark[]): boolean {
  const roles = new Map(saved.map((mark) => [mark.source_id, mark.kind]));
  return choices.every((mark) => roles.get(mark.source_id) === mark.kind);
}
