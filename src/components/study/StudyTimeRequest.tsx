"use client";

import { ChevronDown } from "lucide-react";
import { useState } from "react";

import { STUDY_WINDOWS, studyTimeRequest, type SessionMinutes, type StudyWindow } from "@/lib/study-session";

type Copy = { text: string; status: "copying" | "copied" | "manual" };

export default function StudyTimeRequest({ minutes }: { minutes: SessionMinutes }) {
  const [hours, setHours] = useState<StudyWindow>(STUDY_WINDOWS[0]);
  const [copy, setCopy] = useState<Copy | null>(null);
  const text = studyTimeRequest(minutes, hours);
  const busy = copy?.status === "copying";
  const status = copy?.text === text ? copy.status : null;

  async function copyRequest() {
    if (busy) return;
    setCopy({ text, status: "copying" });
    try {
      await navigator.clipboard.writeText(text);
      setCopy({ text, status: "copied" });
    } catch {
      setCopy({ text, status: "manual" });
    }
  }

  return (
    <details className="group/focus">
      <summary className="flex min-h-10 cursor-pointer list-none items-center gap-1 font-semibold text-accent-ink hover:underline">
        Find time with Perch <span className="font-normal text-ink2">(private beta)</span>
        <ChevronDown size={14} aria-hidden className="group-open/focus:rotate-180" />
      </summary>
      <div className="flex min-w-0 flex-col gap-2 pb-1 text-[12.5px]">
        <p className="m-0 leading-relaxed text-ink2">
          For people already in the Perch beta. You can{" "}
          <a href="https://perch.canvascope.org" target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
            className="font-semibold text-accent-ink underline">ask to join<span className="sr-only"> in a new tab</span></a>.
          Without it, use “Find a time to study together” above.
        </p>
        <div role="group" aria-label="Preferred study hours"
          className="grid grid-cols-2 gap-1 rounded-lg border border-line-soft bg-surface p-1">
          {STUDY_WINDOWS.map((option) => (
            <button type="button" key={option} aria-pressed={hours === option} onClick={() => setHours(option)}
              className={`min-h-10 cursor-pointer rounded-md px-1 py-1 font-semibold motion-safe:transition-colors ${
                hours === option ? "bg-accent-soft text-accent-ink" : "text-ink2 hover:bg-rail hover:text-ink"
              }`}>
              {option}
            </button>
          ))}
        </div>
        <textarea readOnly aria-label="Study time request" value={text} rows={4}
          autoComplete="off" spellCheck={false}
          onFocus={({ currentTarget }) => {
            // Select after WebKit places the caret on keyboard focus.
            requestAnimationFrame(() => {
              if (document.activeElement === currentTarget) currentTarget.select();
            });
          }}
          className="field-sizing-content w-full min-w-0 rounded-lg border border-line bg-surface p-2 leading-relaxed" />
        <button type="button" aria-disabled={busy} onClick={copyRequest}
          className="button-secondary min-h-10 cursor-pointer self-start px-2.5 text-[12.5px] aria-disabled:opacity-60">
          Copy time request
        </button>
        <p role="status" className="m-0 leading-relaxed text-ink2">
          {busy ? "Copying…" : status === "manual" ? "Copying was blocked. Select the request above and copy it yourself." :
            status === "copied" ? "Copied. Paste it into a private Perch chat to find times." :
            "Paste this into a private Perch chat to check your connected Google calendars."}
        </p>
      </div>
    </details>
  );
}
