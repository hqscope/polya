"use client";

import { ChevronDown, PenLine, type LucideIcon } from "lucide-react";
import { useCallback, useId, useRef, useState } from "react";

import type { ChatPhotos } from "@/components/chat/Photos";
import { SketchDialog } from "@/components/chat/SketchPad";
import { useDismiss } from "@/lib/use-dismiss";

const chip = "flex min-h-[26px] shrink-0 cursor-pointer items-center gap-1 rounded-md border px-2 text-[12px] font-semibold hover:border-accent hover:bg-accent-soft hover:text-accent-ink disabled:cursor-default disabled:opacity-40";
const item = "flex w-full cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-rail disabled:cursor-default disabled:opacity-40";

/** Adds a sketch to the question, or one of the page's own things. */
export default function ComposerMore({ photos, disabled, compact, extra }: {
  photos: ChatPhotos;
  disabled: boolean;
  /** Phones show only the last word of the button. */
  compact?: boolean;
  extra?: { name: string; label: string; detail: string; Icon: LucideIcon; onSelect: () => void };
}) {
  const [open, setOpen] = useState(false);
  const [sketching, setSketching] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const id = useId();
  const close = useCallback(() => setOpen(false), []);
  useDismiss(wrap, open, close);

  const off = disabled || photos.uploading;
  const choices = extra ? [
    { label: "Sketch", detail: "Draw a graph, a mechanism or your working", Icon: PenLine, off, onSelect: () => setSketching(true) },
    { ...extra, off: false },
  ] : [];

  return (
    <>
      {extra ? <div ref={wrap} className="sm:relative">
        <button ref={toggle} type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}
          className={`${chip} border-line text-ink2 aria-expanded:border-accent aria-expanded:text-accent-ink`}>
          <PenLine size={14} aria-hidden />
          <span className={compact ? "max-sm:capitalize" : ""}>
            <span className={compact ? "max-sm:sr-only" : ""}>Sketch or </span>{extra.name}
          </span>
          <ChevronDown size={13} aria-hidden />
        </button>
        <div id={id} hidden={!open}
          className="absolute bottom-full left-0 z-20 mb-2 w-64 rounded-[10px] border border-line bg-surface p-1 shadow-card">
          {choices.map(({ label, detail, Icon, off, onSelect }) => (
            <button key={label} type="button" disabled={off} className={item}
              onClick={() => {
                close();
                // The sketch pad hands focus back here when it closes.
                toggle.current?.focus();
                onSelect();
              }}>
              <Icon size={15} className="mt-0.5 shrink-0 text-ink2" aria-hidden />
              <span className="flex flex-col">
                <span className="text-[13px] font-semibold">{label}</span>
                <span className="text-[12px] leading-snug text-ink2">{detail}</span>
              </span>
            </button>
          ))}
        </div>
      </div> : !photos.sketch.waiting ? (
        <button type="button" disabled={off} aria-haspopup="dialog" onClick={() => setSketching(true)} className={`${chip} border-line text-ink2`}>
          <PenLine size={14} aria-hidden /> Sketch
        </button>
      ) : null}
      {photos.sketch.waiting ? (
        <button type="button" disabled={off} aria-haspopup="dialog" onClick={() => setSketching(true)}
          className={`${chip} border-accent bg-accent-soft text-accent-ink`}>
          <PenLine size={14} aria-hidden /> Sketch not added
        </button>
      ) : null}
      {sketching ? <SketchDialog photos={photos} onClose={() => setSketching(false)} /> : null}
    </>
  );
}
