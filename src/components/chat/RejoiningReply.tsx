/** Shown under a reply whose connection dropped, while Polya looks for the finished one. */
export default function RejoiningReply() {
  return (
    <p role="status" className="m-0 flex items-center gap-[9px] text-[12.5px] text-ink2">
      <span aria-hidden className="h-1.5 w-1.5 shrink-0 animate-dot-pulse rounded-full bg-accent" />
      Your connection dropped. Getting the rest of the answer…
    </p>
  );
}
