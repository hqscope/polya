"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";

import { BookOpen, Bookmark, Presentation, X } from "lucide-react";
import ConversationHistory from "@/components/chat/ConversationHistory";
import AnswerCheck from "./AnswerCheck";
import FindInChat from "./FindInChat";
import MaterialPrompts from "./MaterialPrompts";
import QuestionStarter from "./QuestionStarter";
import StarterLinks from "./StarterLinks";
import RemoveReading from "./RemoveReading";
import WaitingReply from "./WaitingReply";
import findStyles from "./FindInChat.module.css";
import { storedVisuals } from "../../../supabase/functions/_shared/visual-turn.ts";
import { isRecordId, type MaterialSelection } from "../../../supabase/functions/_shared/material-focus.ts";
import { draftKey, readDraft, threadLocation } from "@/lib/question-draft";
import { TUTOR_MESSAGE_MAX_CHARS } from "../../../supabase/functions/_shared/tutor-limits.ts";
import { useQuestionBox, useQuestionDraft, type DraftNotice } from "./useQuestionDraft";
import { useSavedAnswers, type SavedAnswers } from "./useSavedAnswers";
import { answerIndex, messageIndex } from "@/lib/saved-answers";
import { streamTutor, type MasteryVerdict, type TutorSource } from "@/lib/sse";
import { sourceToCheck } from "@/lib/citations";
import { follow, keepsFollowing } from "@/lib/follow-scroll";
import { newestMessages } from "@/lib/newest-messages";
import { photosLeft } from "@/lib/photos";
import { findSavedReply, FINISHING_MS } from "@/lib/saved-reply";
import { track } from "@/lib/track";
import { useMathReady } from "@/components/MathText";
import MessageBubble, { type ChatMessage, type ChatVisual } from "@/components/chat/MessageBubble";
import {
  AddPhotoButton,
  pastedPhotos,
  PhotoDropZone,
  PhotoTray,
  useChatPhotos,
  type ChatPhoto,
} from "@/components/chat/Photos";
import FailedReply from "@/components/chat/FailedReply";
import RejoiningReply from "@/components/chat/RejoiningReply";
import SendButton from "@/components/chat/SendButton";
import ComposerMore from "@/components/chat/ComposerMore";
import SourceRail from "@/components/chat/SourceRail";
import SourcePanel from "@/components/viewer/SourcePanel";
import SourceSheet from "@/components/viewer/SourceSheet";
import CourseHeader from "@/components/course/CourseHeader";
import CourseReadiness from "@/components/app/CourseReadiness";
import type { Readiness } from "@/lib/course-readiness";
import type { MaterialStarter } from "@/lib/material-starters";
import { allowsKeys } from "../../../supabase/functions/_shared/material-access.ts";
import { useMediaQuery, WIDE_LAYOUT_QUERY } from "@/lib/use-media-query";
import type { RecentConversation } from "@/lib/conversations";
import { describeChatFailure, type ChatFailure } from "@/lib/chat-failure";

interface Props {
  userId: string;
  practiceId?: string;
  initialMaterial?: MaterialSelection;
  materialUnavailable?: boolean;
  courseId: string;
  courseName: string;
  readiness?: Readiness | null;
  starters?: MaterialStarter[];
  initialPolicyMode: string;
  initialConversationId?: string;
  initialAnswerId?: string;
  initialMessages?: ChatMessage[];
  /** Shown on a fresh visit so a returning student can pick one back up. */
  recentConversations?: RecentConversation[];
  /** Prefilled in the question box (e.g. a practice question to talk through); never sent for the student. */
  initialInput?: string;
}

type MasteryTurn = { phase: "start"; concept: string } | { phase: "answer"; check_id: string };

// A turn that didn't get an answer, kept so Try again can resend it as-is.
interface FailedTurn extends ChatFailure {
  text: string;
  attempt: boolean;
  mastery?: MasteryTurn;
  photos: ChatPhoto[];
}

const VERDICT_BADGE: Record<MasteryVerdict, { label: string; className: string }> = {
  pass: { label: "You've got it", className: "bg-accent-soft text-accent-ink" },
  partial: { label: "Close, one gap left", className: "bg-amber-soft text-amber" },
  fail: { label: "Not yet, keep going", className: "bg-amber-soft text-amber" },
};

const draftNotices: Record<DraftNotice, string> = {
  unavailable: "This tab couldn’t save your draft. Copy it before leaving.",
  retry_failed: "Still unsaved. Copy your question before leaving.",
  saved: "Draft saved in this tab.",
  too_long: `Shorten your question to ${TUTOR_MESSAGE_MAX_CHARS.toLocaleString("en-US")} characters to save a draft.`,
  sensitive: "Draft not saved. Check for passwords or other private details.",
  missing_reading: "Draft not saved. This reading is unavailable.",
};

