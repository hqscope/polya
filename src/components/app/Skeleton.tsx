// Placeholder shapes for route loading states. Decorative: each loading screen
// carries one screen-reader status line instead.
export function SkeletonBar({ className = "" }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`block rounded bg-line-soft motion-safe:animate-pulse ${className}`}
    />
  );
}

export function LoadingStatus({ label }: { label: string }) {
  return (
    <p role="status" className="sr-only">
      {label}
    </p>
  );
}

/** Stands in for the course's top bar at its real height: one row, or two on phones. */
export function CourseHeaderSkeleton() {
  return (
    <div className="shrink-0 border-b border-line px-3 sm:px-[18px]">
      <div className="flex h-[46px] items-center justify-between">
        <SkeletonBar className="h-3.5 w-44" />
        <SkeletonBar className="h-3.5 w-40 max-md:hidden" />
      </div>
      <div className="flex h-9 items-center md:hidden">
        <SkeletonBar className="h-3.5 w-40" />
      </div>
    </div>
  );
}
