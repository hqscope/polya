// Placeholder shapes for route loading states. Decorative: each loading screen
// carries one screen-reader status line instead, and after a few seconds says
// it's still going. That note is plain HTML and CSS because it can show before
// any script has loaded.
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
    <>
      <p role="status" className="sr-only">
        {label}
      </p>
      <p className="still-loading fixed inset-x-4 bottom-8 z-10 mx-auto my-0 w-fit rounded-lg border border-line bg-surface px-4 py-3 text-center text-[13px] text-ink2 shadow-card">
        This is taking longer than usual. Still loading…{" "}
        <a href="" className="font-semibold whitespace-nowrap text-accent-ink underline">Try again</a>
      </p>
    </>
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
