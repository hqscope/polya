import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { getAuthenticatedAppUser } from "@/lib/auth/session";
import { sanitizeNextPath } from "@/lib/auth/next-path";
import { loginProblem } from "@/lib/login-context";
import { defaultOpenGraph } from "@/lib/seo";
import LoginFrame from "./LoginFrame";

export const metadata: Metadata = {
  title: "Sign in",
  description:
    "Sign in to Polya with Google to connect your Canvas courses or upload your own files, and study with an AI tutor that shows its sources.",
  alternates: { canonical: "/login" },
  openGraph: { ...defaultOpenGraph, url: "/login" },
};

function GoogleG() {
  return (
    <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M45.1 24.5c0-1.6-.1-3.1-.4-4.5H24v8.5h11.8c-.5 2.8-2.1 5.1-4.4 6.7v5.5h7.1c4.2-3.8 6.6-9.5 6.6-16.2z"
      />
      <path
        fill="#34A853"
        d="M24 46c6 0 10.9-2 14.6-5.3l-7.1-5.5c-2 1.3-4.5 2.1-7.5 2.1-5.7 0-10.6-3.9-12.3-9.1H4.3v5.7C7.9 41.2 15.4 46 24 46z"
      />
      <path
        fill="#FBBC05"
        d="M11.7 28.2c-.4-1.3-.7-2.7-.7-4.2s.2-2.9.7-4.2v-5.7H4.3C2.9 17 2 20.4 2 24s.9 7 2.3 9.9l7.4-5.7z"
      />
      <path
        fill="#EA4335"
        d="M24 10.8c3.2 0 6.1 1.1 8.4 3.3l6.3-6.3C34.9 4.2 30 2 24 2 15.4 2 7.9 6.8 4.3 14.1l7.4 5.7c1.7-5.2 6.6-9 12.3-9z"
      />
    </svg>
  );
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string | string[] }>;
}) {
  const params = await searchParams;
  const nextPath = sanitizeNextPath(params.next);
  const problem = loginProblem(params.error);

  // Every "Get started" link lands here, so a student who is already signed in
  // was asked to sign in with Google again on each visit. Send them on instead.
  const { user, outage } = await getAuthenticatedAppUser();
  if (user) redirect(nextPath);

  return (
    <LoginFrame nextPath={nextPath} outage={outage} problem={problem}>
      <a
        href={`/auth/login?next=${encodeURIComponent(nextPath)}`}
        className="button-secondary min-h-12 gap-2.5 text-sm shadow-card hover:bg-rail focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <GoogleG />
        {problem ? "Try Google again" : "Continue with Google"}
      </a>
      <a
        href={`/login/email?next=${encodeURIComponent(nextPath)}`}
        className="flex min-h-11 items-center justify-center rounded-md text-center text-[13px] font-medium underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        Sign in with email and password
      </a>
    </LoginFrame>
  );
}
