"use client";

import { useState } from "react";

import { createBrowserSupabaseClient } from "@/lib/supabase/browser";

const CATEGORIES = [
  { value: "problem", label: "Something isn't working" },
  { value: "idea", label: "An idea" },
  { value: "other", label: "Something else" },
] as const;

type Category = (typeof CATEGORIES)[number]["value"];

const MAX_CHARS = 4000;
// The deployed commit when Vercel provides it, so a report can be matched to a release.
const APP_VERSION = process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA?.slice(0, 12) ?? null;

// "Send feedback": a kind and a message, saved for the Polya team to read.
export default function FeedbackForm() {
  const [category, setCategory] = useState<Category>("problem");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = body.trim();
    if (!text) return;
    setBusy(true);
    setError(null);
    const { error: insertError } = await createBrowserSupabaseClient()
      .from("polya_feedback")
      .insert({ product: "polya", category, body: text, app_version: APP_VERSION });
    setBusy(false);
    if (insertError) {
      console.error("[feedback] not saved:", insertError.message);
      setError("Your feedback didn't send. Please try again in a moment.");
      return;
    }
    setSent(true);
    setBody("");
  }

  if (sent) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="m-0 text-[13px] leading-[1.65] text-ink2">
          Thanks. Your feedback was sent, and we read every message.
        </p>
        <button
          type="button"
          onClick={() => setSent(false)}
          className="button-secondary h-[38px] rounded-lg px-[14px] text-[12.5px]"
        >
          Send more feedback
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={send} className="flex flex-col gap-3">
      <label className="flex flex-col gap-1.5 text-[12.5px] font-semibold text-ink2">
        What&apos;s it about?
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value as Category)}
          className="rounded-lg border border-line bg-surface px-2.5 py-[9px] text-[13px] font-normal text-ink shadow-card outline-none focus:border-accent sm:max-w-[260px]"
        >
          {CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1.5 text-[12.5px] font-semibold text-ink2">
        Your message
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          maxLength={MAX_CHARS}
          rows={6}
          required
          placeholder="What happened, or what would make Polya better for you?"
          className="resize-y rounded-lg border border-line bg-surface px-3 py-[9px] text-[13px] leading-[1.6] font-normal text-ink shadow-card outline-none placeholder:text-ink3 focus:border-accent"
        />
      </label>
      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={busy || body.trim().length === 0}
          className="button-primary h-[38px] rounded-lg px-[14px] text-[12.5px] disabled:opacity-60"
        >
          {busy ? "Sending…" : "Send feedback"}
        </button>
        <span className="text-[11.5px] text-ink3">
          {body.length > MAX_CHARS - 200 ? `${MAX_CHARS - body.length} characters left` : null}
        </span>
      </div>
      {error ? <p className="m-0 rounded-lg bg-amber-soft px-3 py-2.5 text-[12.5px] text-amber">{error}</p> : null}
    </form>
  );
}
