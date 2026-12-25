"use client";

import { Fragment, useEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";
import type Katex from "katex";
import "katex/dist/katex.min.css";
import { splitMath } from "@/lib/math-text";

// Typeset LaTeX from course text and tutor answers. Both are untrusted, so
// KaTeX runs with trust off (no \href, \url, \htmlClass…), never throws (a
// malformed expression renders in red instead of breaking the message), and
// caps macro expansion and sizes. Rendered HTML is cached because a streaming
// answer re-renders every math run on every delta.
//
// In the browser KaTeX downloads after the page is usable. Until then, math
// from the server stays as it came and new math shows as it was written.

const MAX_TEX_CHARS = 2_000;
const CACHE_LIMIT = 500;
const cache = new Map<string, string>();

// eslint-disable-next-line @typescript-eslint/no-require-imports -- left out of the browser's first download
let katex: typeof Katex | null = typeof window === "undefined" ? require("katex") : null;
let loading: Promise<void> | null = null;
const waiting = new Set<() => void>();

/** Gets KaTeX ready, ahead of the first math if called early. */
export function loadMath() {
  if (katex) return;
  loading ??= import("katex").then((loaded) => {
    katex = loaded.default;
    waiting.forEach((show) => show());
  }, (error) => {
    loading = null;
    console.warn("[polya] math didn't load:", error);
  });
}

function subscribe(show: () => void) {
  waiting.add(show);
  return () => void waiting.delete(show);
}

/** Gets KaTeX ready, and says when it is, because typeset math is taller than the text it replaces. */
export function useMathReady(): boolean {
  useEffect(loadMath, []);
  return useSyncExternalStore(subscribe, () => katex !== null, () => false);
}

const asWritten = (tex: string) => tex.replace(/&/g, "&amp;").replace(/</g, "&lt;");

function renderTex(engine: typeof Katex, tex: string, display: boolean): string {
  const cacheKey = `${display ? "D" : "I"}${tex}`;
  const hit = cache.get(cacheKey);
  if (hit !== undefined) return hit;
  const html = engine.renderToString(tex, {
    displayMode: display,
    throwOnError: false,
    trust: false,
    strict: "ignore",
    maxExpand: 200,
    maxSize: 20,
    output: "htmlAndMathml",
  });
  if (cache.size >= CACHE_LIMIT) cache.clear();
  cache.set(cacheKey, html);
  return html;
}

export function MathSpan({ tex, display = false }: { tex: string; display?: boolean }) {
  const ready = useSyncExternalStore(subscribe, () => katex, () => katex);
  useEffect(loadMath, []);
  // The same object until the math changes, or React would write it again on every render.
  const html = useMemo(
    () => ({ __html: tex.length > MAX_TEX_CHARS ? "" : ready ? renderTex(ready, tex, display) : asWritten(tex) }),
    [ready, tex, display],
  );
  if (tex.length > MAX_TEX_CHARS) {
    return <span className="wrap-anywhere">{tex}</span>;
  }
  return (
    <span
      className={display ? "scroll-cue block max-w-full overflow-x-auto overflow-y-hidden" : undefined}
      suppressHydrationWarning
      dangerouslySetInnerHTML={html}
    />
  );
}

interface Props {
  text: string;
  /** Renders a plain-text run (citations, emphasis). Defaults to the raw string. */
  renderText?: (text: string) => ReactNode;
}

/** Text with \( … \), \[ … \] and $$ … $$ runs typeset as math. */
export default function MathText({ text, renderText }: Props) {
  return (
    <>
      {splitMath(text).map((segment, i) =>
        segment.kind === "math" ? (
          <MathSpan key={i} tex={segment.tex} display={segment.display} />
        ) : (
          <Fragment key={i}>{renderText ? renderText(segment.text) : segment.text}</Fragment>
        ),
      )}
    </>
  );
}
