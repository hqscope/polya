import { isAnswerKeyLike } from "./content-roles.ts";

interface AccessFields {
  status: string;
  title: string;
  module_name?: string | null;
  folder_path?: string | null;
  content_role: string;
}

export function allowsKeys(mode: string | null | undefined): boolean {
  return mode === "open" || mode === "review";
}

// The library and the chat handoff use the same check, including older imports
// where a file was named as a key but still tagged as ordinary material.
export function canReadMaterial(source: AccessFields, mode: string | null | undefined): boolean {
  if (source.status !== "ready") return false;
  if (!["material", "syllabus", "assignment", "solution_key"].includes(source.content_role)) return false;
  return allowsKeys(mode) || (
    source.content_role !== "solution_key" &&
    !isAnswerKeyLike({ title: source.title, moduleName: source.module_name, folderPath: source.folder_path })
  );
}
