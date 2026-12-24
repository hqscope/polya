import type { Metadata } from "next";
import { redirect } from "next/navigation";

import EmailSignInForm from "@/components/auth/EmailSignInForm";
import { getAuthenticatedAppUser } from "@/lib/auth/session";
import { loginPathFor, sanitizeNextPath } from "@/lib/auth/next-path";
import LoginFrame from "../LoginFrame";

export const metadata: Metadata = {
  title: "Sign in with email",
  robots: { index: false, follow: false },
};

// Password sign-in for accounts that have one (for example the review account
// app directories use to test the ChatGPT / Claude connector). There is no
// sign-up here: new students use Google.
export default async function EmailLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  const nextPath = sanitizeNextPath(next);

  // Already signed in: skip the form, same as /login.
  const { user, outage } = await getAuthenticatedAppUser();
  if (user) redirect(nextPath);

  return (
    <LoginFrame nextPath={nextPath} outage={outage} email>
      <EmailSignInForm nextPath={nextPath} />
      <a
        href={loginPathFor(nextPath)}
        className="flex min-h-11 items-center justify-center rounded-md text-[13px] font-medium underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        Use Google instead
      </a>
    </LoginFrame>
  );
}
