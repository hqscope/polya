import { POLYA_TEXT_HREF, POLYA_TEXT_NUMBER_DISPLAY } from "@/lib/text-polya";

/**
 * "Text Polya" with the number beside it. The button opens Messages on an iPhone or a Mac;
 * the number is there for everyone reading on another computer.
 */
export function TextPolyaButton({ compact = false }: { compact?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <a
        href={POLYA_TEXT_HREF}
        className={
          compact
            ? "button-secondary h-8 rounded-[7px] px-[13px] text-[12.5px]"
            : "button-primary"
        }
      >
        Text Polya
      </a>
      <span
        className={`font-mono text-ink2 ${compact ? "text-[12px]" : "text-[13.5px]"}`}
      >
        {POLYA_TEXT_NUMBER_DISPLAY}
      </span>
    </div>
  );
}

/** The card at the bottom of the course list. */
export default function TextPolyaCard() {
  return (
    <div className="flex flex-col gap-3 rounded-[10px] border border-line bg-surface p-5 sm:flex-row sm:items-center sm:gap-6">
      <div className="flex flex-1 flex-col gap-1">
        <h2 className="text-[15px] tracking-[-0.015em]">Polya on your phone</h2>
        <p className="m-0 text-[12.5px] leading-[1.6] text-pretty text-ink2">
          Text Polya from your iPhone to ask about your courses, hear before
          something&apos;s due, and plan big assignments in small steps. Your
          first text sends you a link to connect this account.
        </p>
      </div>
      <TextPolyaButton compact />
    </div>
  );
}
