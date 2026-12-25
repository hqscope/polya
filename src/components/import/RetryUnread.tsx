"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { AI_BUSY_POLYA_IMPORT_DETAIL } from "@/lib/ai-busy";
import { FunctionError, invokeFunction } from "@/lib/functions";
import { announceImportStarted } from "@/lib/import-events";
import { userMessage } from "@/lib/user-message";

// "Try again" for materials Polya couldn't read. Puts them back in line; the
// imports indicator shows progress and refreshes the page when they're done.
export default function RetryUnread({ courseId, count }: { courseId: string; count: number }) {
  const router = useRouter();
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function retry() {
    setRetrying(true);
    setError(null);
    try {
      await invokeFunction("polya-import", { action: "retry_failed", course_id: courseId });
      announceImportStarted();
      router.refresh();
    } catch (err) {
      console.error("[polya] import retry failed:", err);
      setError(err instanceof FunctionError && err.code === "busy" ? AI_BUSY_POLYA_IMPORT_DETAIL : userMessage(err));
    }
    setRetrying(false);
  }

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line-soft bg-rail px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <p className="m-0 min-w-0 flex-1 basis-52 text-[13px] text-ink2">
          Polya couldn&apos;t read {count === 1 ? "1 item" : `${count} items`} in this course.
        </p>
        <button type="button" onClick={() => void retry()} disabled={retrying}
          className="button-secondary min-h-10 shrink-0 cursor-pointer text-[13px] disabled:opacity-60">
          {retrying ? "Starting…" : "Try again"}
        </button>
      </div>
      {error ? <p role="status" className="m-0 text-[12.5px] text-amber">{error}</p> : null}
    </div>
  );
}
