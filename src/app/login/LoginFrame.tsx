import { ArrowRight, ChevronDown, CircleAlert } from "lucide-react";
import type { ReactNode } from "react";

import Logo from "@/components/Logo";
import { loginPageContext } from "@/lib/login-context";
import CoursePreview from "./CoursePreview";

const destinations = {
  handoff: {
    label: "Continue from Canvas",
    detail: "Polya will check for a matching school and course. If the course is new, you can add it from your Canvas list.",
  },
  setup: {
    label: "Add a course",
    detail: "Next, add your course from Canvas, a course website or your own files.",
  },
  canvas: {
    label: "Connect Canvas",
    detail: "Next, connect your school’s Canvas account and choose which courses to add.",
  },
  extension: {
    label: "Use the Scope extension",
    detail: "Next, you’ll see how to add a course from Canvas with the Scope extension.",
  },
  website: {
    label: "Add a course website",
    detail: "Next, paste a public course website link to bring its materials into Polya.",
  },
  files: {
    label: "Upload your own files",
    detail: "Next, name your course and add your PDFs, Word or PowerPoint files, photos of notes or lecture transcripts.",
  },
  feedback: {
    label: "Send feedback",
    detail: "You’ll go straight to the feedback form. You choose what to send.",
  },
  authorize: {
    label: "Connect an app",
    detail: "Use the Polya account you want to connect. You’ll return to the app’s request after sign-in.",
  },
  imessage: {
    label: "Connect iMessage",
    detail: "You’ll be able to review and confirm the link before connecting iMessage to this account.",
  },
  gradescope: {
    label: "Reconnect Gradescope",
    detail: "Next, check your Gradescope connection and reconnect it if needed.",
  },
  chat: {
    label: "Course chat",
    detail: "Sign in with the account you used for this course to return to your chats.",
  },
  materials: {
    label: "Course materials",
    detail: "Sign in with the account you used for this course to return to its materials.",
  },
  study: {
    label: "Study",
    detail: "Sign in with the account you used for this course to continue preparing for an exam.",
  },
  mock: {
    label: "Mock exam",
    detail: "Use the account you started with to open your mock exam or review.",
  },
};

function LoginHelp({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="group border-t border-line">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-md text-[13px] font-medium text-ink2 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden">
        {title}
        <ChevronDown size={16} aria-hidden className="shrink-0 group-open:rotate-180 motion-safe:transition-transform" />
      </summary>
      <div className="pt-0.5 pb-3 text-[13px] leading-relaxed text-ink2 motion-safe:animate-fade-up">
        {children}
      </div>
    </details>
  );
}

export default function LoginFrame({ nextPath, email = false, outage, problem, children }: {
  nextPath: string;
  email?: boolean;
  outage: boolean;
  problem?: string | null;
  children: ReactNode;
}) {
  const { destination, guide } = loginPageContext(nextPath);
  const context = destination && destinations[destination];
  const retryPath = email ? "/login/email" : "/login";
  return (
    <main className="flex min-h-dvh flex-col items-center px-4 py-8 sm:px-6">
      <div className="my-auto flex w-full max-w-[420px] flex-col gap-5">
        <Logo size={24} className="self-start rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent" />
        <div className="flex flex-col gap-5 rounded-xl border border-line bg-surface px-5 pt-6 pb-3 shadow-[0_8px_24px_-16px_rgba(25,31,29,0.25)] sm:px-8 sm:pt-8 sm:pb-4">
          <header className="flex flex-col gap-2">
            {context ? (
              <p className="mb-1 flex items-center gap-1.5 text-[13px] font-semibold text-accent-ink">
                <ArrowRight size={15} aria-hidden />{context.label}
              </p>
            ) : null}
            <h1 className="text-[24px] leading-tight">
              {outage ? "Check your session" : email ? "Sign in with email" : "Sign in to Polya"}
            </h1>
            {outage ? (
              <p role="alert" className="text-sm leading-relaxed text-ink2">
                Polya couldn’t check whether you’re signed in. Try again in a moment to continue.
              </p>
            ) : (
              <p className="text-sm leading-relaxed text-ink2">
                {context ? context.detail : email
                  ? "Use this option if you already have a Polya password. New to Polya? Start with Google."
                  : "Open your saved courses and chats, or add your first course from Canvas, a course website or your own files."}
              </p>
            )}
          </header>
          {outage ? (
            <a href={`${retryPath}?next=${encodeURIComponent(nextPath)}`} className="button-primary mb-3 min-h-11 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
              Check again
            </a>
          ) : (
            <>
              {problem ? (
                <p role="alert" className="flex items-start gap-2 rounded-lg bg-amber-soft p-3 text-[13px] leading-relaxed text-ink">
                  <CircleAlert aria-hidden size={16} className="mt-0.5 shrink-0 text-amber" />
                  {problem}
                </p>
              ) : null}
              <div className="flex flex-col gap-1">{children}</div>
              <div className="-mt-2">
                <LoginHelp title="Which account should I use?">
                  {destination === "handoff" || destination === "extension"
                    ? "If you use Scope in Canvas, choose the same Google account you use in the extension."
                    : "New here? Start with Google. If you’ve used Polya before, choose the same account to see your courses and chats."}{" "}
                  Email sign-in requires an existing Polya password.
                </LoginHelp>
                {guide && (!email || destination) ? (
                  <LoginHelp title={destination === "handoff" ? "What does this Canvas link do?" : "How do I add my first course?"}>
                    <CoursePreview guide={guide} />
                  </LoginHelp>
                ) : null}
              </div>
            </>
          )}
        </div>
        <footer className="flex justify-center gap-6 text-[12px] font-medium">
          <a href="/privacy" className="tap inline-flex min-h-6 items-center justify-center text-ink2 underline-offset-4 hover:underline">Privacy</a>
          <a href="/terms" className="tap inline-flex min-h-6 items-center justify-center text-ink2 underline-offset-4 hover:underline">Terms</a>
        </footer>
      </div>
    </main>
  );
}
