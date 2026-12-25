"use client";

import { ChevronDown } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { saveInOrder } from "@/lib/save-in-order";
import { createBrowserSupabaseClient } from "@/lib/supabase/browser";

// `polya.policy.saveFailed`
const SAVE_FAILED = "Couldn't save. Try again.";

type Mode = "open" | "guided" | "practice" | "review";

const MODES: Array<{ mode: Mode; label: string; blurb: string }> = [
  { mode: "open", label: "Open", blurb: "Full answers when you ask. Best for reading up." },
  {
    mode: "guided",
    label: "Guided",
    blurb: "Hints and steps first; the full solution waits until you've had a go.",
  },
  {
    mode: "practice",
    label: "Practice",
    blurb: "You answer first. Polya doesn't reveal anything until you do.",
  },
  {
    mode: "review",
    label: "Review",
    blurb: "For after a deadline: full worked solutions and what to practice next.",
  },
];

interface Settings {
  mode: Mode;
  note: string;
}

interface Props {
  courseId: string;
  initialMode: Mode;
  initialNote: string | null;
}

// The student's own per-course study mode. Writes polya_course_policies under
// the student's RLS (own rows). Only the student sets it.
export default function PolicyPanel({ courseId, initialMode, initialNote }: Props) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>(initialMode);
  const [note, setNote] = useState(initialNote ?? "");
  const [saved, setSaved] = useState<Settings>({ mode: initialMode, note: initialNote ?? "" });
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [changed, setChanged] = useState(false);
  const panel = useRef<HTMLDetailsElement>(null);
  const current = MODES.find((option) => option.mode === mode)!;

  // The study mode label at the top of a course links straight here.
  useEffect(() => {
    function reveal() {
      if (window.location.hash !== "#study-mode" || !panel.current) return;
      panel.current.open = true;
      panel.current.scrollIntoView();
    }
    reveal();
    window.addEventListener("hashchange", reveal);
    return () => window.removeEventListener("hashchange", reveal);
  }, []);

  // The note last sent, so leaving the box unchanged saves nothing.
  const sentNote = useRef(saved.note);

  // One save at a time, newest last: leaving the note box by clicking a mode
  // saves twice, and the older mode must not land second.
  const [saves] = useState(() =>
    saveInOrder<Settings>(saved, async (next) => {
      try {
        const supabase = createBrowserSupabaseClient();
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (!user) return false;
        const { error } = await supabase.from("polya_course_policies").upsert(
          {
            course_id: courseId,
            user_id: user.id,
            mode: next.mode,
            instructor_note: next.note.trim() || null,
          },
          { onConflict: "course_id" },
        );
        if (error) throw error;
      } catch (err) {
        console.error("[polya] study mode save failed:", err);
        return false;
      }
      setSaved(next);
      return true;
    }),
  );

  // A failed save puts the mode back to the last one that stuck (the note keeps
  // what was typed, so it isn't lost) and says so.
  async function save(next: Settings) {
    sentNote.current = next.note;
    setSaving(true);
    setChanged(true);
    setSaveFailed(false);
    const result = await saves.save(next);
    if (result === null) return; // A newer save is on its way.
    if (!result) {
      sentNote.current = saves.saved().note;
      setMode(saves.saved().mode);
      setSaveFailed(true);
    } else if (next.mode !== saved.mode) {
      // The rest of the page follows the mode too.
      router.refresh();
    }
    setSaving(false);
  }

  return (
    <details ref={panel} id="study-mode" className="group scroll-mt-5 border-t border-line"
      onToggle={(event) => {
        // The label only reopens this if the address changes, so folding it takes the address back.
        if (event.currentTarget.open || window.location.hash !== "#study-mode") return;
        window.history.replaceState(null, "", window.location.pathname + window.location.search);
      }}>
      <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 py-3 [&::-webkit-details-marker]:hidden">
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-[14px] font-semibold">Study mode: {current.label}</span>
          <span className="text-[12.5px] leading-normal text-ink2">{current.blurb}</span>
        </span>
        <ChevronDown size={16} aria-hidden className="shrink-0 text-ink2 group-open:rotate-180" />
      </summary>
      <div className="flex flex-col gap-3.5 pb-2">
        <div className="flex items-baseline justify-between gap-3">
          <p className="m-0 text-[13px] text-ink2">How much should Polya help in this course?</p>
          <span role="status" className={`shrink-0 text-[12px] font-semibold ${saveFailed ? "text-amber" : "text-ink2"}`}>
            {saving ? "Saving…" : saveFailed ? SAVE_FAILED : changed && saved.mode === mode && saved.note === note ? "Saved" : null}
          </span>
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          {MODES.map((option) => {
            const selected = mode === option.mode;
            return (
              <button
                key={option.mode}
                type="button"
                aria-pressed={selected}
                onClick={() => {
                  setMode(option.mode);
                  void save({ mode: option.mode, note });
                }}
                className={`flex cursor-pointer flex-col gap-1 rounded-[9px] border px-[13px] py-3 text-left ${
                  selected
                    ? "border-accent bg-accent-soft"
                    : "border-line bg-surface hover:border-ink3"
                }`}
              >
                <span className="flex items-center gap-[7px]">
                  <span
                    className={`h-[11px] w-[11px] rounded-full ${
                      selected
                        ? "border-[3.5px] border-accent"
                        : "border-[1.5px] border-line"
                    }`}
                  />
                  <span className="text-[13px] font-[650]">{option.label}</span>
                </span>
                <span className="text-[11.5px] leading-[1.55] text-ink2">
                  {option.blurb}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="policy-tutor-note" className="text-[12.5px] font-semibold">
            Note for Polya (optional)
          </label>
          <textarea
            id="policy-tutor-note"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            onBlur={() => {
              if (sentNote.current !== note) void save({ mode, note });
            }}
            rows={2}
            placeholder="e.g. On this unit, use the substitution method from Lecture 8."
            className="w-full resize-none rounded-lg border border-line bg-surface px-3 py-[9px] text-[12.5px] leading-relaxed shadow-card outline-none placeholder:text-ink3 focus:border-accent"
          />
        </div>
      </div>
    </details>
  );
}
