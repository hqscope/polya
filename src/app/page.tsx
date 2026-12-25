import type { Metadata } from "next";
import Link from "next/link";

import AppPreview from "@/components/landing/AppPreview";
import MarketingFooter from "@/components/marketing/MarketingFooter";
import MarketingHeader from "@/components/marketing/MarketingHeader";
import JsonLd from "@/components/seo/JsonLd";
import { TextPolyaButton } from "@/components/TextPolya";
import { FAQ_ITEMS } from "@/lib/content/faq";
import {
  defaultOpenGraph,
  landingDescription,
  landingTitle,
} from "@/lib/seo";
import { buildLandingGraph } from "@/lib/structured-data";

export const metadata: Metadata = {
  title: { absolute: landingTitle },
  description: landingDescription,
  alternates: { canonical: "/" },
  openGraph: {
    ...defaultOpenGraph,
    url: "/",
    title: landingTitle,
    description:
      "Understand it, don't just submit it. Course-aware tutoring with citations from your actual class materials.",
  },
};

const STEPS = [
  {
    num: "01",
    title: "Connect your course",
    body: "Sign in with Google and connect your school’s Canvas. Or send a course from a Canvas tab with Scope for Canvas, our Chrome extension. No Canvas? Upload your own PDFs, Word or PowerPoint files, photos of notes, or lecture transcripts.",
  },
  {
    num: "02",
    title: "Ask anything from the class",
    body: "Polya answers from your course, not the open internet. Numbered citations open the page, slide, or lecture moment it used.",
  },
  {
    num: "03",
    title: "Climb the ladder",
    body: "Stuck on a problem? Polya starts with a hint, then a step, then a worked example, and the full solution when that’s what serves the learning. You choose how much help you get in each course.",
  },
];

const FEATURES = [
  {
    title: "Answers with receipts",
    body: "What comes from your course carries a citation. Click it and the exact PDF page or lecture moment opens beside the answer.",
  },
  {
    title: "Teaches instead of finishing",
    body: "Ask “solve this” and you get a hint first. The full solution comes only when that’s what helps you learn.",
  },
  {
    title: "Lets you set the limits",
    body: "Pick a study mode for each course (Open, Guided, Practice, or Review) and Polya changes how much it reveals. Switch any time.",
  },
];

function ReceiptsDemo() {
  return (
    <div className="mt-1.5 flex flex-col gap-[9px] rounded-[9px] border border-line-soft bg-surface px-3.5 py-[13px]">
      <p className="m-0 text-[12px] leading-relaxed text-ink">
        …the total cost is work per level times the number of levels
        <span className="mx-0.5 inline-flex h-3.5 min-w-3.5 items-center justify-center rounded bg-accent px-[3px] align-[2px] text-[9.5px] font-bold text-on-accent">
          1
        </span>
      </p>
      <div className="flex items-center gap-[7px] rounded-md border border-line-soft bg-rail px-[9px] py-1.5">
        <span className="font-mono text-[10px] text-accent-ink">12:40</span>
        <span className="overflow-hidden text-[11px] text-ellipsis whitespace-nowrap text-ink2">
          Lecture 9, opened at the exact moment
        </span>
      </div>
    </div>
  );
}

function LadderDemo() {
  return (
    <div className="mt-1.5 flex flex-col gap-2 rounded-[9px] border border-line-soft bg-surface px-3.5 py-[13px]">
      {[
        { label: "Hint", when: "first", solid: false },
        { label: "Next step", when: "still stuck", solid: false },
        { label: "Worked example", when: "then your turn", solid: true },
      ].map(({ label, when, solid }) => (
        <div key={label} className="flex items-center gap-2">
          <span
            className={
              solid
                ? "rounded bg-accent px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.09em] text-on-accent"
                : "text-[9.5px] font-bold uppercase tracking-[0.09em] text-accent-ink"
            }
          >
            {label}
          </span>
          <span className="h-px flex-1 bg-line" />
          <span className="text-[10.5px] text-ink3">{when}</span>
        </div>
      ))}
    </div>
  );
}

