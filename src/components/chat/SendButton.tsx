import { POLYA_CHAT_STOP } from "@/lib/chat-failure";

// The keys keep these two separate buttons. Sharing one, a click on Stop turned
// it into Send before the click finished, and sent the question again.
/** Sends the message box's form, or stops the reply while one is streaming. */
export default function SendButton({ busy, disabled, onStop }: { busy: boolean; disabled: boolean; onStop: () => void }) {
  return busy ? (
    <button
      key="stop"
      type="button"
      onClick={onStop}
      className="tap ml-auto flex min-h-[26px] shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-line px-2.5 text-[12px] font-semibold text-ink hover:border-ink3"
    >
      <span aria-hidden="true" className="h-2 w-2 rounded-[2px] bg-ink" />
      {POLYA_CHAT_STOP}
    </button>
  ) : (
    <button
      key="send"
      type="submit"
      disabled={disabled}
      aria-label="Send"
      className="tap ml-auto min-h-[26px] min-w-7 shrink-0 cursor-pointer rounded-md bg-btn text-[13px] text-btn-text hover:bg-btn-hover disabled:cursor-default disabled:opacity-40"
    >
      ↑
    </button>
  );
}
