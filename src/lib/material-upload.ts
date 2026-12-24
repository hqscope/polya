import {
  cleanUploadTitle,
  MAX_UPLOAD_BYTES,
  UPLOAD_TOO_LARGE_MESSAGE,
  uploadSpecFor,
} from "../../supabase/functions/_shared/upload-checks.ts";

const kinds = new Map([
  ["pdf", "pdf"],
  ["txt", "transcript_txt"],
  ["json", "transcript_json"],
  ["vtt", "transcript_vtt"],
  ["srt", "transcript_srt"],
]);

type FileInfo = Pick<File, "name" | "size" | "lastModified">;

export interface MaterialChoice<T extends FileInfo = File> {
  id: number;
  file: T;
  material: { title: string; kind: string; ext: string } | null;
  duplicate: boolean;
  included: boolean;
  message?: string;
  // Present only between an accepted storage upload and a confirmed registration.
  stored?: string;
}

export type SelectedMaterial<T extends FileInfo = File> = MaterialChoice<T> & {
  material: NonNullable<MaterialChoice<T>["material"]>;
};

export function selectedMaterial<T extends FileInfo>(row: MaterialChoice<T>): row is SelectedMaterial<T> {
  return row.material !== null && row.included;
}

// A name, size and modification time are a hint, not proof of identical bytes.
// The student can include either or both. No file contents are read here.
export function reviewMaterials<T extends FileInfo>(files: readonly T[], isPhoto: (file: T) => boolean): MaterialChoice<T>[] {
  const seen = new Set<string>();
  return files.map((file, id) => {
    const row = { file, id, duplicate: false, included: false, material: null };
    const dot = file.name.lastIndexOf(".");
    const ext = dot < 0 ? "" : file.name.slice(dot + 1).toLowerCase();
    const kind = kinds.get(ext) ?? (isPhoto(file) ? "image" : null);
    const spec = uploadSpecFor(kind);
    if (!spec) return { ...row, message: "Choose a PDF, photo or transcript." };
    if (file.size === 0) return { ...row, message: "This file is empty." };
    if (kind !== "image" && file.size > MAX_UPLOAD_BYTES) return { ...row, message: UPLOAD_TOO_LARGE_MESSAGE };

    const title = cleanUploadTitle(dot < 0 ? file.name : file.name.slice(0, dot));
    if (!title) return { ...row, message: "Give this file a name before adding it." };
    const key = JSON.stringify([file.name, file.size, file.lastModified]);
    const duplicate = seen.has(key);
    seen.add(key);
    return {
      id, file, duplicate, included: !duplicate,
      material: { title, kind: spec.sourceKind, ext: spec.ext },
    };
  });
}

// Match the 30 × 1024² byte limit used by the document bucket. For photos
// the displayed size is always the original, before JPEG conversion.
export function uploadSize(bytes: number): string {
  const mb = bytes / 1_048_576;
  if (mb >= 1) return `${Number(mb.toFixed(1))} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return bytes === 1 ? "1 byte" : `${bytes} bytes`;
}