export default function ChatView({
  courseId,
  userId,
  practiceId,
  initialMaterial,
  materialUnavailable,
  courseName,
  readiness,
  starters = [],
  initialPolicyMode,
  initialConversationId,
  initialAnswerId,
  initialMessages = [],
  recentConversations = [],
  initialInput = "",
}: Props) {
  const [messages, setMessages] = useState<ChatMessage[]>(initialMessages);
  const saved = useSavedAnswers(userId, courseId);
  // Only persisted replies can be linked. A find result stays in this thread.
  const [target, setTarget] = useState<{ id: string } | { message: number } | null>(
    () => initialAnswerId ? { id: initialAnswerId } : null,
  );
  const targetIndex = target && "message" in target ? target.message : messageIndex(messages, target?.id);
  const targetRef = useRef<HTMLDivElement>(null);
  const [finding, setFinding] = useState<string | null>(null);
  const [streaming, setStreaming] = useState("");
  const [streamingVisuals, setStreamingVisuals] = useState<ChatVisual[]>([]);
  // Sources for the answer currently streaming in (they arrive first).
  const [pendingSources, setPendingSources] = useState<TutorSource[]>([]);
  const [searching, setSearching] = useState(false);
  const [conversationId, setConversationId] = useState<string | undefined>(initialConversationId);
  const [policyMode, setPolicyMode] = useState(initialPolicyMode);
  // Which message's citation is highlighted — [2] in one answer must not
  // co-highlight [2] in another.
  const [activeCitation, setActiveCitation] = useState<{
    messageIndex: number;
    n: number;
  } | null>(null);
  // Which message's sources the rail shows; null = the latest answer.
  const [railIndex, setRailIndex] = useState<number | null>(() => answerIndex(messages, initialAnswerId));
  const [viewing, setViewing] = useState<TutorSource | null>(null);
  const [busy, setBusy] = useState(false);
  // The connection dropped mid-answer and Polya is looking for the finished one.
  const [rejoining, setRejoining] = useState(false);
  const [material, setMaterial] = useState(initialMaterial);
  const draft = useQuestionDraft(userId, materialUnavailable ? null :
    draftKey(courseId, initialConversationId, initialMaterial, practiceId), initialInput);
  const { change, consume, returnIfEmpty, move, startFresh } = draft;
  // Lecture Mode: what the student can see in the room right now.
  const [lectureOpen, setLectureOpen] = useState(false);
  const [boardCut, setBoardCut] = useState(false);
  const [boardText, setBoardText] = useState("");
  // An open mastery check: the next send is the student's independent answer.
  const [masteryCheckId, setMasteryCheckId] = useState<string | null>(null);
  const [checkAnswer, setCheckAnswer] = useState("");
  const input = masteryCheckId ? checkAnswer : draft.value;
  const setInput = masteryCheckId ? setCheckAnswer : change;
  // Verdict badges keyed by the assistant message index they belong to.
  const [verdicts, setVerdicts] = useState<Record<number, MasteryVerdict>>({});
  // Said once to a screen reader when a whole answer is in, never piece by piece.
  const [arrived, setArrived] = useState(false);
  const [failedTurn, setFailedTurn] = useState<FailedTurn | null>(null);
  // Photos waiting in the question box.
  const photos = useChatPhotos();
  const { release: releasePhotos, restore: restorePhotos } = photos;
  const hasPhotos = photos.items.length > 0 || photos.sketch.waiting;
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  // Off in a new chat and once the reader scrolls up, on again at the bottom.
  const following = useRef(initialMessages.length > 0);
  // An opened chat starts at its end; a reply that arrives now is held at its start.
  const replying = useRef(false);
  const mathReady = useMathReady();
  const lastScrollTop = useRef(0);
  const { inputRef, attachInput } = useQuestionBox(change);
  // From `lg` up an opened source fills the rail; below it, a bottom sheet.
  // Exactly one of them is mounted, so a source is only ever fetched once.
  const wide = useMediaQuery(WIDE_LAYOUT_QUERY);

  // Index of the newest assistant message that carries sources.
  let latestSourcedIndex: number | null = null;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]!.role === "assistant" && (messages[i]!.sources?.length ?? 0) > 0) {
      latestSourcedIndex = i;
      break;
    }
  }

  // messageIndex === messages.length refers to the answer still streaming.
  const sourcesForMessage = useCallback(
    (messageIndex: number): TutorSource[] => {
      if (messageIndex === messages.length) return pendingSources;
      return messages[messageIndex]?.sources ?? [];
    },
    [messages, pendingSources],
  );

  // Clicking a citation [n] resolves it against ITS message's sources,
  // highlights it, points the rail at that message, and opens the source.
  const openCitation = useCallback(
    (messageIndex: number, n: number) => {
      const match = sourcesForMessage(messageIndex).find((source) => source.n === n);
      if (!match) return;
      setActiveCitation({ messageIndex, n });
      setRailIndex(messageIndex === messages.length ? null : messageIndex);
      setViewing(match);
      track("citation_opened", courseId, { n });
    },
    [courseId, messages.length, sourcesForMessage],
  );

  const closeViewer = useCallback(() => {
    setViewing(null);
    setActiveCitation(null);
  }, []);

  // What the rail displays: the streaming answer's sources while streaming,
  // otherwise the selected (or latest) answer's sources.
  const railMessageIndex =
    streaming || busy ? messages.length : (railIndex ?? latestSourcedIndex ?? messages.length);
  const railSources = sourcesForMessage(railMessageIndex);
  const railIsEarlier =
    railMessageIndex !== messages.length &&
    latestSourcedIndex !== null &&
    railMessageIndex !== latestSourcedIndex;

  // The question box grows with what's typed (up to its max height, then it
  // scrolls), so a pasted problem or a Shift+Enter line stays in view.
  useLayoutEffect(() => {
    const box = inputRef.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${box.scrollHeight}px`;
  }, [input, inputRef]);

  useEffect(() => {
    if (target && targetIndex !== null) {
      // Wait until the modal has closed and the draft box has its final height.
      // Move only this conversation's scroller, never the page or source rail.
      const frame = requestAnimationFrame(() => {
        const item = targetRef.current;
        const pane = scrollRef.current;
        if (!item || !pane) return;
        item.focus({ preventScroll: true });
        // Find already scrolled to the exact text, possibly deep in a long reply.
        if ("id" in target) pane.scrollTop += item.getBoundingClientRect().top - pane.getBoundingClientRect().top - 16;
      });
      return () => cancelAnimationFrame(frame);
    }
    // Follow the answer only while the reader is at the bottom. Not a smooth
    // scroll: one restarting with every piece of text overrides the reader's own.
    // A failure is said below the last reply, so go down to it.
    if (following.current) follow(scrollRef.current, replying.current && !failedTurn);
  }, [messages, streaming, pendingSources, failedTurn, target, targetIndex]);

  useEffect(() => {
    if (!target && following.current) follow(scrollRef.current, replying.current);
  }, [mathReady, target]);

  const send = useCallback(
    async (text: string, attempt = false, mastery?: MasteryTurn, attached: ChatPhoto[] = [], again = false) => {
      const trimmed = text.trim();
      if ((!trimmed && attached.length === 0) || busy) return;

      if (messages.length === 0) track("first_question_asked", courseId);
      if (!conversationId) track("conversation_started", courseId);
      if (mastery?.phase === "start") track("mastery_check_started", courseId);

      setFailedTurn(null);
      setArrived(false);
      following.current = true;
      replying.current = true;
      releasePhotos(attached);
      const sent: ChatMessage = { role: "user", content: trimmed, photos: attached.length > 0 ? attached : undefined };
      setMessages((prev) => [...prev, sent]);
      if (mastery?.phase === "answer") setCheckAnswer("");
      else if (!attempt && mastery?.phase !== "start") consume(trimmed);
      setStreaming("");
      setStreamingVisuals([]);
      setBusy(true);
      setSearching(true);
      setFinding(null);
      setTarget(null);
      setPendingSources([]);
      setRailIndex(null);
      let assembled = "";
      let visuals: ChatVisual[] = [];
      let received: TutorSource[] = [];
      let verdict: MasteryVerdict | null = null;
      let thread = conversationId;
      let settled = false;
      const controller = new AbortController();
      abortRef.current = controller;
      // A typed question goes back into the box if it doesn't get an answer;
      // the preset turns ("I'm stuck", "Check yourself") just get Try again.
      const typed = !attempt && mastery?.phase !== "start";

      // The finished (or stopped) answer, with the visuals that arrived whole.
      const answer = (id?: string): ChatMessage => {
        const shown = visuals.filter((v) => v.spec !== null);
        return { role: "assistant", content: assembled, sources: received, id, visuals: shown.length > 0 ? shown : undefined };
      };

      const finish = () => {
        settled = true;
        abortRef.current = null;
        setStreaming("");
        setStreamingVisuals([]);
        setPendingSources([]);
        setRejoining(false);
        setBusy(false);
      };

      const keepThread = () => {
        if (thread && !controller.signal.aborted && window.location.pathname === `/app/courses/${courseId}`) {
          move(draftKey(courseId, thread, material));
          window.history.replaceState(null, "", threadLocation(courseId, thread, material));
        }
      };

      // Shows the answer Polya saved for this turn, if there is one. A check needs more than its saved text.
      const recover = async (forMs: number) => {
        if (!thread || mastery) return false;
        const from = thread;
        const reply = await findSavedReply({
          look: () => newestMessages(from, controller.signal),
          asked: trimmed,
          known: new Set(messages.flatMap((message) => message.id ?? [])),
          forMs,
          signal: controller.signal,
        });
        if (!reply || controller.signal.aborted) return false;
        keepThread();
        const shown = storedVisuals(reply.meta);
        setMessages((prev) => [...prev, {
          role: "assistant",
          content: reply.content,
          id: reply.id,
          sources: Array.isArray(reply.sources) ? reply.sources as TutorSource[] : [],
          visuals: shown.length > 0 ? shown : undefined,
        }]);
        setArrived(true);
        finish();
        return true;
      };

      // The turn didn't get an answer: take its bubble back out of the thread,
      // return a typed question to the box, and show the notice in the reply
      // slot. Partial text from a dropped answer is discarded with it.
      const giveBack = () => {
        setMessages((prev) => (prev[prev.length - 1] === sent ? prev.slice(0, -1) : prev));
        if (typed) {
          if (mastery?.phase === "answer") setCheckAnswer((current) => (current.trim() ? current : trimmed));
          else if (!controller.signal.aborted || abortRef.current === controller) returnIfEmpty(trimmed);
          restorePhotos(attached);
        }
      };

      const fail = (code?: string, message?: string) => {
        giveBack();
        const failure = describeChatFailure({
          code,
          message,
          offline: typeof navigator !== "undefined" && navigator.onLine === false,
          questionInBox: typed,
        });
        setFailedTurn({ ...failure, text: trimmed, attempt, mastery, photos: attached });
        finish();
      };

      // An answer that finished after the last try gave up is shown, not asked for twice.
      if (again && await recover(0)) return;

      let opened = false;
      try {
        await streamTutor(
          {
            course_id: courseId,
            message: trimmed,
            ...(attached.length > 0 ? { images: attached.map((photo) => photo.path) } : {}),
            conversation_id: conversationId,
            ...(material ? { material: {
              source_id: material.source_id,
              ...(material.unit_id ? { unit_id: material.unit_id } : {}),
            } } : {}),
            attempt,
            mastery,
            context: lectureOpen && boardText.trim() ? boardText.trim() : undefined,
          },
          {
            onSources: (payload) => {
              opened = true;
              received = payload.sources;
              setPendingSources(payload.sources);
              setSearching(false);
              if (isRecordId(payload.conversation_id)) {
                thread = payload.conversation_id;
                setConversationId(thread);
              }
              setPolicyMode(payload.policy_mode);
              setBoardCut(Boolean(payload.live_context?.truncated));
              setActiveCitation(null);
            },
            onDelta: (delta) => {
              assembled += delta;
              setStreaming(assembled);
            },
            onVisualPending: ({ index, offset }) => {
              visuals = [...visuals, { index, offset, spec: null }];
              setStreamingVisuals(visuals);
            },
            onVisual: ({ index, offset, spec }) => {
              visuals = [...visuals.filter((v) => v.index !== index), { index, offset, spec }];
              setStreamingVisuals(visuals);
            },
            onVisualError: (index) => {
              visuals = visuals.filter((v) => v.index !== index);
              setStreamingVisuals(visuals);
            },
            onMastery: (payload) => {
              verdict = payload.verdict;
            },
            onDone: (payload) => {
              if (settled) return;
              if (payload.message_id) keepThread();
              setMessages((prev) => {
                if (verdict) {
                  setVerdicts((v) => ({ ...v, [prev.length]: verdict! }));
                }
                return [...prev, answer(payload.message_id ?? undefined)];
              });
              if (mastery?.phase === "start" && payload.mastery_check_id) {
                setMasteryCheckId(payload.mastery_check_id);
              }
              if (mastery?.phase === "answer" && verdict) {
                setMasteryCheckId(null);
              }
              setArrived(true);
              finish();
            },
            onError: (message, code) => {
              if (!settled) fail(code, message);
            },
          },
          controller.signal,
        );
      } catch {
        // Cut off or stopped, the same as a stream that ends early.
      }
      if (settled) return;
      if (opened && !controller.signal.aborted) {
        setRejoining(true);
        if (await recover(FINISHING_MS)) return;
      }
      if (!controller.signal.aborted) {
        fail();
        return;
      }
      // Stopped: keep what's arrived so far. Stopped before any text, the
      // turn is undone and a typed question goes back into the box.
      if (assembled.trim() || visuals.some((v) => v.spec !== null)) {
        setMessages((prev) => [...prev, answer()]);
      } else {
        giveBack();
      }
      finish();
    },
    [busy, courseId, conversationId, messages, lectureOpen, boardText, releasePhotos, restorePhotos, material, consume, move, returnIfEmpty],
  );

  const stop = useCallback(() => abortRef.current?.abort(), []);

  // Back to a blank question box. A resumed conversation lives in the URL
  // (`?c=`), so leaving it remounts the page fresh; a conversation started on
  // this visit is cleared in place.
  const router = useRouter();
  const startNewConversation = useCallback(() => {
    setFinding(null);
    if (initialConversationId || initialMaterial || materialUnavailable || practiceId) {
      router.push(`/app/courses/${courseId}`);
      return;
    }
    following.current = false;
    scrollRef.current?.scrollTo({ top: 0 });
    setMessages([]);
    setTarget(null);
    setStreaming("");
    setStreamingVisuals([]);
    setPendingSources([]);
    setConversationId(undefined);
    setActiveCitation(null);
    setRailIndex(null);
    setViewing(null);
    setMasteryCheckId(null);
    setCheckAnswer("");
    setBoardText("");
    setBoardCut(false);
    setLectureOpen(false);
    for (const photo of photos.items) photos.remove(photo.id);
    setVerdicts({});
    setFailedTurn(null);
    window.history.replaceState(null, "", `/app/courses/${courseId}`);
    startFresh(draftKey(courseId));
    inputRef.current?.focus();
  }, [courseId, initialConversationId, initialMaterial, materialUnavailable, photos, practiceId, router, startFresh, inputRef]);

  const retry = useCallback(() => {
    if (!failedTurn) return;
    void send(failedTurn.text, failedTurn.attempt, failedTurn.mastery, photosLeft(failedTurn.photos, photos.ready), true);
  }, [failedTurn, photos.ready, send]);

  // Leaving the course mid-answer stops the stream.
  useEffect(() => () => {
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);

  // "Check yourself": the tutor poses one related question to try unaided.
  const startMasteryCheck = useCallback(() => {
    const lastUserMessage = [...messages].reverse().find((m) => m.role === "user");
    const concept = (lastUserMessage?.content.trim() || courseName).slice(0, 80);
    void send("Give me one to try on my own.", false, { phase: "start", concept });
  }, [messages, courseName, send]);

  const assistantTurns = messages.filter((m) => m.role === "assistant").length;
  const answeringCheck = masteryCheckId !== null;

  // The question box's own send: what's typed plus any photos, once they've finished adding.
  const submitTyped = () => {
    if (photos.uploading) return;
    void send(
      input,
      false,
      answeringCheck ? { phase: "answer", check_id: masteryCheckId! } : undefined,
      photos.ready,
    );
  };

  // A passage's question can be widened to its whole file. What's typed or added comes along.
  const wholeFile = material?.unit_id ? { source_id: material.source_id, title: material.title, noun: material.noun } : null;
  const wholeFileHref = wholeFile && (conversationId ? threadLocation(courseId, conversationId, wholeFile)
    : `/app/courses/${courseId}?source=${wholeFile.source_id}`);
  const askWholeFile = (event: MouseEvent) => {
    if (!wholeFile || !wholeFileHref || ((draft.pristine || !input.trim()) && !hasPhotos && !boardText.trim())) return;
    event.preventDefault();
    const key = draftKey(courseId, conversationId, wholeFile);
    // That file already has a draft of its own, so neither one is replaced.
    if (readDraft(userId, key)) {
      window.open(wholeFileHref, "_blank", "noopener");
      return;
    }
    move(key);
    setMaterial(wholeFile);
    window.history.replaceState(null, "", wholeFileHref);
    inputRef.current?.focus();
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <CourseHeader
        courseId={courseId}
        courseName={courseName}
        policyMode={policyMode}
        actions={<>
          <ConversationHistory courseId={courseId} userId={userId} current={conversationId} disabled={busy}
            onFind={messages.length > 0 ? setFinding : undefined}
            saved={saved} keepDraft={!!input.trim() || !!boardText.trim() || answeringCheck || hasPhotos || !!failedTurn}
            onResume={(target) => {
              if (busy || answeringCheck) return "Finish your current turn or check before opening a draft.";
              const status = draft.resumeStatus(target.key);
              if (status === "current") {
                requestAnimationFrame(() => inputRef.current?.focus());
                return null;
              }
              if (hasPhotos || boardText.trim() || failedTurn) {
                return "Finish your current question first. Photos, board notes and failed turns stay on this page.";
              }
              if (status === "unsaved") return "Your current question hasn’t been saved in this tab. Copy it somewhere safe or send it first.";
              window.location.assign(target.href);
              return null;
            }}
            canJump={(answer) => answer.thread === conversationId && messageIndex(messages, answer.id) !== null}
            onJump={(answer) => {
              setFinding(null);
              closeViewer();
              setRailIndex(answerIndex(messages, answer.id));
              setTarget({ id: answer.id });
              const url = new URL(window.location.href);
              url.searchParams.set("answer", answer.id);
              window.history.replaceState(null, "", url);
            }} />
          {messages.length > 0 ? (
            <button
              type="button"
              onClick={startNewConversation}
              disabled={busy}
              className="hit button-secondary h-7 shrink-0 cursor-pointer rounded-md px-[11px] text-[12.5px] disabled:cursor-default disabled:opacity-50"
            >
              <span className="lg:hidden">
                New<span className="sr-only"> chat</span>
              </span>
              <span className="hidden lg:inline">New chat</span>
            </button>
          ) : null}
        </>}
      />

      <div className="flex min-h-0 flex-1">
        <PhotoDropZone onFiles={(files) => void photos.add(files)} className="flex min-w-0 flex-1 flex-col">
          {finding !== null && (
            <FindInChat text={finding} pane={scrollRef}
              onClose={(message) => {
                setFinding(null);
                if (message === undefined) {
                  document.getElementById("chat-history")?.focus({ preventScroll: true });
                  return;
                }
                if (!viewing && messages[message].role === "assistant") setRailIndex(message);
                setTarget({ message });
              }} />
          )}
          <div
            ref={scrollRef}
            onScroll={(event) => {
              const pane = event.currentTarget;
              following.current = keepsFollowing(pane, lastScrollTop.current, following.current);
              lastScrollTop.current = pane.scrollTop;
            }}
            className={findStyles.messages + " min-h-0 flex-1 overflow-y-auto px-4 pt-[26px] pb-2.5 sm:px-7"}
          >
            <div className="mx-auto flex max-w-[660px] flex-col gap-[22px]">
              {messages.length === 0 && !streaming ? (
                <div className="flex flex-col items-center pt-16 text-center">
                  {material ? (
                    <>
                      <h2 className="mt-3 max-w-lg text-[19px] break-words">{material.title}</h2>
                      <p className="mt-2.5 max-w-sm text-[13px] leading-[1.65] text-ink2">
                        Send the question below, change it, or pick another way to start.
                      </p>
                      {!busy && !answeringCheck && (
                        <MaterialPrompts draft={draft.value} pristine={draft.pristine} onCompose={(text) => {
                          const box = inputRef.current;
                          if (text && box?.value === draft.value) change(text);
                          box?.focus();
                        }} />
                      )}
                    </>
                  ) : readiness !== undefined ? (
                    <CourseReadiness courseId={courseId} courseName={courseName} counts={readiness}
                      chat keepDraft={!!input.trim() || !!boardText.trim() || hasPhotos || !!failedTurn} />
                  ) : (
                    <>
                      <h2 className="mt-3 text-[19px]">What are you working on?</h2>
                      {materialUnavailable ? (
                        <p role="status" className="mt-3 max-w-sm rounded-lg bg-rail p-3 text-[13px] text-ink2">
                          That reading isn’t available here. <Link href={`/app/courses/${courseId}/materials`} className="font-semibold text-accent-ink underline">Choose another in Materials</Link>.
                        </p>
                      ) : (
                        <p className="mt-2.5 max-w-sm text-[13px] leading-[1.65] text-ink2">
                          Ask about a concept, a reading, or a problem you&apos;re stuck on.
                          Polya answers from your course and works through it with you.
                        </p>
                      )}
                    </>
                  )}

                  {readiness && readiness.ready > 0 && !conversationId && !practiceId && !initialMaterial &&
                    !materialUnavailable && !lectureOpen && !boardText && !hasPhotos && !busy && !failedTurn && !answeringCheck && (
                    <>
                      {!input && <StarterLinks courseId={courseId} starters={starters} />}
                      <QuestionStarter occupied={input.length > 0} onCompose={(question) => {
                        if (question && !input && !inputRef.current?.value) returnIfEmpty(question);
                        inputRef.current?.focus();
                      }} />
                    </>
                  )}

                  {!material && !failedTurn && recentConversations.length > 0 ? (
                    <section
                      aria-labelledby="recent-conversations"
                      className="mt-9 flex w-full max-w-sm flex-col gap-2 text-left"
                    >
                      <h3 id="recent-conversations" className="eyebrow m-0 px-0.5 font-[650]">
                        Recent chats
                      </h3>
                      <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                        {recentConversations.map((conversation) => (
                          <li key={conversation.id}>
                            <Link
                              href={`/app/courses/${courseId}?c=${conversation.id}`}
                              className="flex items-baseline gap-3 rounded-lg border border-line bg-surface px-3 py-2.5 shadow-card hover:border-accent"
                            >
                              <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink">
                                {conversation.title}
                              </span>
                              <span className="shrink-0 text-[11px] text-ink3">
                                {conversation.when}
                              </span>
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </section>
                  ) : null}
                </div>
              ) : null}

              {messages.map((message, i) => (
                <div key={i} ref={targetIndex === i ? targetRef : null} data-chat-message={message.role}
                  tabIndex={targetIndex === i ? -1 : undefined}
                  role={targetIndex === i ? "group" : undefined}
                  aria-label={targetIndex === i ? message.role === "assistant" ? "Selected answer" : "Selected question" : undefined}
                  className={`flex flex-col gap-2 ${targetIndex === i && finding === null ? "rounded-lg ring-1 ring-accent/50 ring-offset-4 ring-offset-surface outline-none" : ""}`}>
                  <h2 className="sr-only">{message.role === "user" ? "You said" : "Polya said"}</h2>
                  {verdicts[i] ? (
                    <span
                      className={`self-start rounded-md px-2 py-[3px] text-[11px] font-bold uppercase tracking-[0.06em] ${VERDICT_BADGE[verdicts[i]!].className}`}
                    >
                      {VERDICT_BADGE[verdicts[i]!].label}
                    </span>
                  ) : null}
                  <MessageBubble
                    message={message}
                    conversationId={conversationId ?? null}
                    messageIndex={i}
                    onCiteClick={openCitation}
                    activeCitation={activeCitation?.messageIndex === i ? activeCitation.n : null}
                  />
                  {message.role === "assistant" && isRecordId(message.id) && conversationId ? (
                    <div className="flex flex-wrap items-center gap-x-1 text-xs">
                      <SaveAnswer id={message.id} saved={saved} />
                      <AnswerCheck text={message.content} latest={i === messages.length - 1} busy={busy || answeringCheck}
                        onSource={sourceToCheck(message.sources) ? () => openCitation(i, sourceToCheck(message.sources)!.n) : undefined}
                        onAsk={(question) => void send(question)} />
                    </div>
                  ) : null}
                </div>
              ))}
              {target && targetIndex === null && (
                <p role="status" className="m-0 rounded-lg bg-rail p-3 text-[13px] text-ink2">
                  That message isn’t available in this chat.
                </p>
              )}

              {busy && !rejoining && !streaming && streamingVisuals.length === 0 ? (
                <WaitingReply searching={searching} photo={Boolean(messages.at(-1)?.photos)} sources={pendingSources}
                  onOpen={(n) => openCitation(messages.length, n)} />
              ) : null}

              {streaming || streamingVisuals.length > 0 ? (
                <MessageBubble
                  message={{ role: "assistant", content: streaming, visuals: streamingVisuals }}
                  messageIndex={messages.length}
                  onCiteClick={openCitation}
                  activeCitation={
                    activeCitation?.messageIndex === messages.length ? activeCitation.n : null
                  }
                  caret
                />
              ) : null}

              {rejoining ? <RejoiningReply /> : null}
              <p role="status" className="sr-only">{arrived ? "Polya answered." : ""}</p>

              {failedTurn && !busy ? (
                <FailedReply message={failedTurn.message} onRetry={!failedTurn.canRetry ? undefined : (byKeyboard) => {
                  if (byKeyboard) inputRef.current?.focus();
                  retry();
                }} />
              ) : null}
            </div>
          </div>

          <div className="shrink-0 px-2 pt-2 pb-2 sm:px-7 sm:pb-[18px]">
            <form
              onSubmit={(event) => {
                event.preventDefault();
                submitTyped();
              }}
              className="mx-auto flex max-w-[660px] flex-col gap-[7px] rounded-[10px] border border-line bg-surface px-2.5 py-[9px] shadow-card focus-within:border-ink3"
            >
              {material ? (
                <div className="flex min-w-0 items-center gap-2 rounded-lg bg-accent-soft py-1 pr-1 pl-2 text-[12px] text-accent-ink">
                  <BookOpen size={15} aria-hidden className="shrink-0" />
                  <span className="min-w-0 flex-1 truncate" title={material.title}>
                    {material.unit_id ? "Passage" : material.noun}{material.page ? ` · p. ${material.page}` : ""} · {material.title}
                  </span>
                  {wholeFileHref && !busy && !answeringCheck ? (
                    <Link href={wholeFileHref} prefetch={false} onClick={askWholeFile}
                      className="inline-flex min-h-8 shrink-0 items-center rounded-md px-1.5 font-semibold underline hover:bg-surface">
                      Use whole file
                    </Link>
                  ) : null}
                  <RemoveReading noun={material.unit_id ? "Passage" : material.noun} disabled={busy || answeringCheck} remove={draft.removeReading}
                    onRemoved={() => {
                      setMaterial(undefined);
                      setFailedTurn(null);
                      const url = new URL(window.location.href);
                      url.searchParams.delete("source");
                      url.searchParams.delete("unit");
                      url.searchParams.delete("start");
                      window.history.replaceState(null, "", url);
                      inputRef.current?.focus();
                    }} />
                </div>
              ) : null}
              {lectureOpen ? (
                <div className="flex flex-col gap-1 rounded-md bg-accent-soft/40 px-1.5 pt-1.5 pb-1">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="board-text"
                      className="text-[10.5px] font-semibold uppercase tracking-wide text-accent-ink"
                    >
                      On the board
                    </label>
                    <button type="button" aria-label="Close In class now"
                      onClick={() => { setLectureOpen(false); inputRef.current?.focus(); }}
                      className="-my-1 flex size-8 cursor-pointer items-center justify-center rounded-md text-accent-ink hover:bg-accent-soft">
                      <X size={15} aria-hidden />
                    </button>
                  </div>
                  <p id="board-help" className="m-0 text-[12px] leading-normal text-ink2">
                    Polya explains using the example from class.
                  </p>
                  <textarea
                    id="board-text"
                    aria-describedby="board-help"
                    value={boardText}
                    onChange={(event) => { setBoardText(event.target.value); setBoardCut(false); }}
                    rows={2}
                    placeholder="Type the example here"
                    className="max-h-[120px] resize-none border-none bg-transparent px-0.5 text-[12.5px] leading-normal outline-none placeholder:text-ink3"
                  />
                  {boardCut ? (
                    <p role="status" className="m-0 px-0.5 text-[12px] text-amber">
                      That was too long to read in full, so Polya used only the start. Keep the part you&apos;re asking about.
                    </p>
                  ) : null}
                </div>
              ) : null}
              <PhotoTray photos={photos} />
              {!answeringCheck && draft.notice && (
                <div className="flex items-center justify-between gap-2 rounded-md bg-rail px-2 py-1 text-[12px] text-ink2">
                  <span role="status">{draftNotices[draft.notice]}</span>
                  {(draft.notice === "unavailable" || draft.notice === "retry_failed") && (
                    <button type="button" className="min-h-11 shrink-0 cursor-pointer px-1 font-semibold text-ink underline"
                      onClick={() => { draft.retrySaving(); inputRef.current?.focus(); }}>
                      Retry saving
                    </button>
                  )}
                </div>
              )}
              {!answeringCheck && draft.restored ? (
                <div className="flex items-center justify-between gap-2 rounded-md bg-rail px-2 text-[12px] text-ink2">
                  <span role="status">Draft restored from this tab</span>
                  <button type="button" className="min-h-8 cursor-pointer font-semibold text-ink underline"
                    onClick={() => { draft.change(""); inputRef.current?.focus(); }}>
                    Discard draft
                  </button>
                </div>
              ) : null}
              <textarea
                ref={attachInput}
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    submitTyped();
                  }
                }}
                onPaste={(event) => {
                  const pasted = pastedPhotos(event);
                  if (pasted.length === 0) return;
                  event.preventDefault();
                  void photos.add(pasted);
                }}
                rows={1}
                aria-label="Ask about your course"
                placeholder={
                  answeringCheck
                    ? "Try it on your own, then send your answer"
                    : "Ask about your course…"
                }
                className="max-h-[120px] min-h-[22px] resize-none border-none bg-transparent px-1 pt-1 text-[13.5px] leading-normal outline-none placeholder:text-ink3"
              />
              <div className="relative flex flex-wrap items-center gap-1.5 sm:gap-2.5">
                <AddPhotoButton photos={photos} disabled={busy} compact={messages.length > 0} />
                <ComposerMore photos={photos} disabled={busy} compact={messages.length > 0} extra={answeringCheck ? undefined : {
                  name: "board", label: "In class now", detail: "Ask using the example on the board", Icon: Presentation,
                  onSelect: () => {
                    setLectureOpen(true);
                    requestAnimationFrame(() => document.getElementById("board-text")?.focus());
                  },
                }} />
                {answeringCheck ? (
                  <>
                    <span className="min-w-0 truncate text-[11px] font-semibold text-accent-ink">
                      Checking yourself: answer without Polya&apos;s help.
                    </span>
                    <button
                      type="button"
                      onClick={() => { setCheckAnswer(""); setMasteryCheckId(null); }}
                      className="shrink-0 cursor-pointer text-[11px] text-ink3 underline hover:text-ink"
                    >
                      skip the check
                    </button>
                  </>
                ) : (
                  <>
                    {messages.length > 0 ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void send("I'm stuck. Can you give me the next step?", true)}
                        className="tap min-h-[26px] shrink-0 cursor-pointer rounded-md border border-line px-2.5 text-[12px] font-semibold text-ink2 hover:border-accent hover:bg-accent-soft hover:text-accent-ink disabled:cursor-default disabled:opacity-40"
                      >
                        I&apos;m stuck
                      </button>
                    ) : null}
                    {assistantTurns >= 2 ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={startMasteryCheck}
                        title="Polya gives you a related question to solve on your own"
                        className="tap min-h-[26px] shrink-0 cursor-pointer rounded-md border border-line px-2.5 text-[12px] font-semibold text-ink2 hover:border-accent hover:bg-accent-soft hover:text-accent-ink disabled:cursor-default disabled:opacity-40"
                      >
                        Check yourself
                      </button>
                    ) : null}
                    {messages.length === 0 && !allowsKeys(policyMode) ? (
                      <span className="hidden text-[11px] text-ink2 sm:block">
                        Hints first. Polya won&apos;t just hand you the answer.
                      </span>
                    ) : null}
                  </>
                )}
                <SendButton
                  busy={busy}
                  disabled={(!input.trim() && photos.ready.length === 0) || photos.uploading}
                  onStop={stop}
                />
              </div>
            </form>
          </div>
        </PhotoDropZone>

        {viewing || latestSourcedIndex !== null || pendingSources.length > 0 ? <aside className="hidden min-h-0 w-[320px] shrink-0 flex-col border-l border-line bg-rail lg:flex">
          {viewing && wide ? (
            <SourcePanel source={viewing} onBack={closeViewer} />
          ) : (
            <>
              <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line-soft px-3.5">
                <span className="text-[10.5px] font-bold uppercase tracking-[0.1em] text-ink3">
                  Sources
                </span>
                {railIsEarlier ? (
                  <button
                    type="button"
                    onClick={() => setRailIndex(null)}
                    className="cursor-pointer text-[10.5px] text-ink3 underline hover:text-ink"
                    title="Showing sources from an earlier answer"
                  >
                    earlier answer · back to latest
                  </button>
                ) : null}
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto px-3 pt-2.5 pb-3.5">
                <SourceRail
                  sources={railSources}
                  activeCitation={
                    activeCitation?.messageIndex === railMessageIndex ? activeCitation.n : null
                  }
                  onSelect={(n) => openCitation(railMessageIndex, n)}
                />
              </div>
            </>
          )}
        </aside> : null}
      </div>

      {viewing && !wide ? <SourceSheet source={viewing} onClose={closeViewer} /> : null}
    </div>
  );
}

function SaveAnswer({ id, saved }: { id: string; saved: SavedAnswers }) {
  const active = saved.ids.includes(id);
  return (
    <div className="flex flex-wrap items-center gap-x-2 text-xs">
      <button type="button" aria-label="Save answer" aria-pressed={active}
        className="-ml-1.5 flex min-h-8 items-center gap-1.5 rounded-md px-1.5 font-medium text-ink2 hover:bg-rail aria-pressed:text-accent-ink"
        title={active ? "Remove from saved answers" : "Save to History"}
        onClick={() => saved.change(id, !active)}>
        <Bookmark size={14} fill={active ? "currentColor" : "none"} aria-hidden />
        {active ? "Saved in History" : "Save answer"}
      </button>
      {saved.error?.id === id && <span role="status" className="text-amber">{saved.error.message}</span>}
    </div>
  );
}
