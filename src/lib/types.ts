// Shared client-side view types for polya edge-function responses.

export interface ImportProgress {
  total: number;
  queued: number;
  fetching: number;
  parsing: number;
  embedding: number;
  ready: number;
  failed: number;
  skipped: number;
  needs_ocr: number;
  /** Unfinished files Polya is holding off on for a while. */
  waiting?: number;
}

export interface CanvasConnection {
  id: string;
  base_url: string;
  canvas_user_name: string | null;
  status: "active" | "invalid";
}

export interface CanvasCourseOption {
  canvas_course_id: string;
  name: string;
  code: string;
  term_name: string | null;
}

// One course started by an import (polya-import `start` response).
export interface StartedCourse {
  course_id: string;
  canvas_course_id: string;
  name: string;
  source_count: number;
  queued: number;
  refreshed: number;
}

// Progress for a single importing course (polya-import `status_all`).
export interface ImportCourseStatus {
  course_id: string;
  name: string;
  progress: ImportProgress;
}

export interface StatusAllResponse {
  courses: ImportCourseStatus[];
  worker_alive: boolean;
}

// Count of sources still moving through the pump (queued/fetching/parsing/embedding).
export function importPending(progress: ImportProgress): number {
  return progress.queued + progress.fetching + progress.parsing + progress.embedding;
}

/** Nothing is being read right now: every unfinished file is waiting, or no worker is on them. */
export function importPaused(status: StatusAllResponse): boolean {
  return !status.worker_alive ||
    status.courses.every(({ progress }) => progress.waiting && progress.waiting >= importPending(progress));
}
