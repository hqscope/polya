import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  capDecision,
  capReachedMessage,
  checkSender,
  dailyReplyCap,
  DEFAULT_DAILY_REPLY_CAP,
  decideLink,
  hostOf,
  isDirectThreadId,
  linkMessage,
  linkPendingMessage,
  linkReply,
  conversationLostMessage,
  helpLinkedMessage,
  helpUnlinkedMessage,
  mayTextFirst,
  newlyLinkedContext,
  stopFailedMessage,
  stoppedMessage,
  stoppedUnlinkedMessage,
  textCommand,
  turnFailedMessage,
  writingQuestionMessage,
  unavailableMessage,
} from "../agent/lib/inbound.ts";
import { MAX_OPEN_CODES_PER_HANDLE } from "../agent/lib/link.ts";

const STUDENT = "11111111-1111-4111-8111-111111111111";
const DM_THREAD = "imessage:iMessage;-;+16615550100";
const GROUP_THREAD = "imessage:iMessage;+;chat123456789";

describe("checkSender", () => {
  it("ignores our own messages and bots", () => {
    assert.deepEqual(checkSender({ userId: "+16615550100", isMe: true }, true), { kind: "ignore", reason: "own-message" });
    assert.deepEqual(checkSender({ userId: "+16615550100", isBot: true }, true), { kind: "ignore", reason: "bot" });
  });

  it("ignores group chats", () => {
    assert.deepEqual(checkSender({ userId: "+16615550100" }, false), { kind: "ignore", reason: "group-chat" });
  });

  it("ignores handles it can't normalize", () => {
    assert.deepEqual(checkSender({ userId: "not a handle" }, true), { kind: "ignore", reason: "unknown-handle" });
  });

  it("normalizes phone and email senders", () => {
    assert.deepEqual(checkSender({ userId: "(661) 555-0100", isMe: false, isBot: false }, true), {
      kind: "sender",
      handle: "+16615550100",
    });
    assert.deepEqual(checkSender({ userId: "Student@Berkeley.EDU", isBot: "unknown" }, true), {
      kind: "sender",
      handle: "student@berkeley.edu",
    });
  });
});

describe("isDirectThreadId", () => {
  it("tells one-to-one chats from group chats", () => {
    assert.equal(isDirectThreadId(DM_THREAD), true);
    assert.equal(isDirectThreadId(GROUP_THREAD), false);
  });
});

describe("decideLink", () => {
  it("asks for a link when the handle isn't linked", () => {
    assert.deepEqual(decideLink(null, DM_THREAD), { kind: "needs-link" });
  });

  it("dispatches a linked student and saves a missing thread", () => {
    assert.deepEqual(decideLink({ user_id: STUDENT, thread_id: null, timezone: "America/New_York" }, DM_THREAD), {
      kind: "dispatch",
      userId: STUDENT,
      timezone: "America/New_York",
      saveThreadId: true,
    });
  });

  it("doesn't rewrite a thread it already has", () => {
    const decision = decideLink({ user_id: STUDENT, thread_id: DM_THREAD, timezone: "America/Los_Angeles" }, DM_THREAD);
    assert.equal(decision.kind === "dispatch" && decision.saveThreadId, false);
  });

  it("saves a thread that changed", () => {
    const decision = decideLink({ user_id: STUDENT, thread_id: "imessage:old", timezone: "America/Los_Angeles" }, DM_THREAD);
    assert.equal(decision.kind === "dispatch" && decision.saveThreadId, true);
  });
});

describe("linkReply", () => {
  const NOW = new Date("2026-12-24T07:00:00Z");
  const ago = (seconds: number) => new Date(NOW.getTime() - seconds * 1000);

  it("stops minting codes once a handle holds enough live ones", () => {
    const open = (count: number) => Array.from({ length: count }, () => ago(300));
    assert.equal(linkReply([], NOW), "send");
    assert.equal(linkReply(open(MAX_OPEN_CODES_PER_HANDLE - 1), NOW), "send");
    assert.equal(linkReply(open(MAX_OPEN_CODES_PER_HANDLE), NOW), "pending");
  });

  it("sends one link for several texts in a row", () => {
    assert.equal(linkReply([ago(5)], NOW), "quiet");
    assert.equal(linkReply([ago(300), ago(59)], NOW), "quiet");
    assert.equal(linkReply([ago(61)], NOW), "send");
  });
});

