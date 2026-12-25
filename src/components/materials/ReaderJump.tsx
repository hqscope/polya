import { ArrowRight, X } from "lucide-react";
import { useMemo, useRef, useState } from "react";

import type { Passage } from "@/lib/materials";
import { jumpDestination, jumpKinds, type JumpKind } from "@/lib/reader-jump";

interface Props {
  passages: Passage[];
  current?: Passage;
  onJump: (unitId: string) => void;
}

function label(passage: Passage) {
  return [`Passage ${passage.ordinal + 1}`, passage.location, passage.heading].filter(Boolean).join(" · ");
}

export function ReaderJump({ passages, current, onJump }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const kinds = useMemo(() => jumpKinds(passages), [passages]);
  const [kind, setKind] = useState<JumpKind>(kinds[0]);
  const [value, setValue] = useState("");
  const [attempted, setAttempted] = useState(false);
  const result = value || attempted ? jumpDestination(passages, kind, value) : undefined;
  const error = attempted ? result?.error : undefined;
  const hint = current ? `Current · ${label(current)}` : "Search the whole file.";

  function reset() {
    setValue("");
    setAttempted(false);
  }

  return (
    <>
      <button type="button" aria-haspopup="dialog"
        className="inline-flex min-h-10 cursor-pointer items-center gap-1 rounded-lg px-2 text-[13px] font-semibold text-accent-ink hover:bg-rail"
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          dialog.current?.showModal();
          input.current?.focus();
        }}>
        Go to <ArrowRight size={14} aria-hidden />
      </button>
      <dialog ref={dialog} aria-labelledby="reader-jump-title"
        onClose={reset}
        onCancel={(event) => event.stopPropagation()}
        onClick={(event) => { if (event.target === event.currentTarget) event.currentTarget.close(); }}
        className="m-auto max-h-[90dvh] w-[min(92vw,23rem)] overflow-auto overscroll-contain rounded-2xl border border-line bg-surface p-0 text-ink shadow-2xl backdrop:bg-black/30">
        <form method="dialog" className="flex flex-col gap-3 p-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!result?.passage) {
              setAttempted(true);
              input.current?.select();
              return;
            }
            dialog.current?.close();
            onJump(result.passage.unitId);
          }}>
          <div className="flex items-center justify-between gap-2">
            <h3 id="reader-jump-title" className="text-[17px]">Go to a passage</h3>
            <button type="button" aria-label="Close passage navigation" onClick={() => dialog.current?.close()}
              className="inline-flex size-10 cursor-pointer items-center justify-center rounded-lg text-ink2 hover:bg-bg">
              <X size={18} aria-hidden />
            </button>
          </div>
          {kinds.length > 1 ? (
            <fieldset className="flex min-w-0 gap-1 rounded-lg bg-rail p-1">
              <legend className="sr-only">Find by</legend>
              {kinds.map((option) => (
                <label key={option} className="flex min-h-10 min-w-0 flex-1 cursor-pointer items-center justify-center rounded-md text-[13px] font-medium text-ink2 has-checked:bg-surface has-checked:text-ink has-checked:shadow-card has-focus-visible:outline-2 has-focus-visible:outline-accent">
                  <input type="radio" name="jump-by" value={option} className="sr-only" checked={kind === option}
                    onChange={() => { setKind(option); reset(); }} />
                  {option}
                </label>
              ))}
            </fieldset>
          ) : null}
          <label className="flex flex-col gap-1 text-[13px] font-medium">
            {kind === "Time" ? "Time in lecture" : `${kind} number`}
            <input ref={input} type="text" autoComplete="off" spellCheck={false} enterKeyHint="go"
              inputMode={kind === "Time" ? "text" : "numeric"} placeholder={kind === "Time" ? "12:30" : "1"}
              value={value} onChange={(e) => { setValue(e.target.value); setAttempted(false); }}
              aria-invalid={Boolean(error)} aria-describedby="reader-jump-hint"
              className="h-11 min-w-0 rounded-lg border border-line bg-rail px-3 text-base font-normal tabular-nums focus:border-accent aria-invalid:border-danger" />
          </label>
          <p id="reader-jump-hint" role="status" className={`min-h-10 text-[13px] leading-5 wrap-anywhere ${error ? "text-danger" : "line-clamp-2 text-ink2"}`}>
            {result?.passage ? label(result.passage) : error ?? hint}
          </p>
          <button type="submit" className="button-primary min-h-11 cursor-pointer">Go to passage</button>
        </form>
      </dialog>
    </>
  );
}
