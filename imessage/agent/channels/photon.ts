// Polya's iMessage channel (Photon). Every inbound text goes through onMessage first:
//
// - Group chats, our own echoes, bots and empty events are dropped.
// - "STOP" and "HELP" on their own are answered right here, with or without a linked account.
// - An unlinked sender gets a one-time link to connect their Polya account. That reply is posted
//   straight to the thread from here, so no model turn runs for people Polya doesn't know.
// - A linked student's message counts against a per-student daily cap (the shared usage_daily
//   meter), then dispatches with the student's Polya user id on the session auth, where tools
//   read it (lib/student.ts). The model never supplies a user id.
//
// The default export is the channel: schedules/ hands check-ins to it with
// `to(photon, { adapterName: "imessage", threadId })`, using the thread id saved here.
import { defaultPhotonAuth, photonIMessageChannel } from "eve/channels/photon";

import { releaseCheckIns } from "../lib/check-ins-db.ts";
import { serviceDb } from "../lib/db.ts";
import { endConversation, withConversations } from "../lib/conversation.ts";
import { hoursUntilUtcMidnight, localTimeContext, safeTimeZone } from "../lib/dates.ts";
import {
  capDecision,
  capReachedMessage,
  checkSender,
  conversationLostMessage,
  dailyReplyCap,
  DAILY_REPLY_BUCKET,
  decideLink,
  helpLinkedMessage,
  helpUnlinkedMessage,
  hostOf,
  isDirectThreadId,
  linkMessage,
  linkPendingMessage,
  linkReply,
  mayTextFirst,
  stopFailedMessage,
  stoppedMessage,
  stoppedUnlinkedMessage,
  textCommand,
  turnFailedMessage,
  unavailableMessage,
  writingQuestionMessage,
  type InboundAuthor,
} from "../lib/inbound.ts";
import {
  appUrl,
  createLinkCode,
  findLinkByHandle,
  findLinkByUser,
  linkUrl,
  openCodeTimes,
  saveThreadId,
  updateLinkSettings,
} from "../lib/link.ts";
import { textBubbles } from "../lib/phone-text.ts";
import { isWritingQuestion, PRACTICE_QUESTION_TOOL } from "../lib/practice.ts";
import { sendWithRetry } from "../lib/send.ts";
import { claimsFrom, isLoopTurn, requireStudentId, STUDENT_ATTRIBUTE } from "../lib/student.ts";
import { extractPage, isSendOutput, MAX_ATTACHMENT_BYTES, SEND_DOCUMENT_TOOL } from "../lib/documents.ts";

// The parts of the Chat SDK thread and message this file uses. eve types them with the optional
// `chat` package, which this project doesn't install, so they are spelled out here.
interface ReplyThread {
  readonly id: string;
  readonly isDM?: boolean;
  post(message: string): Promise<unknown>;
}

interface InboundMessage {
  readonly author: InboundAuthor;
  readonly text?: string;
  readonly attachments?: readonly unknown[];
}

const LOG = "[polya-imessage]";

async function reply(thread: ReplyThread, text: string): Promise<void> {
  try {
    await sendWithRetry(() => thread.post(text));
  } catch (error) {
    console.error(`${LOG} direct reply failed:`, error instanceof Error ? error.message : error);
  }
}

function hasContent(message: InboundMessage): boolean {
  return (message.text ?? "").trim().length > 0 || (message.attachments?.length ?? 0) > 0;
}

/** Frees the reminders behind a loop turn whose text never went out, so the next run sends them. */
async function retryReminders(auth: Parameters<typeof claimsFrom>[0]): Promise<void> {
  const claims = claimsFrom(auth);
  if (claims.length === 0) return;
  await releaseCheckIns(requireStudentId(auth), claims).catch((error: unknown) => {
    console.error(`${LOG} freeing a reminder failed:`, error instanceof Error ? error.message : error);
  });
}

