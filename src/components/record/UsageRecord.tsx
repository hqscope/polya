"use client";

import { Copy, Printer } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import RichText from "@/components/chat/RichText";
import MathText from "@/components/MathText";
import { useReadingHistory } from "@/components/materials/useReadingHistory";
import { photoLinks } from "@/lib/photos";
import { recordReplies } from "@/lib/record-replies";
import {
  inDates, modesLine, recordText, recordZone, REPLY_UNCITED, type PracticeRecord, type RecordConversation, type RecordTurn,
} from "@/lib/usage-record";
import styles from "./UsageRecord.module.css";

const never = () => () => {};
const READINGS = "readings";
const DATE = "h-10 min-w-0 rounded-lg border border-line bg-surface px-2.5 text-[13px] focus:border-accent";

interface Props {
  userId: string;
  courseId: string;
  courseName: string;
  files: { id: string; title: string }[];
  /** Set when the page covers one conversation. */
  conversationId?: string;
  /** Without Polya's own words, which are fetched when the student includes them. */
  conversations: RecordConversation[];
  practice: PracticeRecord[];
}

type Zone = ReturnType<typeof recordZone>;

/** Null while links to the student's photos are on their way. */
function useRecordPhotos(conversations: readonly RecordConversation[]) {
  const paths = useMemo(() => conversations.flatMap(({ turns }) =>
    turns.flatMap((turn) => (turn.by === "student" ? turn.photos : []))), [conversations]);
  const [links, setLinks] = useState<Record<string, string> | null>(paths.length ? null : {});
  useEffect(() => {
    if (!paths.length) return;
    let cancelled = false;
    void photoLinks(paths).catch(() => null).then((found) => {
      if (!cancelled) setLinks(found ?? {});
    });
    return () => {
      cancelled = true;
    };
  }, [paths]);
  return links;
}

