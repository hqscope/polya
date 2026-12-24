import { useId } from "react";
import { Timer } from "lucide-react";

import { mockPace, REVIEW_MINUTES, type ReviewMinutes } from "@/lib/mock-pace";

export interface PaceSettings {
  open: boolean;
  reserve: ReviewMinutes;
}

interface Props {
  leftMs: number;
  unfinished: number;
  settings: PaceSettings;
  onChange: (next: PaceSettings) => void;
  planning?: boolean;
}

export default function MockPace({ leftMs, unfinished, settings, onChange, planning }: Props) {
  const id = useId();
  const { open, reserve } = settings;
  const estimate = mockPace(leftMs, unfinished, reserve);
  if (!estimate) return null;

  return (
    <div className={open ? "rounded-[10px] border border-line-soft bg-rail px-3.5 py-2" : "self-start"}>
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => onChange({ open: !open, reserve })}
          className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 text-[12.5px] font-medium text-accent-ink hover:underline"
        >
          <Timer size={15} aria-hidden />
          {open ? "Hide pace" : planning ? "Plan your pace" : "Show pace"}
        </button>
        {open ? (
          <label className="flex min-h-9 items-center gap-2 text-[12.5px] text-ink2">
            Save for review
            <select
              className="min-h-8 cursor-pointer rounded-md border border-line bg-surface px-2 text-ink"
              value={reserve}
              onChange={(event) => {
                const choice = REVIEW_MINUTES.find((minutes) => String(minutes) === event.target.value);
                if (choice !== undefined) onChange({ open, reserve: choice });
              }}
            >
              {REVIEW_MINUTES.map((minutes) => (
                <option key={minutes} value={minutes} disabled={minutes !== reserve && minutes * 60_000 >= leftMs}>
                  {minutes ? `${minutes} min` : "None"}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
      <div id={id} hidden={!open} aria-live="off" className="py-1 text-[13px] leading-relaxed tabular-nums">
        <p className="m-0 font-medium">{estimate}</p>
        {planning ? (
          <p className="mt-1 mb-0 text-[12.5px] text-ink2">
            The estimate splits your time across unfinished questions. Setting time aside won’t change when the exam ends.
          </p>
        ) : null}
      </div>
    </div>
  );
}