describe("textCommand", () => {
  it("reads STOP and HELP sent on their own", () => {
    for (const text of ["STOP", " stop. ", "Stop all", "UNSUBSCRIBE", "CANCEL", "End", "quit", "REVOKE", "OPT-OUT", "\"STOP\"", "“Stop”", "STOP 🛑", "please stop", "stop texting me!!"]) assert.equal(textCommand(text), "stop", text);
    for (const text of ["HELP", "help!", "Info"]) assert.equal(textCommand(text), "help", text);
  });

  it("leaves sentences to the tutor", () => {
    for (const text of ["stop giving me hints", "help me with 3b", "when does the reaction stop?", "stop?", "cancel the reminder for hw 7", "end of chapter 3", "stop codon", "quit rate law", "help me", "", undefined]) {
      assert.equal(textCommand(text), null, text);
    }
  });
});

describe("daily reply cap", () => {
  it("reads a positive integer from the environment, else the default", () => {
    assert.equal(dailyReplyCap({}), DEFAULT_DAILY_REPLY_CAP);
    assert.equal(DEFAULT_DAILY_REPLY_CAP, 60);
    assert.equal(dailyReplyCap({ POLYA_IMESSAGE_DAILY_REPLY_CAP: "25" }), 25);
    assert.equal(dailyReplyCap({ POLYA_IMESSAGE_DAILY_REPLY_CAP: " 25 " }), 25);
    for (const bad of ["0", "-5", "abc", "2.5", ""]) {
      assert.equal(dailyReplyCap({ POLYA_IMESSAGE_DAILY_REPLY_CAP: bad }), DEFAULT_DAILY_REPLY_CAP, bad);
    }
  });

  it("allows up to the cap, notifies once past it, then goes quiet", () => {
    assert.equal(capDecision(1, 3), "allow");
    assert.equal(capDecision(3, 3), "allow");
    assert.equal(capDecision(4, 3), "notify");
    assert.equal(capDecision(5, 3), "silent");
  });

  it("refuses when the meter fails", () => {
    assert.equal(capDecision(null, 3), "unavailable");
  });
});

describe("fixed replies", () => {
  const MECHANICS = /\b(model|webhook|eve|photon|supabase|service role|rag|embedding|database|api)\b/i;
  const MARKDOWN = /[*#`]|\[[^\]]*\]\(/;

  it("puts the link in the link message and keeps all copy plain", () => {
    const url = "https://askpolya.com/connect/imessage?code=abc";
    const messages = [linkMessage(url), linkPendingMessage(), capReachedMessage(5, "askpolya.com"), unavailableMessage(),
      stoppedMessage(), stoppedUnlinkedMessage(), helpUnlinkedMessage("askpolya.com"), helpLinkedMessage("askpolya.com"), stopFailedMessage(), turnFailedMessage(), conversationLostMessage(), writingQuestionMessage()];
    assert.ok(messages[0]?.includes(url));
    assert.ok(messages[0]?.includes("15 minutes"));
    for (const message of messages) {
      assert.doesNotMatch(message.replace(url, ""), MECHANICS, message);
      assert.doesNotMatch(message.replace(url, ""), MARKDOWN, message);
    }
  });

  it("says when the cap resets", () => {
    assert.match(capReachedMessage(5, "askpolya.com"), /in about 5 hours/);
    assert.match(capReachedMessage(1, "askpolya.com"), /in about an hour/);
  });

  it("shows the app host without the scheme", () => {
    assert.equal(hostOf("https://askpolya.com/"), "askpolya.com");
    assert.equal(hostOf("http://localhost:3000"), "localhost:3000");
  });
});

describe("mayTextFirst", () => {
  const link = (over: object = {}) => ({ thread_id: "any;-;a", check_ins_enabled: true, ...over });

  it("holds a reminder already on its way once they stop, unlink or move numbers", () => {
    assert.equal(mayTextFirst(link(), "any;-;a", "polya-check-ins"), true);
    assert.equal(mayTextFirst(link({ check_ins_enabled: false }), "any;-;a", "polya-check-ins"), false);
    assert.equal(mayTextFirst(null, "any;-;a", "polya-check-ins"), false);
    assert.equal(mayTextFirst(link({ thread_id: null }), "any;-;a", "polya-exams"), false);
    assert.equal(mayTextFirst(link({ thread_id: "any;-;b" }), "any;-;a", "polya-plans"), false);
  });

  it("lets the team's own fix texts through without check-ins, never to another thread", () => {
    assert.equal(mayTextFirst(link({ check_ins_enabled: false }), "any;-;a", "polya-fixes"), true);
    assert.equal(mayTextFirst(null, "any;-;a", "polya-fixes"), false);
  });

  it("tells the model not to use what came before a number was connected", () => assert.match(newlyLinkedContext(), /different person/));
});
