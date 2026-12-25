import Link from "next/link";
import { ChevronRight } from "lucide-react";

import type { MaterialStarter } from "@/lib/material-starters";

export default function StarterLinks({ courseId, starters }: { courseId: string; starters: MaterialStarter[] }) {
  if (!starters.length) return null;
  return (
    <ul aria-label="Ways to start" className="m-0 mt-2 mb-1 flex w-full max-w-sm list-none flex-col gap-1.5 p-0 text-left">
      {starters.map(({ id, start, label }) => (
        <li key={id}>
          <Link href={`/app/courses/${courseId}?source=${id}&start=${start}`} prefetch={false}
            className="flex min-h-11 items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-[13px] font-medium text-ink shadow-card hover:border-accent hover:text-ink">
            <span className="line-clamp-2 min-w-0 flex-1 wrap-anywhere">{label}</span>
            <ChevronRight size={14} aria-hidden className="shrink-0 text-ink2" />
          </Link>
        </li>
      ))}
    </ul>
  );
}
