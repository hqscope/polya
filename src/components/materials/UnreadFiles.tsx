"use client";

import { useEffect, useState } from "react";

import { invokeFunction } from "@/lib/functions";

interface UnreadCanvasFiles {
  total: number;
  /** Pictures from the course's Files that aren't named one by one. */
  pictures: number;
  files: { id: string; title: string; module_name: string | null; url: string }[];
}

// Asked once per course while the tab is open: each answer reads the course's
// file list from Canvas.
const answers = new Map<string, Promise<UnreadCanvasFiles>>();

function unreadFiles(courseId: string): Promise<UnreadCanvasFiles> {
  let answer = answers.get(courseId);
  if (!answer) {
    answer = invokeFunction<UnreadCanvasFiles>("polya-import", { action: "unread_files", course_id: courseId });
    answers.set(courseId, answer);
    answer.catch(() => answers.delete(courseId));
  }
  return answer;
}

export default function UnreadFiles({ courseId }: { courseId: string }) {
  const [found, setFound] = useState<UnreadCanvasFiles | "error" | null>(null);

  useEffect(() => {
    let live = true;
    unreadFiles(courseId).then(
      (answer) => { if (live) setFound(answer); },
      () => { if (live) setFound("error"); },
    );
    return () => { live = false; };
  }, [courseId]);

  if (!found) return null;
  if (found === "error") {
    return <p className="m-0 text-[12.5px] text-ink2">Polya couldn’t check Canvas for files it can’t read yet.</p>;
  }
  const { total, pictures, files } = found;
  const pictureNote = `${pictures} picture${pictures === 1 ? "" : "s"} in the course’s files`;
  if (!total) {
    return pictures ? <p className="m-0 text-[12.5px] text-ink2">Not read from Canvas: {pictureNote}.</p> : null;
  }
  return (
    <details className="rounded-xl border border-line bg-surface">
      <summary className="min-h-11 cursor-pointer px-4 py-3 text-[13.5px] font-semibold">
        Polya can’t read {total} Canvas file{total === 1 ? "" : "s"} yet
      </summary>
      <div className="flex flex-col gap-2 border-t border-line-soft px-4 py-3 text-[12.5px] text-ink2">
        <p className="m-0">
          For a Word or PowerPoint file, open it in Canvas, download it, then <a href="#add-materials">add it here</a>.
          {pictures ? ` ${pictureNote} also ${pictures === 1 ? "isn’t" : "aren’t"} read.` : ""}
        </p>
        <ul className="m-0 max-h-72 list-none overflow-y-auto p-0">
          {files.map((file) => (
            <li key={file.id} className="border-t border-line-soft first:border-0">
              <a href={file.url} target="_blank" rel="noreferrer noopener" className="flex min-h-11 flex-col justify-center py-1.5 [overflow-wrap:anywhere]">
                <bdi className="font-medium">{file.title}</bdi>
                {file.module_name ? <span className="text-ink2">{file.module_name}</span> : null}
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </li>
          ))}
        </ul>
        {total > files.length ? <p className="m-0">And {total - files.length} more.</p> : null}
      </div>
    </details>
  );
}