function PolicyDemo() {
  return (
    <div className="mt-1.5 flex flex-col rounded-[9px] border border-line-soft bg-surface p-2">
      {[
        { label: "Open", hint: "full answers", selected: false },
        { label: "Guided", hint: "hints first", selected: true },
        { label: "Practice", hint: "you answer first", selected: false },
        { label: "Review", hint: "after the deadline", selected: false },
      ].map(({ label, hint, selected }) => (
        <div
          key={label}
          className={`flex items-center gap-2 rounded-md px-2 py-1.5 ${selected ? "bg-accent-soft" : ""}`}
        >
          <span
            className={
              selected
                ? "h-3 w-3 rounded-full border-4 border-accent"
                : "h-3 w-3 rounded-full border-[1.5px] border-line"
            }
          />
          <span
            className={`text-[11.5px] font-semibold ${selected ? "text-accent-ink" : "text-ink2"}`}
          >
            {label}
          </span>
          <span className="ml-auto text-[10px] text-ink3">{hint}</span>
        </div>
      ))}
    </div>
  );
}

export default function LandingPage() {
  return (
    <div className="flex min-h-screen flex-col">
      <JsonLd data={buildLandingGraph(FAQ_ITEMS)} />
      <MarketingHeader />

      <main className="flex-1">
        <section className="mx-auto w-full max-w-[1120px] px-7 pt-14 sm:pt-[84px]">
          <p className="eyebrow">Course-aware AI tutoring</p>
          <h1 className="mt-4 max-w-[680px] text-[40px] wrap-break-word leading-[1.05] tracking-[-0.035em] text-balance sm:text-[52px]">
            Understand it, don’t just submit it.
          </h1>
          <p className="mt-5 max-w-[560px] text-[16.5px] leading-[1.65] text-pretty text-ink2">
            Polya works through problems with you the way a good tutor would,
            using your own readings, slides and lecture recordings. It shows where in
            your course an answer came from, and says so when your course doesn’t cover it.
          </p>
          <div className="mt-7 flex flex-wrap items-center gap-3">
            <Link href="/login" className="button-primary h-auto min-h-[38px] py-1">
              Get started
            </Link>
            <Link href="/try" className="button-secondary h-auto min-h-[38px] py-1">
              Try a problem
            </Link>
          </div>
          <p className="mt-4 text-[12.5px] text-ink3">
            No sign-in to try it · Works with your school’s Canvas or
            your own files
          </p>
        </section>

        <section className="mx-auto w-full max-w-[1120px] px-7 pt-14">
          <AppPreview />
          <p className="m-0 mt-4 text-center text-[13.5px]">
            <Link href="/try" className="tap inline-flex items-center font-semibold">
              Try this problem yourself →
            </Link>
          </p>
        </section>

        <section
          id="how-it-works"
          className="mx-auto w-full max-w-[1120px] px-7 pt-20 sm:pt-[104px]"
        >
          <h2 className="max-w-[560px] text-[30px] leading-[1.2] tracking-[-0.03em] text-balance">
            Connect a course. Ask anything. Actually learn it.
          </h2>
          <div className="mt-10 flex max-w-[760px] flex-col">
            {STEPS.map(({ num, title, body }) => (
              <div
                key={num}
                className="grid grid-cols-[44px_1fr] gap-x-4 border-t border-line py-6"
              >
                <span className="pt-[3px] font-mono text-[12px] text-accent-ink">
                  {num}
                </span>
                <div>
                  <h3 className="text-[16.5px] tracking-[-0.015em]">{title}</h3>
                  <p className="m-0 mt-2 text-[13.5px] leading-[1.7] text-pretty text-ink2">
                    {body}
                  </p>
                </div>
              </div>
            ))}
          </div>
          <p className="m-0 mt-5 text-[13.5px]">
            <Link href="/how-it-works" className="tap inline-flex items-center font-semibold">
              See the full walkthrough →
            </Link>
          </p>
        </section>

        <section id="why" className="mx-auto w-full max-w-[1120px] px-7 pt-20 sm:pt-[104px]">
          <h2 className="max-w-[520px] text-[30px] leading-[1.2] tracking-[-0.03em] text-balance">
            Three things a chatbot won’t do.
          </h2>
          <div className="mt-10 grid border-t border-line md:grid-cols-3">
            {FEATURES.map(({ title, body }, i) => (
              <div
                key={title}
                className={`flex min-w-0 flex-col gap-3 py-7 pb-2 ${
                  i === 0
                    ? "md:pr-7"
                    : i === 1
                      ? "md:border-l md:border-line-soft md:px-7"
                      : "md:border-l md:border-line-soft md:pl-7"
                }`}
              >
                <h3 className="text-[16.5px] tracking-[-0.015em]">{title}</h3>
                <p className="m-0 text-[13.5px] leading-[1.7] text-pretty text-ink2">
                  {body}
                </p>
                {i === 0 ? <ReceiptsDemo /> : i === 1 ? <LadderDemo /> : <PolicyDemo />}
              </div>
            ))}
          </div>
        </section>

        <section id="text" className="mx-auto w-full max-w-[1120px] px-7 pt-20 sm:pt-[104px]">
          <h2 className="max-w-[560px] text-[30px] leading-[1.2] tracking-[-0.03em] text-balance">
            Your tutor, right in your messages.
          </h2>
          <p className="m-0 mt-4 max-w-[560px] text-[14px] leading-[1.7] text-pretty text-ink2">
            Text Polya from your iPhone. Ask about tonight’s reading, hear
            from Polya before something’s due, and break a big assignment
            into a few small steps it checks in on. The same study rules apply
            as on the website.
          </p>
          <div className="mt-6">
            <TextPolyaButton />
          </div>
          <p className="m-0 mt-3 text-[12.5px] text-ink3">
            iPhone only for now. Your first text sends you a link to connect
            your Polya account.
          </p>
        </section>

        <section
          id="instructors"
          className="mt-20 sm:mt-[104px] border-y border-line bg-surface"
        >
          <div className="mx-auto max-w-[1120px] px-7 py-16">
            <div className="flex flex-col gap-3.5">
              <p className="eyebrow">For instructors &amp; universities</p>
              <h2 className="text-[28px] leading-[1.2] tracking-[-0.03em] text-balance">
                Help that teaches from what you assigned.
              </h2>
              <p className="m-0 max-w-[480px] text-[14px] leading-[1.7] text-pretty text-ink2">
                Polya tutors from your course materials, in the language you
                teach with, and shows its sources. Today students choose the
                study mode for each course and see it in every course chat.
                Instructors can’t set it yet.
              </p>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-2">
                <Link
                  href="/try"
                  className="button-secondary h-auto min-h-9 bg-bg px-4 py-1 text-[13px]"
                >
                  Try a sample problem
                </Link>
                <Link href="/for-instructors" className="tap inline-flex items-center text-[13px] font-semibold">
                  Learn more →
                </Link>
              </div>
            </div>
          </div>
        </section>

        <section id="faq" className="mx-auto w-full max-w-[1120px] px-7 pt-20 sm:pt-[104px] pb-6">
          <h2 className="max-w-[520px] text-[30px] leading-[1.2] tracking-[-0.03em] text-balance">
            Questions students ask
          </h2>
          <div className="mt-10 grid md:grid-cols-2 md:gap-x-16">
            {FAQ_ITEMS.map(({ question, answer }) => (
              <div
                key={question}
                className="flex flex-col gap-2 border-t border-line py-6"
              >
                <h3 className="text-[15.5px] tracking-[-0.015em]">{question}</h3>
                <p className="m-0 text-[13.5px] leading-[1.7] text-pretty text-ink2">
                  {answer}
                </p>
              </div>
            ))}
          </div>
        </section>
      </main>

      <MarketingFooter />
    </div>
  );
}
