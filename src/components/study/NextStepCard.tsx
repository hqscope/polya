import type { ReactNode } from "react";

/** The one thing to do next, why, and its button. */
export default function NextStepCard({ title, reason, note, className = "", children }: {
  title: string;
  reason: string;
  /** Which exam it's for, where that isn't already on screen. */
  note?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section aria-label="Next step" className={`flex flex-wrap items-center gap-x-4 gap-y-2.5 ${className}`}>
      <div className="min-w-0 flex-1 basis-52">
        {note ? <p className="m-0 mb-0.5 text-[12px] font-medium wrap-anywhere text-ink2">{note}</p> : null}
        <h3 className="line-clamp-3 text-[15px] leading-snug wrap-anywhere">{title}</h3>
        <p className="m-0 mt-0.5 text-[12.5px] leading-normal text-ink2">{reason}</p>
      </div>
      <div className="flex shrink-0 items-center gap-1">{children}</div>
    </section>
  );
}
