import { Suspense } from "react";
import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";

import { getAppSupabase, getAuthenticatedAppUser } from "@/lib/auth/session";
import { redirectToLogin } from "@/lib/auth/login-redirect";
import AppShell from "@/components/app/AppShell";
import OutageNotice from "@/components/app/OutageNotice";
import AppLoading from "@/app/app/loading";
import { settlesWithin } from "@/lib/settles-within";
import type { NavCourse } from "@/lib/app-nav";
import { APPEARANCE_COOKIE, appearancePreference, themeColors } from "@/lib/appearance";

async function readAppearance() {
  return appearancePreference((await cookies()).get(APPEARANCE_COOKIE)?.value);
}

export async function generateViewport(): Promise<Viewport> {
  const appearance = await readAppearance();
  return { colorScheme: appearance === "device" ? "light dark" : appearance, themeColor: themeColors(appearance) };
}

export const metadata: Metadata = {
  title: {
    default: "Study",
    template: "%s | Polya",
  },
  robots: {
    index: false,
    follow: false,
  },
};

// Past this, show the page's outline rather than a blank tab.
const BLANK_MS = 1000;

async function signedInShell(children: React.ReactNode) {
  const supabase = await getAppSupabase();
  // Read alongside the session check; what comes back is only the signed-in student's.
  const reading = Promise.resolve(
    supabase.from("polya_courses").select("id, name, code").order("created_at", { ascending: false }),
  );
  const { user, outage } = await getAuthenticatedAppUser();

  // We couldn't confirm the session either way (an outage, not a sign-out).
  // Show the retry notice instead of bouncing to /login and losing the
  // session cookies for no reason. Rendered here rather than thrown: a
  // layout's own error skips `app/app/error.tsx`, so a throw showed the
  // framework's generic error page.
  if (outage) {
    return <OutageNotice fullScreen />;
  }

  // Back to the page they asked for after sign-in, not the course list (P-37).
  if (!user) {
    return redirectToLogin();
  }

  const { data: courses } = await reading;

  return (
    <AppShell
      appearance={await readAppearance()}
      displayName={user.displayName}
      email={user.email}
      courses={(courses ?? []) as NavCourse[]}
    >
      {children}
    </AppShell>
  );
}

async function Arriving({ shell }: { shell: Promise<React.ReactNode> }) {
  return await shell;
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const shell = signedInShell(children);
  // Quick answers, sign-in redirects included, go out whole.
  if (await settlesWithin(shell, BLANK_MS)) await shell;
  const appearance = await readAppearance();
  return (
    <Suspense
      fallback={
        <div data-polya-appearance={appearance} className="h-dvh bg-bg p-2 text-ink md:pl-[216px]">
          <main className="h-full overflow-hidden rounded-[10px] border border-line bg-surface shadow-card">
            <AppLoading />
          </main>
        </div>
      }
    >
      <Arriving shell={shell} />
    </Suspense>
  );
}
