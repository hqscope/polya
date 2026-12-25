// What the iMessage channel does with one inbound message, as pure decisions plus the few
// fixed replies it sends without the model. channels/photon.ts does the I/O around these.
import { LINK_BURST_MS, MAX_OPEN_CODES_PER_HANDLE, type LinkRow } from "./link.ts";
import { normalizeHandle } from "./handles.ts";

export const DEFAULT_DAILY_REPLY_CAP = 60;
/** Bucket in the shared usage_daily meter (increment_usage_daily RPC), counted per UTC day. */
export const DAILY_REPLY_BUCKET = "polya-imessage:reply";

export interface InboundAuthor {
  readonly userId: string;
  readonly isMe?: boolean;
  readonly isBot?: boolean | "unknown";
}

export type SenderCheck =
  | { readonly kind: "ignore"; readonly reason: "own-message" | "bot" | "group-chat" | "unknown-handle" }
  | { readonly kind: "sender"; readonly handle: string };

/** iMessage chat GUIDs mark one-to-one chats with ";-;" and group chats with ";+;". */
export function isDirectThreadId(threadId: string): boolean {
  return threadId.includes(";-;");
}

/**
 * Who sent this, or why to ignore it. Group chats are ignored: a link code posted there could be
 * claimed by anyone in the group, and one shared session would mix several students' courses.
 */
export function checkSender(author: InboundAuthor, isDirect: boolean): SenderCheck {
  if (author.isMe === true) return { kind: "ignore", reason: "own-message" };
  if (author.isBot === true) return { kind: "ignore", reason: "bot" };
  if (!isDirect) return { kind: "ignore", reason: "group-chat" };
  const handle = normalizeHandle(author.userId);
  if (!handle) return { kind: "ignore", reason: "unknown-handle" };
  return { kind: "sender", handle };
}

export type LinkDecision =
  | { readonly kind: "needs-link" }
  | {
      readonly kind: "dispatch";
      readonly userId: string;
      readonly timezone: string;
      /** The link has no thread yet, or a different one: save this thread for check-ins. */
      readonly saveThreadId: boolean;
    };

export function decideLink(link: Pick<LinkRow, "user_id" | "thread_id" | "timezone"> | null, threadId: string): LinkDecision {
  if (!link) return { kind: "needs-link" };
  return {
    kind: "dispatch",
    userId: link.user_id,
    timezone: link.timezone,
    saveThreadId: link.thread_id !== threadId,
  };
}

export type LinkReply = "send" | "quiet" | "pending";

/**
 * What an unlinked sender gets, from when their live codes were made. Several texts in a row
 * ("hi", "you there?") get one link, and a texting loop can't keep minting codes.
 */
export function linkReply(openedAt: readonly Date[], now: Date): LinkReply {
  if (openedAt.some((at) => now.getTime() - at.getTime() < LINK_BURST_MS)) return "quiet";
  return openedAt.length < MAX_OPEN_CODES_PER_HANDLE ? "send" : "pending";
}

export type TextCommand = "stop" | "help";

/** The opt-out words US carriers require (CTIA), and the ways people really say it. */
const STOP_WORDS = new Set([
  "stop", "stop all", "stopall", "unsubscribe", "cancel", "end", "quit", "revoke", "optout", "opt out",
  "please stop", "stop please", "stop texting", "stop texting me", "stop messaging me", "please stop texting me", "stop reminders", "stop the reminders",
]);

/** The words phones and carriers teach people to text, sent on their own. */
export function textCommand(text: string | undefined): TextCommand | null {
  const word = (text ?? "").toLowerCase().replace(/[^\p{L}\p{N}?]+/gu, " ").trim();
  if (STOP_WORDS.has(word)) return "stop";
  return word === "help" || word === "info" ? "help" : null;
}

/**
 * Whether a text Polya started may still go out. The loop picks its students up to a few minutes
 * before the text is written, and a STOP, an unlink or a new number can come in between. Texts to
 * Scope's own team about fixes (channels/fixes.ts) don't follow the check-in setting.
 */
