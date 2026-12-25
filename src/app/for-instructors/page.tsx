import type { Metadata } from "next";
import Link from "next/link";

import MarketingFooter from "@/components/marketing/MarketingFooter";
import MarketingHeader from "@/components/marketing/MarketingHeader";
import { contactEmail, defaultOpenGraph } from "@/lib/seo";

export const metadata: Metadata = {
  title: "For instructors & universities",
  description:
    "A tutor that teaches from the materials you assigned, follows a visible study mode (Open, Guided, Practice, or Review), and cites the course materials it uses.",
  alternates: { canonical: "/for-instructors" },
  openGraph: { ...defaultOpenGraph, url: "/for-instructors" },
};

const POLICIES = [
  {
    name: "Open",
    body: "Full answers allowed on request. A fit for self-study, review-heavy courses, and contexts where getting unstuck fast matters more than the struggle.",
  },
  {
    name: "Guided",
    body: "Hints and steps first; full solutions held back until the student engages. The default stance for problem-set courses.",
  },
  {
    name: "Practice",
    body: "Quiz stance: Polya never reveals an answer before the student commits one. Built for exam prep and the week an assignment is live.",
  },
  {
    name: "Review",
    body: "Post-deadline: full worked solutions plus suggested next practice, so a finished assignment becomes a study asset.",
  },
];

export default function ForInstructorsPage() {
  return (
    <div className="flex min-h-screen flex-col">
      <MarketingHeader />
      <main className="flex-1">
        <article className="mx-auto w-full max-w-[760px] px-7 pt-16 pb-24">
          <p className="eyebrow">For instructors &amp; universities</p>
          <h1 className="mt-4 text-[36px] leading-[1.1] tracking-[-0.03em] text-balance">
            AI help that teaches from what you assigned.
          </h1>
          <p className="m-0 mt-4 max-w-[620px] text-[15.5px] leading-[1.65] text-pretty text-ink2">
            Students already use AI to get through school. Polya turns that
            help into a tutor that teaches from what you assigned,
            follows a study mode shown in every course chat, and cites
            the course materials it uses.
          </p>

          <h2 className="mt-12 text-[21px] tracking-[-0.02em]">
            One dial, four positions
          </h2>
          <p className="m-0 mt-3.5 text-[14px] leading-[1.7] text-ink2">
            Every course has a study mode. Today students choose it for each
            course; Polya&apos;s behavior follows immediately, and the active
            mode shows in every course chat. Instructor-set modes aren&apos;t
            available yet. If you&apos;d like to set the mode for your course,
            get in touch.
          </p>
          <div className="mt-6 grid gap-3 md:grid-cols-2">
            {POLICIES.map(({ name, body }) => (
              <div
                key={name}
                className="flex flex-col gap-1.5 rounded-[11px] border border-line bg-surface p-[18px] shadow-card"
              >
                <span className="text-[13px] font-[650] text-accent-ink">
                  {name}
                </span>
                <p className="m-0 text-[13px] leading-[1.7] text-ink2">
                  {body}
                </p>
              </div>
            ))}
          </div>

          <h2 className="mt-12 text-[21px] tracking-[-0.02em]">
            Grounded in what you assigned
          </h2>
          <p className="m-0 mt-3.5 text-[14px] leading-[1.7] text-ink2">
            Polya tutors from your course materials (PDF readings and slides,
            pages, and lecture recordings from Canvas, plus files students
            add) in the language and notation you
            teach with. When you&apos;ve taught a method, Polya follows your
            method: a student who asks which statistical test to use gets
            walked through the decision procedure from your slides, not a
            generic recipe from the internet.
          </p>
          <p className="m-0 mt-3.5 text-[14px] leading-[1.7] text-ink2">
            When Polya uses your materials, it adds citations a student can
            open: the page, slide, or lecture moment. Verifiable help builds
            the habit you actually want in your students: checking the source.
          </p>

          <h2 className="mt-12 text-[21px] tracking-[-0.02em]">
            Transparent by design
          </h2>
          <p className="m-0 mt-3.5 text-[14px] leading-[1.7] text-ink2">
            The study mode is visible in every course chat, so the amount of
            help is never a secret. Polya is
            free for students, and only the student sets the mode.
          </p>

          <h2 className="mt-12 text-[21px] tracking-[-0.02em]">
            Academic integrity
          </h2>
          <p className="m-0 mt-3.5 text-[14px] leading-[1.7] text-ink2">
            Polya&apos;s stance is simple: help should build understanding,
            not shortcut it. What counts as permitted help remains your call, and
            we want to build the controls that make that call real inside the
            tool your students use. Tell us what you&apos;d need.
          </p>

          <div className="mt-12 flex flex-wrap items-center gap-x-4 gap-y-3">
            <Link href="/try" className="button-primary">
              Try a sample problem
            </Link>
            <p className="m-0 text-[13.5px] text-ink2">
              Questions about how your students use Polya?{" "}
              <a href={`mailto:${contactEmail}`} className="font-semibold">
                Get in touch
              </a>
              .
            </p>
          </div>
        </article>
      </main>
      <MarketingFooter />
    </div>
  );
}
