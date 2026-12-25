"use client";

import { useId, useRef, useState } from "react";

import { sendFeedback } from "@/lib/feedback";
import { againPrompt } from "@/lib/answer-check";

const choice = "min-h-9 cursor-pointer rounded-md border border-line bg-surface px-2.5 text-[12.5px] font-semibold text-ink2 hover:border-accent hover:text-accent-ink disabled:cursor-default disabled:opacity-50";

/** What to do about a reply that looks wrong: check it, ask again, or report it. */
export default function AnswerCheck({ text, latest, busy, onSource, onAsk }: {
  text: string;
  /** The newest reply, so asking again needs no reminder of which one. */
  latest: boolean;
  busy: boolean;
  /** Opens the first source this reply cites; left out when it cites none. */
  onSource?: () => void;
  onAsk: (question: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "failed">("idle");
  const toggle = useRef<HTMLButtonElement>(null);
  const panel = useId();

  function close() {
    setOpen(false);
    toggle.current?.focus({ preventScroll: true });
  }

  async function send(event: React.FormEvent) {
    event.preventDefault();
    if (!note.trim() || status === "sending") return;
    setStatus("sending");
    const sent = await sendFeedback("problem", note.trim()).catch(() => false);
    setStatus(sent ? "sent" : "failed");
    if (sent) setNote("");
  }

  return (
    <div className="contents text-xs">
      <button ref={toggle} type="button" aria-expanded={open} aria-controls={panel} onClick={() => setOpen(!open)}
        className="min-h-8 cursor-pointer rounded-md px-1.5 text-xs font-medium text-ink2 hover:bg-rail aria-expanded:text-accent-ink">
        Something off?
      </button>
      <div id={panel} hidden={!open} className="basis-full pt-1"
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.stopPropagation();
          close();
        }}>
        <div className="flex flex-col gap-3 rounded-[10px] border border-line bg-rail p-3 text-[12.5px] leading-relaxed text-ink2">
          <p className="m-0">Polya can be wrong. {onSource ? "Compare this reply with your course first." : "This reply cites nothing from your course, so check it against your notes."}</p>
          <div className="flex flex-wrap gap-2">
            {onSource ? <button type="button" className={choice} onClick={onSource}>Check the source</button> : null}
            <button type="button" className={choice} disabled={busy} onClick={() => { close(); onAsk(againPrompt(text, latest)); }}>
              Explain it another way
            </button>
          </div>
          {status === "sent" ? (
            <p role="status" className="m-0 font-medium text-accent-ink">Thanks. The Polya team has your note.</p>
          ) : (
            <form onSubmit={(event) => void send(event)} className="flex flex-col gap-2 border-t border-line pt-3">
              <label className="flex flex-col gap-1.5 font-semibold">
                Tell the Polya team what’s wrong
                <textarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} maxLength={2000}
                  placeholder="For example: the sign in step 2 is flipped"
                  className="w-full resize-y rounded-lg border border-line bg-surface px-3 py-2 text-base font-normal text-ink outline-none placeholder:text-ink3 focus:border-accent sm:text-[13px]" />
              </label>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <button type="submit" disabled={!note.trim() || status === "sending"} className={choice}>
                  {status === "sending" ? "Sending…" : "Send note"}
                </button>
                <span className="text-[12px]">Only your note is sent, not this reply, so say what it was about.</span>
              </div>
              {status === "failed" ? <p role="alert" className="m-0 text-amber">Your note didn’t send. Try again in a moment.</p> : null}
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