export function mayTextFirst(link: Pick<LinkRow, "thread_id" | "check_ins_enabled"> | null, threadId: string, authenticator: string | undefined): boolean {
  return link?.thread_id === threadId && (link.check_ins_enabled || authenticator === "polya-fixes");
}

/** POLYA_IMESSAGE_DAILY_REPLY_CAP as a positive integer, else the default. */
export function dailyReplyCap(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.POLYA_IMESSAGE_DAILY_REPLY_CAP?.trim();
  if (!raw || !/^\d+$/.test(raw)) return DEFAULT_DAILY_REPLY_CAP;
  const value = Number(raw);
  return value >= 1 ? value : DEFAULT_DAILY_REPLY_CAP;
}

export type CapDecision = "allow" | "notify" | "silent" | "unavailable";

/**
 * `total` is today's count after this message (null when the meter failed). Over the cap, the
 * first message gets one notice and later ones get nothing, so a student isn't sent the same
 * notice on every text. A failed meter refuses, matching Polya's other limiters (fail closed).
 */
export function capDecision(total: number | null, cap: number): CapDecision {
  if (total === null) return "unavailable";
  if (total <= cap) return "allow";
  return total === cap + 1 ? "notify" : "silent";
}

// ---------------------------------------------------------------------------
// Fixed replies. Students read these: plain text, no mechanics.
// ---------------------------------------------------------------------------

export function linkMessage(url: string): string {
  return `Hi, I'm Polya, an AI tutor for your courses. To get started, connect this number to your Polya account: ${url}\n\nThe link works for 15 minutes. Once you're connected, send your question here.`;
}

export function linkPendingMessage(): string {
  return "Use the newest link above to connect this number to Polya. If it has expired, text me again in 15 minutes for a new one.";
}

export function stoppedMessage(): string {
  return 'Okay, I won\'t text you first anymore. You can still text me any time and I\'ll answer. To get reminders again, text "turn check-ins back on".';
}

export function stopFailedMessage(): string {
  return "I couldn't turn off my texts just now. Text STOP again in a few minutes.";
}

export function helpLinkedMessage(appHost: string): string {
  return `I'm Polya, an AI tutor for your courses. Text me a question, a photo of a problem, or "what's due this week". Text STOP and I won't text you first anymore. There's more at ${appHost}.`;
}

/** Told to the model on the first text after a number is connected, in case it was someone else's. */
export function newlyLinkedContext(): string {
  return "This number was just connected to this Polya account. Anything earlier in this conversation may be from a different person: don't use it, mention it, or repeat it, and look up courses and assignments again.";
}

export function stoppedUnlinkedMessage(): string {
  return "Okay. This number isn't connected to Polya, so you won't get texts from me unless you text first.";
}

export function helpUnlinkedMessage(appHost: string): string {
  return `I'm Polya, an AI tutor for your courses. Text me anything else and I'll send a link to connect this number to your Polya account. I only text people who text me first or connect their number. There's more at ${appHost}.`;
}

/** The reply to the student's own message failed, and the conversation can go on. */
export function turnFailedMessage(): string {
  return "Something went wrong and I couldn't answer that. Send it again in a minute.";
}

/** The conversation itself ended; the next text starts a new one with no memory of this one. */
export function conversationLostMessage(): string {
  return "Something went wrong and I lost my place in our conversation. Text me again and tell me what you're working on, with the problem if there is one.";
}

export function writingQuestionMessage(): string {
  return "Writing you a new question. This can take a minute or two.";
}

export function capReachedMessage(hoursUntilReset: number, appHost: string): string {
  const when = hoursUntilReset <= 1 ? "in about an hour" : `in about ${hoursUntilReset} hours`;
  return `You've reached today's limit for texting Polya. It resets ${when}. You can keep studying at ${appHost} in the meantime.`;
}

export function unavailableMessage(): string {
  return "Polya can't reply right now. Try again in a few minutes.";
}

/** "askpolya.com" from "https://askpolya.com/". */
export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
