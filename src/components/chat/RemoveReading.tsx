"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import { X } from "lucide-react";

import type { ReadingDraftChoice, ReadingDraftResult } from "@/lib/question-draft";
import { TUTOR_MESSAGE_MAX_CHARS } from "../../../supabase/functions/_shared/tutor-limits.ts";

type Notice = Exclude<ReadingDraftResult, { kind: "open" }>;

export default function RemoveReading({ noun, disabled, remove, onRemoved }: {
  noun: string;
  disabled: boolean;
  remove: (choice?: ReadingDraftChoice) => ReadingDraftResult;
  onRemoved: () => void;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [notice, setNotice] = useState<Notice>();

  useLayoutEffect(() => {
    if (!notice) return;
    const element = dialog.current!;
    if (!element.open) element.showModal();
    element.querySelector("h3")?.focus();
  }, [notice]);

  function attempt(choice?: ReadingDraftChoice) {
    if (disabled) return;
    const result = remove(choice);
    if (result.kind === "open") {
      dialog.current?.close();
      onRemoved();
      return;
    }
    setNotice(result);
  }

  return (
    <>
      <button type="button" aria-label={`Remove ${noun.toLowerCase()}`} title="Search the whole course" disabled={disabled}
        className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md hover:bg-surface disabled:opacity-50"
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          attempt();
        }}>
        <X size={15} aria-hidden />
      </button>
      <dialog ref={dialog} aria-labelledby={id} onClose={() => setNotice(undefined)}
        className="m-auto max-h-[90dvh] w-[min(92vw,25rem)] overflow-auto overscroll-contain rounded-2xl border border-line bg-surface p-4 text-left text-[14px] text-ink shadow-2xl backdrop:bg-black/30">
        <div className="flex flex-col gap-3">
          <h3 id={id} tabIndex={-1} className="text-[17px] font-semibold outline-none">
            {notice?.kind === "choose" ? "You have a course draft" : `${noun} still attached`}
          </h3>
          {notice?.kind === "choose" ? (
            <>
              <p className="text-ink2">Your question about this {noun.toLowerCase()} will stay in this tab under Conversation history → Drafts.</p>
              <p className="max-h-[22dvh] overflow-auto rounded-lg bg-rail p-3 leading-relaxed wrap-anywhere whitespace-pre-wrap"
                tabIndex={0} dir="auto">{notice.course}</p>
              <button type="button" className="button-primary min-h-11 cursor-pointer"
                onClick={() => attempt({ ...notice, action: "resume" })}>Resume course draft</button>
              {notice.addition === "append" ? (
                <button type="button" className="button-secondary min-h-11 cursor-pointer"
                  onClick={() => attempt({ ...notice, action: "append" })}>Add this question at the end</button>
              ) : (
                <p className="text-[13px] text-ink2">
                  {notice.addition === "duplicate" ? "This draft already includes this question."
                    : `Together, these drafts exceed the ${TUTOR_MESSAGE_MAX_CHARS.toLocaleString("en-US")}-character limit.`}
                </p>
              )}
            </>
          ) : notice && (
            <p role="alert" className="text-ink2">
              {notice.kind === "changed" ? "The drafts changed or expired. Check your question and try again."
                : "This tab couldn’t save both drafts. Copy your question somewhere safe before leaving."}
            </p>
          )}
          <button type="button" className="min-h-11 cursor-pointer rounded-lg font-semibold hover:bg-rail"
            onClick={() => dialog.current?.close()}>Keep it attached</button>
        </div>
      </dialog>
    </>
  );
}
