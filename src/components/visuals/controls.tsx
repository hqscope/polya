"use client";

import { useId, type ReactNode } from "react";

import { MathSpan } from "@/components/MathText";
import { formatTick } from "@/lib/visual-plot";

/** Curve colors, in order; theme tokens so they follow light and dark. */
export const SERIES_COLORS = ["var(--accent)", "var(--viz-blue)", "var(--amber)"] as const;

interface SliderProps {
  label: ReactNode;
  /** Plain-text name for screen readers when `label` is math. */
  name: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (value: number) => void;
}

export function Slider({ label, name, min, max, step, value, onChange }: SliderProps) {
  const id = useId();
  return (
    <div className="flex min-w-[180px] flex-1 flex-col gap-1">
      <label htmlFor={id} className="flex items-baseline justify-between gap-2 text-[12.5px] text-ink2">
        <span>{label}</span>
        <span className="font-mono text-[12px] text-ink">{formatTick(value)}</span>
      </label>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={`${name} ${formatTick(value)}`}
        onChange={(event) => onChange(Number(event.target.value))}
        className="w-full accent-accent"
      />
    </div>
  );
}

/** A label that may hold inline math ($…$) or a bare TeX symbol. */
export function Label({ text }: { text: string }) {
  if (!text.includes("$")) return <>{text}</>;
  const parts = text.split(/(\$[^$]+\$)/g);
  return (
    <>
      {parts.map((part, i) =>
        part.startsWith("$") && part.endsWith("$") && part.length > 2 ? (
          <MathSpan key={i} tex={part.slice(1, -1)} />
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

export function ChipButton({
  children,
  onClick,
  pressed,
}: {
  children: ReactNode;
  onClick: () => void;
  pressed?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={pressed}
      className={`rounded-md border px-2.5 py-1 text-[12.5px] transition-colors ${
        pressed ? "border-accent bg-accent-soft text-accent-ink" : "border-line text-ink2 hover:bg-line-soft"
      }`}
    >
      {children}
    </button>
  );
}