/** Today's count for this student after this message, or null when the meter failed. */
async function countReply(userId: string): Promise<number | null> {
  try {
    const { data, error } = await serviceDb().rpc("increment_usage_daily", {
      p_user_id: userId,
      p_bucket: DAILY_REPLY_BUCKET,
      p_units: 1,
    });
    if (error) {
      console.error(`${LOG} reply meter failed:`, error.message);
      return null;
    }
    const total = Number(data);
    return Number.isFinite(total) ? total : null;
  } catch (error) {
    console.error(`${LOG} reply meter threw:`, error instanceof Error ? error.message : error);
    return null;
  }
}

async function sendLink(thread: ReplyThread, handle: string): Promise<void> {
  const db = serviceDb();
  const now = new Date();
  const next = linkReply(await openCodeTimes(db, handle, now), now);
  if (next === "quiet") return;
  if (next === "pending") {
    await reply(thread, linkPendingMessage());
    return;
  }
  const code = await createLinkCode(db, handle, now);
  await reply(thread, linkMessage(linkUrl(appUrl(), code)));
}

type FailureState = { failureHandled?: boolean };
type AnnounceState = { announcedCall?: string };

export default withConversations(photonIMessageChannel({
  // Read at first use, not at import, so builds and tests don't need the secrets.
  credentials() {
    const projectId = process.env.IMESSAGE_PROJECT_ID;
    const projectSecret = process.env.IMESSAGE_PROJECT_SECRET;
    if (!projectId || !projectSecret) {
      throw new Error("IMESSAGE_PROJECT_ID and IMESSAGE_PROJECT_SECRET are required.");
    }
    return { projectId, projectSecret };
  },
  // webhookSecret is left unset on purpose: the channel falls back to IMESSAGE_WEBHOOK_SECRET.
  userName: "Polya",

  events: {
    // Posted as plain strings: iMessage draws no LaTeX, and Markdown rendering drops the stars in "2*x*y".
    async "message.completed"(event, channel, ctx) {
      if (event.finishReason === "tool-calls" || !event.message || !channel.thread) return;
      const { auth } = ctx.session;
      if (isLoopTurn(auth) && !mayTextFirst(await findLinkByUser(serviceDb(), requireStudentId(auth)), channel.thread.id, auth.current?.authenticator)) {
        console.info(`${LOG} dropped a text: the student stopped them or unlinked`);
        return;
      }
      const { thread } = channel;
      let sent = 0;
      try {
        for (const bubble of textBubbles(event.message)) {
          await sendWithRetry(() => thread.post(bubble));
          sent += 1;
        }
      } catch (error) {
        if (sent === 0) await retryReminders(auth);
        throw error;
      }
    },

    async "action.partial"(event, channel) {
      const { result } = event;
      if (result.toolName !== PRACTICE_QUESTION_TOOL || !isWritingQuestion(result.output) || !channel.thread) return;
      const state = channel.state as AnnounceState;
      if (state.announcedCall === result.callId) return;
      state.announcedCall = result.callId;
      await reply(channel.thread, writingQuestionMessage());
    },

    // A check-in that failed says nothing now: the next run tries it again. Handled here even when the
    // conversation ends with it, because session.failed can't tell whose turn it was.
    async "turn.failed"(event, channel, ctx) {
      console.error(`${LOG} turn failed:`, event.code, event.terminal ? "(ended the conversation)" : "");
      if (event.terminal) (channel.state as FailureState).failureHandled = true;
      if (isLoopTurn(ctx.session.auth)) {
        await retryReminders(ctx.session.auth);
        return;
      }
      if (!channel.thread) return;
      await reply(channel.thread, event.terminal ? conversationLostMessage() : turnFailedMessage());
    },
    async "session.failed"(event, channel) {
      if ((channel.state as FailureState).failureHandled || !channel.thread) return;
      console.error(`${LOG} conversation failed:`, event.code);
      await reply(channel.thread, conversationLostMessage());
    },

    // send_document returns a short-lived link to the student's own PDF; post it (or one page of it) as
    // an attachment. Event handlers run at least once, so each tool call is sent only once per thread.
    async "action.result"(event, channel) {
      const result = (event as { result?: { kind?: string; toolName?: string; callId?: string; output?: unknown } }).result;
      if (result?.kind !== "tool-result" || result.toolName !== SEND_DOCUMENT_TOOL) return;
      const output = result.output;
      if (!isSendOutput(output) || !channel.thread) return;
      const state = channel.state as { sentDocumentCalls?: string[] };
      const callId = result.callId ?? output.url;
      if (state.sentDocumentCalls?.includes(callId)) return;
      state.sentDocumentCalls = [...(state.sentDocumentCalls ?? []).slice(-20), callId];
      try {
        const res = await fetch(output.url, { signal: AbortSignal.timeout(20_000) });
        if (!res.ok) throw new Error(`download ${res.status}`);
        const whole = new Uint8Array(await res.arrayBuffer());
        const bytes = output.page ? await extractPage(whole, output.page) : whole;
        if (!bytes) throw new Error("page out of range");
        if (bytes.byteLength > MAX_ATTACHMENT_BYTES) throw new Error("too large");
        const caption = output.page ? `${output.title}, page ${output.page}` : output.title;
        await channel.thread.post({
          markdown: caption,
          files: [{ data: Buffer.from(bytes), filename: output.filename, mimeType: "application/pdf" }],
        } as never);
      } catch (error) {
        console.error(`${LOG} sending document failed:`, error instanceof Error ? error.message : error);
        await channel.thread.post({ markdown: "I couldn't attach that file just now. Try asking again in a minute." } as never).catch(() => {});
      }
    },
  },

  async onMessage(ctx, rawMessage) {
    const thread: ReplyThread = ctx.thread;
    const message: InboundMessage = rawMessage;
    if (!hasContent(message)) return null;

    const isDirect = typeof thread.isDM === "boolean" ? thread.isDM : isDirectThreadId(thread.id);
    const sender = checkSender(message.author, isDirect);
    if (sender.kind === "ignore") {
      if (sender.reason === "group-chat" || sender.reason === "unknown-handle") {
        console.info(`${LOG} ignored inbound message: ${sender.reason}`);
      }
      return null;
    }

    const command = message.attachments?.length ? null : textCommand(message.text);
    try {
      const link = await findLinkByHandle(serviceDb(), sender.handle);
      const decision = decideLink(link, thread.id);

      if (decision.kind === "needs-link") {
        if (command === "stop") await reply(thread, stoppedUnlinkedMessage());
        else if (command === "help") await reply(thread, helpUnlinkedMessage(hostOf(appUrl())));
        else await sendLink(thread, sender.handle);
        return null;
      }

      // Before the daily cap and without the model, so it works however the day is going.
      if (command === "help") {
        await reply(thread, helpLinkedMessage(hostOf(appUrl())));
        return null;
      }
      if (command === "stop") {
        // Confirmed once: a repeated STOP gets no more texts.
        if (!link?.check_ins_enabled) return null;
        await updateLinkSettings(serviceDb(), decision.userId, { check_ins_enabled: false });
        await reply(thread, stoppedMessage());
        return null;
      }

      if (decision.saveThreadId) {
        // First, and not best effort: the thread may hold another student's conversation.
        await endConversation(thread.id);
        // Best effort: check-ins need the thread, but the student's message shouldn't wait on it.
        await saveThreadId(serviceDb(), decision.userId, thread.id).catch((error: unknown) => {
          console.error(`${LOG} saving thread failed:`, error instanceof Error ? error.message : error);
        });
      }

      const now = new Date();
      switch (capDecision(await countReply(decision.userId), dailyReplyCap())) {
        case "notify":
          await reply(thread, capReachedMessage(hoursUntilUtcMidnight(now), hostOf(appUrl())));
          return null;
        case "silent":
          return null;
        case "unavailable":
          await reply(thread, unavailableMessage());
          return null;
        case "allow":
          break;
      }

      const auth = defaultPhotonAuth(rawMessage);
      return {
        auth: { ...auth, attributes: { ...auth.attributes, [STUDENT_ATTRIBUTE]: decision.userId } },
        context: [localTimeContext(now, safeTimeZone(decision.timezone))],
      };
    } catch (error) {
      console.error(`${LOG} inbound handling failed:`, error instanceof Error ? error.message : error);
      await reply(thread, command === "stop" ? stopFailedMessage() : unavailableMessage());
      return null;
    }
  },
}));
