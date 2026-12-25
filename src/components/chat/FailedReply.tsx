import { POLYA_CHAT_RETRY } from "@/lib/chat-failure";

/** Shown where the reply would be when a turn didn't get an answer. */
export default function FailedReply({ message, onRetry, action = POLYA_CHAT_RETRY }: {
  message: string;
  /** `byKeyboard` when the button, which goes away, had the student's keyboard focus. */
  onRetry?: (byKeyboard: boolean) => void;
  /** The button's label. */
  action?: string;
}) {
  return (
    <div role="status" className="flex flex-col items-start gap-2.5 rounded-lg border border-line bg-rail px-3.5 py-3 sm:flex-row sm:items-center">
      <p className="m-0 min-w-0 flex-1 text-[13px] leading-[1.6] text-ink2">{message}</p>
      {onRetry ? (
        <button type="button" onClick={(event) => onRetry(event.detail === 0)} className="button-secondary h-8 shrink-0 rounded-md px-3 text-[12.5px]">
          {action}
        </button>
      ) : null}
    </div>
  );
}
