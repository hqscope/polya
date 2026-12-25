"use client";

import Link from "next/link";

import NextStepCard from "@/components/study/NextStepCard";
import type { ExamStep } from "@/lib/load-next-step";
import { nextStepLink } from "@/lib/next-step";
import { useToday } from "@/lib/use-today";

/** The next step for the soonest exam, on the student's own date. */
export default function StudyNext({ courseId, byDate, named }: {
  courseId: string;
  byDate: Record<string, ExamStep>;
  /** Says which exam it's for, when there's more than one. */
  named: boolean;
}) {
  const today = useToday();
  if (!today) return <div className="card h-[92px]" aria-hidden />;
  const next = byDate[today];
  if (!next) return null;
  const { href, label } = nextStepLink(courseId, next.examId, next.step);
  return (
    <NextStepCard title={next.step.title} reason={next.step.reason} note={named ? next.examTitle : undefined} className="card p-4">
      <Link href={href} prefetch={false} className="button-primary min-h-10">{label}</Link>
    </NextStepCard>
  );
}
