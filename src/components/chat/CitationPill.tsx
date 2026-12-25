"use client";

interface Props {
  n: number;
  active?: boolean;
  onClick?: (n: number) => void;
}

// Inline [n] citation marker: a small chip that opens the source, or plain text with nothing to open.
export default function CitationPill({ n, active, onClick }: Props) {
  if (!onClick) return <span className="text-[0.85em] font-semibold text-accent-ink">[{n}]</span>;
  return (
    <button
      type="button"
      onClick={() => onClick(n)}
      className={`relative mr-px ml-0.5 inline-flex min-h-4 min-w-4 cursor-pointer items-center justify-center rounded px-1 align-[2px] text-[10.5px] font-bold transition-colors pointer-coarse:before:absolute pointer-coarse:before:-inset-x-2 pointer-coarse:before:-inset-y-[9px] ${
        active
          ? "bg-accent text-on-accent"
          : "bg-accent-soft text-accent-ink hover:bg-accent hover:text-on-accent"
      }`}
      aria-label={`Source ${n}`}
    >
      {n}
    </button>
  );
}
