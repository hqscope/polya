"use client";

import { ArrowUpRight, ChevronDown, Download } from "lucide-react";
import { useState } from "react";

import { PARTNER_DRAFT_FILE, PARTNER_DRAFTS, PARTNER_QUESTION } from "@/lib/study-session";

const methods = PARTNER_QUESTION.question.options;
type Method = (typeof methods)[number];
type App = keyof typeof PARTNER_DRAFTS;
type Copy = { app: App; status: "copying" | "copied" | "manual" };

const tips: Record<Method, string> = {
  "Compare explanations": "Explain one idea in your own words, then compare where your reasoning differs.",
  "Quiz each other": "Take turns asking a question from memory. Give a hint if your partner gets stuck.",
};

export default function PartnerQuestion() {
  const [method, setMethod] = useState<Method>(methods[0]);
  const [lastCopy, setCopy] = useState<Copy | null>(null);
  const [fileHelp, setFileHelp] = useState(false);
  const copy = fileHelp ? null : lastCopy;

  async function copyQuestion(app: App) {
    if (lastCopy?.status === "copying") return;
    setFileHelp(false);
    setCopy({ app, status: "copying" });
    try {
      await navigator.clipboard.writeText(PARTNER_DRAFTS[app]);
      setCopy({ app, status: "copied" });
    } catch {
      setCopy({ app, status: "manual" });
    }
  }

  return (
    <details className="group/partner">
      <summary className="flex min-h-10 cursor-pointer list-none items-center gap-1 font-semibold text-accent-ink hover:underline">
        {PARTNER_QUESTION.purpose}
        <ChevronDown size={14} aria-hidden className="group-open/partner:rotate-180" />
      </summary>
      <div className="flex min-w-0 flex-col gap-2 pb-1 text-[12.5px]">
        <div role="group" aria-label="Preview a study method"
          className="grid grid-cols-2 gap-1 rounded-lg border border-line-soft bg-surface p-1">
          {methods.map((option) => (
            <button key={option} type="button" aria-pressed={method === option} onClick={() => setMethod(option)}
              className={`min-h-10 cursor-pointer rounded-md px-1 py-1 font-semibold motion-safe:transition-colors ${
                method === option ? "bg-accent-soft text-accent-ink" : "text-ink2 hover:bg-rail hover:text-ink"
              }`}>
              {option}
            </button>
          ))}
        </div>
        <p className="m-0 leading-relaxed" aria-live="polite">{tips[method]}</p>
        <p className="m-0 leading-relaxed text-ink2">Copy or download the question and both options. Your pick stays private. Mesh needs no account. Perch is in private beta.</p>
        <div className="flex flex-wrap gap-2">
          {(["Mesh", "Perch"] as const).map((app) => (
            <button key={app} type="button" aria-disabled={lastCopy?.status === "copying"} onClick={() => copyQuestion(app)}
              className="button-secondary min-h-10 cursor-pointer px-2.5 text-[12.5px] aria-disabled:opacity-60">
              Copy for {app}
            </button>
          ))}
        </div>
        <p role="status" className="m-0 leading-relaxed text-ink2 empty:sr-only">
          {copy?.status === "copying" && "Copying…"}
          {copy?.status === "copied" && `Copied. Paste into ${copy.app === "Mesh" ? "Mesh Inbox" : "Perch"} to review.`}
          {copy?.status === "manual" && "Copying was blocked. Select the text below and copy it yourself."}
        </p>
        {copy?.status === "manual" && (
          <textarea readOnly aria-label={`Question for ${copy.app}`} value={PARTNER_DRAFTS[copy.app]}
            autoComplete="off" spellCheck={false} rows={4}
            onFocus={({ currentTarget }) => {
              // WebKit moves the caret after a Tab focus event.
              requestAnimationFrame(() => {
                if (document.activeElement === currentTarget) currentTarget.select();
              });
            }}
            className="field-sizing-content w-full min-w-0 rounded-lg border border-line bg-surface p-2" />
        )}
        <a href={PARTNER_DRAFT_FILE.href} download={PARTNER_DRAFT_FILE.name}
          className="inline-flex min-h-10 items-center gap-1.5 self-start font-semibold text-accent-ink hover:underline"
          onClick={() => setFileHelp(true)}>
          <Download aria-hidden size={15} />
          Download Mesh JSON
        </a>
        <p role="status" className="m-0 leading-relaxed text-ink2 empty:sr-only">
          {fileHelp && "In Mesh Inbox, choose New request → Paste a draft → Open JSON file. Select mesh-draft.json and review the question."}
        </p>
        {(fileHelp || (copy?.app === "Mesh" && copy.status !== "copying")) && (
          <a href="https://mesh.canvascope.org/inbox" target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
            className="inline-flex min-h-10 items-center gap-1 self-start font-semibold text-accent-ink hover:underline">
            Open Mesh Inbox
            <ArrowUpRight aria-hidden size={15} />
            <span className="sr-only"> in a new tab</span>
          </a>
        )}
      </div>
    </details>
  );
}
