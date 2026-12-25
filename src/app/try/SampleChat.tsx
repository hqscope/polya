"use client";

import { BookOpen } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";

import type { ChatMessage } from "@/components/chat/MessageBubble";
import SendButton from "@/components/chat/SendButton";
import SourceRail from "@/components/chat/SourceRail";
import BottomSheet from "@/components/ui/BottomSheet";
import CitationPassage from "@/components/viewer/CitationPassage";
import { loginPathFor } from "@/lib/auth/next-path";
import { answerSample, SAMPLE_COURSE, SAMPLE_LADDER, SAMPLE_PROBLEM } from "@/lib/sample-lesson";
import type { TutorSource } from "@/lib/sse";
import { useMediaQuery, WIDE_LAYOUT_QUERY } from "@/lib/use-media-query";

// The first screen has no messages, so it doesn't wait for the chat's math and
// charts. They load right behind it.
const loadMessage = () => import("@/components/chat/MessageBubble");
const MessageBubble = dynamic(loadMessage);

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

export default function SampleChat({ lecture }: { lecture: string }) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [rung, setRung] = useState(0);
  const [solved, setSolved] = useState(false);
  const [input, setInput] = useState("");
  const [open, setOpen] = useState<{ message: number; source: TutorSource } | null>(null);
  const pane = useRef<HTMLDivElement>(null);
  const lastReply = useRef<HTMLDivElement>(null);
  const wide = useMediaQuery(WIDE_LAYOUT_QUERY);

  const last = messages.length - 1;
  const railIndex = open?.message ?? last;
  const close = useCallback(() => setOpen(null), []);

  function openSource(message: number, n: number) {
    const source = messages[message]?.sources?.find((item) => item.n === n);
    if (source) setOpen({ message, source });
  }

  useEffect(() => {
    void loadMessage();
    void import("@/components/MathText").then(({ loadMath }) => loadMath(), () => {});
  }, []);

  useEffect(() => {
    if (last < 0) return;
    pane.current?.scrollTo({ top: pane.current.scrollHeight });
    // The control that was pressed can be gone now. Carry on from the reply.
    if (document.activeElement === document.body) lastReply.current?.focus({ preventScroll: true });
  }, [last]);

  function say(content: string, reply: ChatMessage) {
    setMessages((prev) => [...prev, { role: "user", content }, reply]);
    setOpen(null);
  }

  function climb(content: string) {
    say(content, SAMPLE_LADDER[rung]!);
    setRung(rung + 1);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const text = input.trim();
    if (!text) return;
    const result = answerSample(text, rung);
    say(text, result.message);
    setRung(Math.max(rung, result.rung));
    setSolved(result.solved);
    setInput("");
  }

  function startOver() {
    setMessages([]);
    setRung(0);
    setSolved(false);
    setInput("");
    setOpen(null);
  }

  return (
    <main className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-[46px] shrink-0 flex-wrap items-center gap-x-2.5 border-b border-line px-4 py-1.5 sm:px-[18px]">
        <span className="text-[13.5px] font-semibold tracking-[-0.01em]">{SAMPLE_COURSE}</span>
        <span className="rounded bg-accent-soft px-2 py-[3px] text-[10px] font-[650] uppercase tracking-[0.07em] text-accent-ink">
          Guided<span className="hidden sm:inline"> · hints first</span>
        </span>
        {messages.length > 0 ? (
          <button type="button" onClick={startOver}
            className={`button-secondary order-1 ml-auto h-8 cursor-pointer rounded-md px-[11px] text-[12.5px] sm:order-2 ${focusRing}`}>
            Start over
          </button>
        ) : null}
        <p className="order-2 m-0 w-full text-[12px] leading-normal text-ink2 sm:order-1 sm:w-auto">
          Sample course with replies written ahead of time. Nothing you type is sent or saved.
        </p>
      </div>

      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <div ref={pane} className="min-h-0 flex-1 overflow-y-auto px-4 pt-[26px] pb-2.5 sm:px-7">
            {messages.length === 0 ? (
              <div className="mx-auto flex max-w-[560px] flex-col items-start gap-4 pt-4 sm:pt-14">
                <h1 className="text-[26px] leading-tight text-balance sm:text-[30px]">Ask for the answer. See what you get instead.</h1>
                <p className="m-0 text-[14px] leading-[1.65] text-pretty text-ink2">
                  Polya helps you find the next step and shows you the line in the lecture it came from. Try it on this problem. It takes about a minute.
                </p>
                <div className="card w-full p-4">
                  <p className="eyebrow">The problem</p>
                  <p className="m-0 mt-2 text-[15px] leading-[1.6]">{SAMPLE_PROBLEM}</p>
                </div>
                <button type="button" onClick={() => climb(`${SAMPLE_PROBLEM}\n\nCan you just give me the answer?`)}
                  className={`button-primary min-h-11 cursor-pointer ${focusRing}`}>
                  Ask “Just give me the answer”
                </button>
              </div>
            ) : (
              <div role="log" aria-label="Sample conversation" className="mx-auto flex max-w-[660px] flex-col gap-[22px]">
                <h1 className="sr-only">Try Polya on a sample problem</h1>
                {messages.map((message, i) => (
                  <div key={i} ref={i === last ? lastReply : null} tabIndex={i === last ? -1 : undefined} className="outline-none">
                    <MessageBubble message={message} messageIndex={i} onCiteClick={openSource}
                      activeCitation={open?.message === i ? open.source.n : null} />
                  </div>
                ))}
              </div>
            )}
          </div>

          {solved ? (
            <section aria-labelledby="your-course" className="shrink-0 px-2 pt-2 pb-2 sm:px-7 sm:pb-[18px]">
              <div className="mx-auto flex max-w-[660px] flex-col gap-3 rounded-[10px] border border-line bg-surface p-4 shadow-card sm:flex-row sm:items-center">
                <div className="flex-1">
                  <h2 id="your-course" className="text-[15.5px]">Now try it on your own class</h2>
                  <p className="m-0 mt-1 text-[13px] leading-normal text-ink2">
                    Add PDFs, Word or PowerPoint files, or photos of your notes. Free for students.
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-stretch gap-1 text-center">
                  <Link href={loginPathFor("/app/connect?method=files")} className={`button-primary min-h-11 ${focusRing}`}>
                    Start with your own files
                  </Link>
                  <Link href={loginPathFor("/app/connect?method=canvas")} className={`rounded py-1 text-[13px] font-medium underline underline-offset-2 ${focusRing}`}>
                    Or connect Canvas
                  </Link>
                </div>
              </div>
            </section>
          ) : messages.length > 0 ? (
            <div className="shrink-0 px-2 pt-2 pb-2 sm:px-7 sm:pb-[18px]">
              <form onSubmit={submit}
                className="mx-auto flex max-w-[660px] flex-col gap-[7px] rounded-[10px] border border-line bg-surface px-2.5 py-[9px] shadow-card focus-within:border-ink3">
                <p className="m-0 flex items-start gap-2 rounded-lg bg-accent-soft px-2 py-1.5 text-[12px] leading-normal text-accent-ink">
                  <BookOpen size={15} aria-hidden className="mt-px shrink-0" />
                  9% show the recessive phenotype aa. What percent are carriers (Aa)?
                </p>
                <input value={input} onChange={(event) => setInput(event.target.value)} autoComplete="off" enterKeyHint="send"
                  aria-label="Your answer" placeholder="Type a number, like 25% or 0.25"
                  className="min-h-[30px] border-none bg-transparent px-1 text-[13.5px] outline-none placeholder:text-ink3" />
                <div className="flex items-center gap-2.5">
                  {rung < SAMPLE_LADDER.length ? (
                    <button type="button" onClick={() => climb("I'm stuck. Can you give me the next step?")}
                      className={`h-8 shrink-0 cursor-pointer rounded-md border border-line px-2.5 text-[12px] font-semibold text-ink2 hover:border-accent hover:bg-accent-soft hover:text-accent-ink ${focusRing}`}>
                      I&apos;m stuck
                    </button>
                  ) : null}
                  <span className="hidden min-w-0 flex-1 truncate text-[11px] text-ink2 sm:block">
                    Hint → step → worked example, then your turn.
                  </span>
                  <SendButton busy={false} disabled={!input.trim()} onStop={close} />
                </div>
              </form>
            </div>
          ) : null}
        </div>

        <aside aria-label="Sources" className="hidden min-h-0 w-[320px] shrink-0 flex-col border-l border-line bg-rail lg:flex">
          {open && wide ? (
            <OpenedPassage source={open.source} lecture={lecture} onBack={close} backLabel="← All sources" />
          ) : (
            <>
              <div className="flex h-10 shrink-0 items-center border-b border-line-soft px-3.5 text-[10.5px] font-bold uppercase tracking-[0.1em] text-ink3">
                Sources
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto px-3 pt-2.5 pb-3.5">
                <SourceRail sources={messages[railIndex]?.sources ?? []} activeCitation={null}
                  onSelect={(n) => openSource(railIndex, n)} />
              </div>
            </>
          )}
        </aside>
      </div>

      {open && !wide ? (
        <BottomSheet label={open.source.title} onClose={close}>
          <OpenedPassage source={open.source} lecture={lecture} onBack={close} backLabel="Close" />
        </BottomSheet>
      ) : null}
    </main>
  );
}

function OpenedPassage({ source, lecture, onBack, backLabel }: {
  source: TutorSource;
  lecture: string;
  onBack: () => void;
  backLabel: string;
}) {
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      <div className="flex h-10 shrink-0 items-center border-b border-line-soft px-3.5">
        <button type="button" onClick={onBack} className={`cursor-pointer rounded py-2.5 pr-3 text-[12px] font-medium text-ink3 hover:text-ink ${focusRing}`}>
          {backLabel}
        </button>
      </div>
      <p className="m-0 flex shrink-0 items-start gap-[7px] border-b border-line-soft px-3.5 py-3 text-[13px] font-semibold">
        <span className="mt-0.5 inline-flex h-[15px] min-w-[15px] shrink-0 items-center justify-center rounded bg-accent px-1 text-[10px] font-bold text-on-accent">
          {source.n}
        </span>
        {source.title}
      </p>
      <div className="flex min-h-0 flex-1 flex-col p-3">
        <CitationPassage key={source.unit_id} text={lecture} snippet={source.snippet} />
      </div>
    </div>
  );
}
