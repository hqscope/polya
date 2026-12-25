import MathText from "@/components/MathText";
import type { WriteStage } from "@/lib/shared-write";
import { fileSource } from "@/lib/sources";
import type { TutorSource } from "@/lib/sse";
import type { TopicRow } from "@/lib/study";

const DOING: Record<WriteStage, string> = {
  reading: "Finding this topic in your course…",
  writing: "Writing a question…",
  checking: "Solving it a second time to check the answer…",
};

/** While the first question is written: what's happening, and a way to warm up with it. */
export default function WritingWait({ topic, stage, readings, onOpen }: {
  topic: TopicRow;
  stage: WriteStage;
  readings: readonly { id: string; title: string }[];
  onOpen: (source: TutorSource) => void;
}) {
  const files = readings.filter((file) => topic.source_ids.includes(file.id)).slice(0, 3);
  return (
    <section aria-label="Your next question" className="card overflow-hidden">
      <div className="flex items-center gap-3 border-b border-line-soft bg-rail px-4 py-3.5">
        <span className="flex gap-1" aria-hidden>
          <span className="h-1.5 w-1.5 animate-dot-pulse rounded-full bg-accent" />
          <span className="h-1.5 w-1.5 animate-dot-pulse rounded-full bg-accent [animation-delay:150ms]" />
          <span className="h-1.5 w-1.5 animate-dot-pulse rounded-full bg-accent [animation-delay:300ms]" />
        </span>
        <span role="status" className="text-[13px] font-medium">{DOING[stage]}</span>
      </div>
      <div className="flex flex-col gap-3 px-4 py-4 text-[13px] leading-relaxed text-ink2">
        <p className="m-0">It opens here once it’s checked. Meanwhile, see what you can recall.</p>
        <p className="m-0 text-[14.5px] text-ink">What do you remember about <strong>{topic.title}</strong>? Say it out loud or jot it down.</p>
        {topic.key_formulas.length > 0 ? (
          <details>
            <summary className="min-h-9 cursor-pointer content-center font-semibold text-accent-ink">Compare with the key formulas</summary>
            <ul className="m-0 flex list-none flex-col gap-1.5 p-0 pt-1 text-ink">
              {topic.key_formulas.map((tex) => <li key={tex}><MathText text={`\\(${tex}\\)`} /></li>)}
            </ul>
          </details>
        ) : null}
        {files.length > 0 ? (
          <div className="flex flex-wrap items-center gap-x-3">
            <span>Look back at</span>
            {files.map((file) => (
              <button key={file.id} type="button" onClick={() => onOpen(fileSource(file.id, file.title))}
                className="min-h-9 cursor-pointer text-left font-semibold wrap-anywhere text-accent-ink hover:underline">
                {file.title}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </section>
  );
}