export default function UsageRecord({ userId, courseId, courseName, files, conversationId, conversations: brief, practice }: Props) {
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [dates, setDates] = useState({ from: "", to: "" });
  const [wanted, setWanted] = useState(false);
  const [full, setFull] = useState<RecordConversation[] | "failed" | null>(null);
  const replies = wanted && Array.isArray(full);
  const conversations = replies ? full : brief;
  const [copied, setCopied] = useState<{ text: string; ok: boolean } | null>(null);
  const [now] = useState(() => Date.now());
  const sheet = useRef<HTMLElement>(null);
  const links = useRecordPhotos(brief);
  const { history } = useReadingHistory(userId, courseId);
  // The server doesn't know the student's time zone, so the page to print waits for the browser.
  const timeZone = useSyncExternalStore(never, () => Intl.DateTimeFormat().resolvedOptions().timeZone, () => null);
  const zone = useMemo(() => (timeZone ? recordZone(timeZone) : null), [timeZone]);

  const work = useMemo(() => (zone ? inDates({ conversations, practice }, dates, zone.date) : { conversations, practice }),
    [conversations, practice, dates, zone]);

  const titles = new Map(files.map((file) => [file.id, file.title]));
  const readings = history.positions.flatMap(({ sourceId, at }) => {
    const title = titles.get(sourceId);
    const day = zone?.date(at) ?? "";
    return title && (!dates.from || day >= dates.from) && (!dates.to || day <= dates.to) ? [{ id: sourceId, title, at }] : [];
  });
  const items = [
    ...work.conversations.map(({ id, title, at }) => ({ id, title, detail: zone?.day(at) })),
    ...work.practice.map(({ examId, title, questions }) => ({
      id: examId, title: `Practice: ${title}`, detail: `${questions.length} ${questions.length === 1 ? "question" : "questions"}`,
    })),
    ...(readings.length ? [{ id: READINGS, title: "Readings I opened", detail: `${readings.length}` }] : []),
  ];
  const included = items.filter(({ id }) => !left.has(id));
  const adding = wanted && !replies;
  const all = included.length === items.length;

  if (items.length === 0 && !dates.from && !dates.to) {
    return (
      <p className="m-0 px-5 pt-9 text-center text-[13.5px] text-ink2">
        Nothing to print yet. Your chats and practice in this course will show up here.
      </p>
    );
  }

  async function includeReplies(include: boolean) {
    setWanted(include);
    if (!include || Array.isArray(full)) return;
    setFull(null);
    const loaded = await recordReplies(courseId, conversationId).catch(() => null);
    setFull(loaded ?? "failed");
    if (!loaded) setWanted(false);
  }

  async function print() {
    const images = sheet.current?.querySelectorAll("img") ?? [];
    await Promise.allSettled(Array.from(images, (image) => image.decode()));
    window.print();
  }

  const shown = work.conversations.filter(({ id }) => !left.has(id));
  const practiced = work.practice.filter(({ examId }) => !left.has(examId));
  const opened = left.has(READINGS) ? [] : readings;
  const day = (date: string) => recordZone("UTC").day(date);
  const span = dates.from && dates.to ? ` Covers ${day(dates.from)} to ${day(dates.to)}.`
    : dates.from ? ` Covers ${day(dates.from)} onward.` : dates.to ? ` Covers everything up to ${day(dates.to)}.` : "";
  const intro = "Polya is an AI study tool that works from my course materials. This page comes from my saved work in Polya. " +
    `I chose what to include.${span}${zone ? ` Made ${zone.day(now)}. Times are in ${zone.name}.` : ""}`;
  const omits = `What this page leaves out: ${replies ? "" : "Polya’s replies word for word, "}texts with Polya, ` +
    "second tries at a question I had just missed, practice on topics I removed, anything I chose not to include, and anything I did outside Polya. Polya doesn’t save whether a reply was a hint, a check or a full explanation, " +
    "so the study mode shows what it was allowed to give. This page is my own account, not proof of how I did my work.";
  const text = zone ? recordText({
    conversations: shown, practice: practiced, readings: opened, course: courseName, intro, omits, replies, zone,
  }) : "";
  const copyStatus = copied?.text === text ? (copied.ok ? "Copied" : "Your browser blocked copying. Print it instead.") : "";

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied({ text, ok: true });
    } catch {
      setCopied({ text, ok: false });
    }
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-rail print:overflow-visible print:bg-transparent">
      <div className="mx-auto flex max-w-[760px] flex-col gap-5 px-3 pt-6 pb-12 sm:px-8 print:block print:max-w-none print:p-0">
        <div className="flex flex-col gap-3 print:hidden">
          <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
            <div className="min-w-0 flex-1 basis-64">
              <h2 className="text-[21px]">How I used Polya</h2>
              <p className="mt-1.5 mb-0 text-[13px] leading-[1.65] text-ink2">
                For a course that asks how you used AI. Only you can see this page until you share it.
              </p>
            </div>
            <div className="flex gap-2">
              <button type="button" disabled={!zone || adding || included.length === 0} onClick={() => void copy()}
                className="button-secondary cursor-pointer disabled:cursor-default disabled:opacity-50">
                <Copy size={15} aria-hidden /> Copy text
              </button>
              <button type="button" disabled={!links || !zone || adding || included.length === 0} onClick={() => void print()}
                className="button-primary cursor-pointer disabled:cursor-default disabled:opacity-50">
                <Printer size={15} aria-hidden /> Print
              </button>
            </div>
          </div>
          <p role="status" className={copyStatus ? "m-0 text-[13px] text-ink2" : "sr-only"}>{copyStatus}</p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px]">
            <label className="flex items-center gap-2">From
              <input type="date" className={DATE} value={dates.from} max={dates.to || undefined}
                onChange={(event) => setDates({ ...dates, from: event.target.value })} />
            </label>
            <label className="flex items-center gap-2">To
              <input type="date" className={DATE} value={dates.to} min={dates.from || undefined}
                onChange={(event) => setDates({ ...dates, to: event.target.value })} />
            </label>
            <label className="flex min-h-10 cursor-pointer items-center gap-2">
              <input type="checkbox" className="size-4 accent-accent" checked={wanted} onChange={(event) => void includeReplies(event.target.checked)} />
              Include Polya’s full replies
            </label>
          </div>
          <p role="status" className="m-0 text-[13px] text-ink2 empty:hidden">
            {adding ? "Adding Polya’s replies…" : full === "failed" ? "Polya’s replies didn’t load. Tick the box to try again." : ""}
          </p>
          {items.length === 0 ? <p role="status" className="m-0 text-[13px] text-ink2">Nothing saved between these dates.</p> : null}
          {items.length > 1 ? (
            <fieldset className="m-0 min-w-0 rounded-[10px] border border-line bg-surface px-3.5 py-2">
              <legend className="sr-only">What to include</legend>
              <div className="flex min-h-9 items-center justify-between gap-3 text-[13px]">
                <span className="font-semibold">Untick anything to leave it out</span>
                <button type="button" onClick={() => setLeft(new Set(all ? items.map(({ id }) => id) : []))}
                  className="min-h-9 shrink-0 cursor-pointer text-[12.5px] font-semibold text-accent-ink hover:underline">
                  {all ? "Untick all" : "Tick all"}
                </button>
              </div>
              <ul className="m-0 max-h-[232px] list-none overflow-y-auto p-0">
                {items.map(({ id, title, detail }) => (
                  <li key={id}>
                    <label className="flex min-h-9 cursor-pointer items-center gap-2.5 text-[13px]">
                      <input type="checkbox" className="size-4 shrink-0 accent-accent" checked={!left.has(id)}
                        onChange={() => {
                          const next = new Set(left);
                          if (!next.delete(id)) next.add(id);
                          setLeft(next);
                        }} />
                      <span className="min-w-0 flex-1 truncate">{title}</span>
                      <span className="shrink-0 text-[12px] text-ink2">{detail}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </fieldset>
          ) : null}
        </div>

        <article ref={sheet} aria-label="Page to print"
          className={`${styles.sheet} rounded-[10px] border border-line px-5 py-6 text-[13px] leading-[1.6] sm:px-10 sm:py-9 print:border-0 print:p-0 print:text-[10.5pt]`}>
          <header className="mb-6 border-b border-line pb-4">
            <h1 className="m-0 text-[22px]">How I used Polya</h1>
            <p className="mt-1 mb-0 text-[14px] font-semibold">{courseName}</p>
            <p className="mt-2 mb-0 text-ink2">
              {intro}
            </p>
          </header>
          {zone && shown.map((conversation) => (
            <Conversation key={conversation.id} conversation={conversation} zone={zone} links={links} replies={replies} />
          ))}
          {zone && practiced.map((exam) => <Practice key={exam.examId} exam={exam} zone={zone} />)}
          {opened.length ? (
            <section className="mb-7">
              <h2 className="text-[16px]">Readings I opened</h2>
              <p className="mt-1 mb-2 text-ink2">Opened in Polya on the browser I printed this from, with the last time I read each one.</p>
              <ul className="m-0 list-disc pl-5">
                {opened.map(({ id, title, at }) => <li key={id}>{title}{zone ? `, ${zone.time(at)}` : null}</li>)}
              </ul>
            </section>
          ) : null}
          <footer className={`${styles.keep} border-t border-line pt-4 text-ink2`}>{omits}</footer>
        </article>
      </div>
    </div>
  );
}

function Conversation({ conversation, zone, links, replies }: {
  conversation: RecordConversation;
  zone: Zone;
  links: Record<string, string> | null;
  replies: boolean;
}) {
  const modes = modesLine(conversation.turns);
  return (
    <section className="mb-8">
      <h2 className="text-[16px]">{conversation.title}</h2>
      {modes ? <p className={`${styles.ask} mt-0.5 mb-0 text-ink2`}>Study mode: {modes}</p> : null}
      {conversation.turns.map((turn) => <Turn key={turn.id} turn={turn} zone={zone} links={links} replies={replies} />)}
    </section>
  );
}

function Turn({ turn, zone, links, replies }: { turn: RecordTurn; zone: Zone; links: Record<string, string> | null; replies: boolean }) {
  if (turn.by === "polya") {
    const parts = turn.parts.filter((part) => replies || part.kind !== "text");
    if (parts.length === 0 && turn.sources.length === 0) return <p className="mt-2 mb-0 text-ink2">{REPLY_UNCITED}</p>;
    return (
      <div className="mt-2 border-l-2 border-line pl-3.5">
        <h3 className="mb-1 text-[12px] font-semibold text-ink2">Polya</h3>
        {parts.map((part, i) => part.kind === "text"
          ? <RichText key={i} text={part.text} className="mb-2 flex min-w-0 flex-col gap-2 print:block print:space-y-2" />
          : part.kind === "question"
          ? <p key={i} className="mb-2 whitespace-pre-line wrap-anywhere"><MathText text={part.text} /></p>
          : <p key={i} className="mb-2 text-ink2 italic">{part.text}</p>)}
        {turn.sources.length ? (
          <p className="mb-0 text-[0.92em] text-ink2">
            <span className="font-semibold">From my course: </span>
            {turn.sources.map(({ n, label }) => `[${n}] ${label}`).join("; ")}
          </p>
        ) : null}
      </div>
    );
  }
  const when = zone.time(turn.at);
  if (turn.by === "event") {
    return <p className="mt-4 mb-0 font-semibold">{turn.text}<span className="font-normal text-ink2"> · {when}</span></p>;
  }
  return (
    <div className={`${styles.keep} ${styles.ask} mt-4`}>
      <h3 className="mb-0.5 text-[12px] font-semibold text-ink2">Me<span className="font-normal"> · {when}</span></h3>
      {turn.text.trim() ? <p className="m-0 font-medium whitespace-pre-wrap wrap-anywhere"><MathText text={turn.text} /></p> : null}
      {turn.photos.length ? (
        <div className="mt-1.5 flex flex-wrap gap-2">
          {turn.photos.map((path) => links?.[path] ? (
            // eslint-disable-next-line @next/next/no-img-element -- short-lived private links can't go through image optimization
            <img key={path} src={links[path]} alt="What I sent" className="max-h-64 max-w-full rounded border border-line" />
          ) : (
            <span key={path} className="text-ink2 italic">{links ? "I sent a photo that couldn’t be loaded here." : "Loading a photo…"}</span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function Practice({ exam, zone }: { exam: PracticeRecord; zone: Zone }) {
  return (
    <section className="mb-8">
      <h2 className="text-[16px]">Practice: {exam.title}</h2>
      <p className="mt-0.5 mb-0 text-ink2">Practice questions from Polya, with each answer it graded.</p>
      <ol className="m-0 list-none p-0">
        {exam.questions.map((question, i) => (
          <li key={question.id} className="mt-4">
            <div className="flex gap-2">
              <span className="font-semibold">{i + 1}.</span>
              <p className="m-0 min-w-0 flex-1 whitespace-pre-line wrap-anywhere"><MathText text={question.stem} /></p>
            </div>
            {question.tries.map((attempt) => (
              <div key={attempt.id} className={`${styles.keep} mt-1.5 ml-5 border-l-2 border-line pl-3.5`}>
                <h3 className="text-[12px] font-semibold text-ink2">
                  My answer<span className="font-normal"> · {zone.time(attempt.at)} · {attempt.score}</span>
                </h3>
                {attempt.answers.map((answer, part) => (
                  <p key={part} className="m-0 whitespace-pre-wrap wrap-anywhere">
                    {attempt.answers.length > 1 ? <><span className="text-ink2"><MathText text={question.prompts[part]!} /></span>{" "}</> : null}
                    <MathText text={answer} />
                  </p>
                ))}
              </div>
            ))}
          </li>
        ))}
      </ol>
    </section>
  );
}
