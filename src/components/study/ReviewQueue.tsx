"use client";

import { useState } from "react";

import MathText from "@/components/MathText";
import PastAttempt from "@/components/study/PastAttempt";
import {
  reviewScore,
  reviewWait,
  shortReview,
  type ReviewEntry,
  type ReviewGroup,
  type ReviewQueue as Queue,
} from "@/lib/review-queue";
import type { TutorSource } from "@/lib/sse";

const GROUPS = [
  ["due", "Due"],
  ["later", "Later"],
  ["corrected", "Corrected"],
] as const;

interface Props {
  courseId: string;
  queue: Queue;
  now: number;
  busy: boolean;
  onStart: (rows: ReviewEntry[]) => void;
  onOpenSource: (source: TutorSource) => void;
}

export default function ReviewQueue({ courseId, queue, now, busy, onStart, onOpenSource }: Props) {
  const [chosen, setChosen] = useState<ReviewGroup>("due");
  const [topic, setTopic] = useState("");
  const [limit, setLimit] = useState(3);
  const [looking, setLooking] = useState<string | null>(null);
  const group = queue[chosen].length ? chosen : GROUPS.find(([id]) => queue[id].length)?.[0];
  if (!group) return null;
  const rows = queue[group];
  const topics = new Map(rows.map((row) => [row.topicKey, row.topicTitle]));
  const filter = topics.has(topic) ? topic : "";
  const visible = filter ? rows.filter((row) => row.topicKey === filter) : rows;
  const batch = group === "due" ? shortReview(visible) : [];
  // The first three rows should match the short set, in the order shown.
  const ordered = batch.length ? [...batch, ...visible.filter((row) => !batch.includes(row))] : visible;

  return (
    <section aria-label="Review queue" className="flex min-w-0 flex-col gap-2.5">
      <h3 className="text-[14px]">Review queue</h3>
      <div role="group" aria-label="Review status" className="grid grid-cols-[1fr_1fr_1.4fr] gap-0.5 rounded-lg border border-line-soft bg-surface p-1">
        {GROUPS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-pressed={id === group}
            disabled={!queue[id].length}
            className={`min-h-8 cursor-pointer rounded-md text-[12px] font-semibold tabular-nums motion-safe:transition-colors disabled:cursor-default disabled:text-ink3 ${id === group ? "bg-accent-soft text-accent-ink" : "text-ink2 enabled:hover:bg-rail"}`}
            onClick={() => {
              setChosen(id);
              setTopic("");
              setLimit(3);
            }}
          >
            {label} {queue[id].length}
          </button>
        ))}
      </div>
      {topics.size > 1 ? (
        <select
          value={filter}
          aria-label="Filter review by topic"
          className="h-9 w-full min-w-0 cursor-pointer truncate rounded-md border border-line bg-surface px-2 text-[12.5px] text-ink"
          onChange={(event) => {
            setTopic(event.target.value);
            setLimit(3);
          }}
        >
          <option value="">All topics ({rows.length})</option>
          {[...topics].map(([key, title]) => <option key={key} value={key}>{title}</option>)}
        </select>
      ) : null}
      {group === "later" ? (
        <p className="m-0 text-[12.5px] leading-relaxed text-ink2">Missed questions come back after a day. Try them again from memory.</p>
      ) : null}
      {group === "corrected" ? (
        <p className="m-0 text-[12.5px] leading-relaxed text-ink2">You answered these correctly after an earlier miss.</p>
      ) : null}
      {batch.length > 1 ? (
        <button
          type="button"
          onClick={() => onStart(batch)}
          disabled={busy}
          className="button-primary h-9 cursor-pointer text-[12.5px] disabled:opacity-50"
        >
          Review {batch.length} questions
        </button>
      ) : null}
      <ul className="m-0 flex list-none flex-col divide-y divide-line-soft p-0">
        {ordered.slice(0, limit).map((row) => (
          <li key={row.item.id} className="flex flex-wrap items-center gap-x-2 py-2.5 first:pt-1">
            <div className="min-w-0 flex-1">
              <div className="truncate text-[11px] font-medium text-ink2">{row.topicTitle}</div>
              <p id={`${row.item.id}-stem`} className="my-1 line-clamp-2 text-[13px] leading-[1.45] wrap-anywhere">
                <MathText text={row.item.stem} />
              </p>
              <p className="m-0 text-[11.5px] tabular-nums text-ink2">
                {group === "corrected" ? (
                  <>From {reviewScore(row.missedScore)} <span className="font-semibold text-accent-ink">to {reviewScore(row.latestScore)}</span></>
                ) : (
                  <>Last try {reviewScore(row.latestScore)}</>
                )}
              </p>
            </div>
            {group === "due" ? (
              <button
                type="button"
                aria-describedby={`${row.item.id}-stem`}
                onClick={() => onStart([row])}
                disabled={busy}
                className="button-secondary h-9 shrink-0 cursor-pointer px-3 text-[12px] disabled:opacity-50"
              >
                Retry
              </button>
            ) : null}
            {group === "later" ? (
              <span className="shrink-0 text-[11.5px] font-medium tabular-nums text-amber">{reviewWait(row.lastAttemptAt, now)}</span>
            ) : null}
            {group !== "due" ? (
              <button type="button" aria-expanded={looking === row.item.id} aria-describedby={`${row.item.id}-stem`}
                className="min-h-8 basis-full cursor-pointer text-left text-[12px] font-semibold text-accent-ink hover:underline"
                onClick={() => setLooking(looking === row.item.id ? null : row.item.id)}>
                {looking === row.item.id ? "Hide" : "Last try and solution"}
              </button>
            ) : null}
            {group !== "due" && looking === row.item.id ? (
              <div className="min-w-0 basis-full pt-2 pb-1">
                <PastAttempt courseId={courseId} item={row.item} onOpenSource={onOpenSource} />
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {visible.length > limit ? (
        <button
          type="button"
          className="min-h-8 cursor-pointer self-start text-[12px] font-semibold text-accent-ink hover:underline"
          onClick={() => setLimit(limit + 3)}
        >
          Show {Math.min(3, visible.length - limit)} more
        </button>
      ) : null}
    </section>
  );
}
