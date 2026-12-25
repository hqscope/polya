"use client";

import { Fragment, useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from "react";
import "katex/dist/katex.min.css";
import type { renderTex } from "@/lib/math-engine";
import { fitScale, splitMath } from "@/lib/math-text";

// In the browser the math engine downloads after the page is usable. Until
// then, math from the server stays as it came and new math shows as it was
// written.

const MAX_TEX_CHARS = 2_000;

type Render = typeof renderTex;

// eslint-disable-next-line @typescript-eslint/no-require-imports -- left out of the browser's first download
let render: Render | null = typeof window === "undefined" ? require("@/lib/math-engine").renderTex : null;
let loading: Promise<void> | null = null;
const waiting = new Set<() => void>();

/** Gets math ready, ahead of the first formula if called early. */
export function loadMath() {
  if (render) return;
  loading ??= import("@/lib/math-engine").then((engine) => {
    render = engine.renderTex;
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

/** Gets math ready, and says when it is, because typeset math is taller than the text it replaces. */
export function useMathReady(): boolean {
  useEffect(loadMath, []);
  return useSyncExternalStore(subscribe, () => render !== null, () => false);
}

const asWritten = (tex: string) => tex.replace(/&/g, "&amp;").replace(/</g, "&lt;");

export function MathSpan({ tex, display = false }: { tex: string; display?: boolean }) {
  const ready = useSyncExternalStore(subscribe, () => render, () => render);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(loadMath, []);
  // The same object until the math changes, or React would write it again on every render.
  const html = useMemo(
    () => ({ __html: tex.length > MAX_TEX_CHARS ? "" : ready ? ready(tex, display) : asWritten(tex) }),
    [ready, tex, display],
  );
  useEffect(() => {
    const el = box.current;
    if (!el || !display) return;
    let width = -1;
    const fit = () => {
      el.style.fontSize = "";
      const scale = fitScale(el.clientWidth, el.scrollWidth);
      if (scale < 1) el.style.fontSize = `${scale * 100}%`;
    };
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fit();
    });
    observer.observe(el);
    // Math fonts arrive after the first formula is on the page, and are wider.
    document.fonts.addEventListener("loadingdone", fit);
    return () => {
      observer.disconnect();
      document.fonts.removeEventListener("loadingdone", fit);
    };
  }, [display, html]);
  if (tex.length > MAX_TEX_CHARS) {
    return <span className="wrap-anywhere">{tex}</span>;
  }
  return (
    <span
      ref={box}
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
