"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { createBrowserSupabaseClient } from "@/lib/supabase/browser";
import { extensionArrivals, type LibraryCourse } from "@/lib/course-setup";
import type { CourseHint } from "@/lib/course-handoff";
import { track } from "@/lib/track";

const EXTENSION_STORE_URL =
  "https://chromewebstore.google.com/detail/scope/bamoelobnoepklagbcokjnlipfhcfdbb";

interface Props {
  userId: string;
  baseline: LibraryCourse[];
  hint: CourseHint | null;
  onToken: () => void;
  onBack: () => void;
}

export default function ExtensionWait({ userId, baseline, hint, onToken, onBack }: Props) {
  // Preserve the snapshot from when this wait began across server refreshes.
  const [initial] = useState(() => ({ baseline, hint }));
  const [late, setLate] = useState(false);
  const [offline, setOffline] = useState(false);
  const [arrivals, setArrivals] = useState<LibraryCourse[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [checked, setChecked] = useState(0);
  const checking = checked !== attempt;

  useEffect(() => {
    const timer = setTimeout(() => setLate(true), 3 * 60 * 1000);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    const db = createBrowserSupabaseClient();
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    let pending = false;
    let done = false;

    // Poll only while this tab is visible. Returning from the Canvas tab
    // checks immediately. An unrelated import never takes over navigation.
    async function check() {
      clearTimeout(timer);
      if (pending || done || signal.aborted || document.hidden) return;
      pending = true;
      try {
        const { data, error } = await db.from("polya_courses")
          .select("id, canvas_course_id, connection_id, import_status")
          .eq("user_id", userId)
          .order("created_at", { ascending: false }).abortSignal(signal);
        if (signal.aborted) return;
        if (error || !data) throw new Error("library-unavailable");
        setOffline(false);
        const added = extensionArrivals(initial.baseline, data, initial.hint);
        if (added.length > 0) {
          done = true;
          setArrivals(added);
          return;
        }
      } catch {
        if (!signal.aborted) setOffline(true);
      } finally {
        pending = false;
        if (!signal.aborted) setChecked(attempt);
        if (!done && !signal.aborted && !document.hidden) timer = setTimeout(check, 4000);
      }
    }
    void check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener("online", check);
    return () => {
      clearTimeout(timer);
      controller.abort();
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("online", check);
    };
  }, [userId, initial, attempt]);

  if (arrivals.length) {
    // The extension can import without a saved Canvas connection. Reuse the
    // normal school check on the library screen for every incoming course link.
    const href = hint ? "/app?" + new URLSearchParams({ ...hint }).toString()
      : arrivals.length === 1 ? `/app/courses/${arrivals[0].id}` : "/app";
    return (
      <div className="flex flex-col gap-3 rounded-lg bg-accent-soft p-4">
        <p role="status" className="m-0 text-[14px] font-semibold text-accent-ink">
          {arrivals.length === 1 ? "A course arrived in your library." : "New courses arrived in your library."}
        </p>
        <Link className="button-primary self-start" href={href} onClick={() => {
          if (arrivals.length === 1) track("course_connected", arrivals[0].id, { via: "extension" });
        }}>
          {hint || arrivals.length > 1 ? "Review in my library" : "Open course"}
        </Link>
        <Link href="/app" className="self-start text-[12.5px] underline">See all courses</Link>
      </div>
    );
  }

  return (
    <section className="card flex flex-col gap-3.5 px-4 py-4 motion-safe:animate-fade-up">
      <h2 className="text-[15.5px]">Bring a course in from Scope</h2>
      <ol className="m-0 flex list-decimal flex-col gap-1.5 pl-5 text-[13px] leading-[1.65] text-ink2">
        <li>
          <a href={EXTENSION_STORE_URL} target="_blank" rel="noreferrer" className="font-semibold text-accent-ink underline">
            Install the Scope extension
          </a>{" "}
          on your computer and sign in with the same Google account you use here.
        </li>
        <li>Open your course on Canvas.</li>
        <li>In Scope, open the search bar and choose <strong>Study in Polya</strong>.</li>
      </ol>
      <div role="status" className="flex items-center gap-2 text-[12.5px] text-ink2">
        <span aria-hidden className={`size-2 shrink-0 rounded-full ${offline ? "bg-amber" : "bg-accent motion-safe:animate-dot-pulse"}`} />
        {checking ? "Checking your library…" : offline ? "Can’t reach your library. We’ll keep checking." :
          checked ? "No new courses yet. We’ll keep checking." : "Waiting for your course. This page updates automatically."}
      </div>
      {late || offline ? (
        <div className="rounded-lg bg-rail p-3 text-[12.5px] leading-[1.6] text-ink2">
          Check that your account matches in Scope. You can also{" "}
          <button onClick={onToken} type="button" className="font-semibold text-accent-ink underline">
            paste a Canvas access token
          </button>.
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px]">
        <button type="button" disabled={checking} className="button-secondary px-3 text-[12.5px]" onClick={() => setAttempt((n) => n + 1)}>Check now</button>
        <Link href="/app" className="font-medium text-accent-ink underline">Check my library</Link>
        <button type="button" onClick={onBack} className="min-h-9 text-ink2 underline">Other ways to connect</button>
      </div>
    </section>
  );
}
