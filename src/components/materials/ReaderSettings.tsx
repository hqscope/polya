import { Type, X } from "lucide-react";
import { useRef, useState } from "react";

import {
  DEFAULT_READER, LINE_SPACING, saveReaderPreferences, TEXT_SIZES, type ReaderPreferences,
} from "@/lib/reader-preferences";

export function readingStyle({ size, spacing }: ReaderPreferences) {
  return { fontSize: `${size / 16}rem`, lineHeight: spacing };
}

const choice = "flex min-h-11 min-w-0 cursor-pointer items-center justify-center rounded-lg border border-line text-[13px] hover:bg-rail has-checked:border-accent has-checked:bg-accent-soft has-checked:font-semibold has-checked:text-accent-ink has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent";

interface Props {
  value: ReaderPreferences;
  onChange: (value: ReaderPreferences) => void;
  className: string;
}

export function ReaderSettings({ value, onChange, className }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [temporary, setTemporary] = useState(false);

  function apply(next: ReaderPreferences) {
    onChange(next);
    setTemporary(!saveReaderPreferences(next));
  }

  return (
    <>
      <button type="button" className={className} aria-label="Reading settings" title="Reading settings" aria-haspopup="dialog"
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          dialog.current?.showModal();
        }}>
        <Type size={18} aria-hidden />
      </button>
      <dialog ref={dialog} aria-labelledby="reading-settings-title"
        onCancel={(event) => event.stopPropagation()}
        onClick={(event) => { if (event.target === event.currentTarget) event.currentTarget.close(); }}
        className="m-auto max-h-[90dvh] w-[min(92vw,23rem)] overflow-auto overscroll-contain rounded-2xl border border-line bg-surface p-0 text-ink shadow-2xl backdrop:bg-black/30">
        <div className="flex flex-col gap-4 p-4">
          <div className="flex items-center justify-between gap-2">
            <h3 id="reading-settings-title" className="text-[17px]">Reading settings</h3>
            <button type="button" aria-label="Close reading settings" className={className} onClick={() => dialog.current?.close()}>
              <X size={18} aria-hidden />
            </button>
          </div>
          <fieldset className="min-w-0">
            <legend className="mb-2 text-[13px] font-semibold">Text size</legend>
            <div className="grid grid-cols-3 gap-1.5">
              {TEXT_SIZES.map((size, index) => (
                <label key={size} className={choice}>
                  <input type="radio" name="text-size" className="sr-only" checked={value.size === size}
                    onChange={() => apply({ ...value, size })} />
                  {["Small", "Medium", "Large"][index]}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className="min-w-0">
            <legend className="mb-2 text-[13px] font-semibold">Line spacing</legend>
            <div className="grid grid-cols-3 gap-1.5">
              {LINE_SPACING.map((spacing, index) => (
                <label key={spacing} className={choice}>
                  <input type="radio" name="line-spacing" className="sr-only" checked={value.spacing === spacing}
                    onChange={() => apply({ ...value, spacing })} />
                  {["Tight", "Regular", "Wide"][index]}
                </label>
              ))}
            </div>
          </fieldset>
          <p className="rounded-lg bg-rail p-3" style={readingStyle(value)}>
            In focus mode, left and right arrow keys change passages.
          </p>
          {temporary ? <p role="status" className="text-[13px] text-ink2">These settings will last until you close this material.</p> : null}
          <div className="flex items-center justify-between gap-2">
            <button type="button" className="min-h-10 cursor-pointer text-[13px] font-semibold text-accent-ink" onClick={() => apply(DEFAULT_READER)}>Reset</button>
            <button type="button" className="button-primary" onClick={() => dialog.current?.close()}>Done</button>
          </div>
        </div>
      </dialog>
    </>
  );
}
