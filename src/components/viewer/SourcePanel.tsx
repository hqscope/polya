"use client";

import { useEffect, useRef, useState } from "react";

import CitationPassage from "@/components/viewer/CitationPassage";
import { citedSource } from "@/lib/cited-source";
import { openDatabase } from "@/lib/supabase/lazy";
import { KEY_OPENS_IN, sourceLocation } from "@/lib/citations";
import { sourceOpenLabel } from "@/lib/sources";
import type { TutorSource } from "@/lib/sse";
import { useMediaQuery } from "@/lib/use-media-query";
import { STAGED as REPLACING_FROM } from "../../../supabase/functions/_shared/staged-passages.ts";

interface Props {
  source: TutorSource;
  onBack: () => void;
  /** The back button's text: the rail goes back to its list, the phone sheet closes. */
  backLabel?: string;
}

// Links to a stored file last five minutes, so the ones a student can still
// click are renewed before that.
const LINK_SECONDS = 300;
const RENEW_MS = 4 * 60_000;

interface SourceMeta {
  origin: string;
  canvas_url: string | null;
  storage_path: string | null;
}

// Reset the viewer synchronously when a different citation replaces it. A
// previous private link or passage should never appear under the new title.
export default function SourcePanel(props: Props) {
  const { source_id, unit_id, page_start, n } = props.source;
  return <OpenedSource key={JSON.stringify([source_id, unit_id, page_start, n])} {...props} />;
}

function OpenedSource({ source, onBack, backLabel = "← All sources" }: Props) {
  const [meta, setMeta] = useState<SourceMeta | null>(null);
  const [signedUrl, setSignedUrl] = useState<string | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  // What "Open the PDF" and "Open the photo" point to. Kept apart from the
  // address on show, so renewing it doesn't reload the page being read.
  const [freshLink, setFreshLink] = useState<string | null>(null);
  const [bodyText, setBodyText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The file was removed, or read again since this answer, so the cited passage is gone.
  const [gone, setGone] = useState<"file" | "passage" | null>(null);
  // An answer key the course's study mode keeps closed: what to call it instead.
  const [closed, setClosed] = useState<string | null>(source.closed ? source.title : null);
  const [attempt, setAttempt] = useState(0);
  // Phones and tablets show only a PDF's first page inside a page, or nothing.
  const framesPdf = !useMediaQuery("(pointer: coarse)", false);
  const { source_id: sourceId, unit_id: unitId, page_start: startPage } = source;
  const excerpt = source.n > 0 && unitId && typeof source.snippet === "string" ? source.snippet : "";

  // Beside the page, a source opened from the keyboard takes the focus and gives it back. A sheet does its own.
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const opener = document.activeElement;
    if (!(opener instanceof HTMLElement) || !opener.matches(":focus-visible") || panel.current?.closest('[role="dialog"]')) return;
    panel.current?.focus();
    return () => {
      if (document.activeElement === document.body) opener.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    if (source.closed) return;
    const controller = new AbortController();
    const { signal } = controller;
    (async () => {
      const supabase = await openDatabase();

      const cited = await citedSource(supabase, { sourceId, unitId, signal });
      if (signal.aborted) return;
      if (cited.state === "gone") {
        setGone("file");
        return;
      }
      if (cited.state === "closed") {
        setClosed(cited.label);
        return;
      }
      const { row, unit, unread } = cited;
      setMeta(row as SourceMeta);
      // The file can be the new one a moment before its old passages go.
      const changing = row.status === "embedding" && row.chunks_embedded >= REPLACING_FROM;
      if (unitId && ((!unit && !unread) || changing)) setGone("passage");

      if (row.source_kind === "image" && row.storage_path) {
        // A photo the student added: show the photo itself.
        const { data: signed } = await supabase.storage
          .from("polya_documents")
          .createSignedUrl(row.storage_path, LINK_SECONDS);
        if (signal.aborted) return;
        if (signed?.signedUrl) setPhotoUrl(signed.signedUrl);
        else setError("Couldn't load the photo.");
      } else if (row.source_kind === "pdf" && row.storage_path) {
        const { data: signed } = await supabase.storage
          .from("polya_documents")
          .createSignedUrl(row.storage_path, LINK_SECONDS);
        if (signal.aborted) return;
        if (signed?.signedUrl) {
          const page = startPage ?? 1;
          setSignedUrl(`${signed.signedUrl}#page=${page}&view=FitH`);
          if (unitId && !changing && unit?.content?.trim()) setBodyText(unit.content);
        } else {
          setError("Couldn't load the document.");
        }
      } else {
        // page / assignment / syllabus / transcript — show the stored unit text.
        if (unread) throw unread;
        if (changing && unitId) return;
        if (typeof unit?.content === "string" && unit.content.trim()) setBodyText(unit.content);
        else if (unitId) setGone("passage");
        else setError("Couldn’t find any text in this file.");
      }
    })().catch(() => {
      if (!signal.aborted) setError("Couldn’t open that source.");
    });
    return () => controller.abort();
  }, [source.closed, sourceId, startPage, unitId, attempt]);

  const storedPath = signedUrl || photoUrl ? meta?.storage_path : null;
  useEffect(() => {
    if (!storedPath) return;
    let live = true;
    let renewedAt = Date.now();
    const renew = async () => {
      const { data } = await (await openDatabase()).storage
        .from("polya_documents")
        .createSignedUrl(storedPath, LINK_SECONDS);
      if (!live || !data?.signedUrl) return;
      renewedAt = Date.now();
      setFreshLink(data.signedUrl);
    };
    const timer = setInterval(() => void renew(), RENEW_MS);
    // Timers sleep with the tab, so catch up when the student comes back.
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - renewedAt >= RENEW_MS) void renew();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [storedPath]);

  const passage = signedUrl && framesPdf ? null : bodyText;

  return (
    <div ref={panel} role="group" aria-label={closed ?? source.title} tabIndex={-1}
      onKeyDown={(event) => { if (event.key === "Escape") onBack(); }}
      className="flex h-full min-h-0 min-w-0 flex-col -outline-offset-2">
      <div className="flex h-10 shrink-0 items-center border-b border-line-soft px-3.5">
        <button
          type="button"
          onClick={onBack}
          className="cursor-pointer py-2.5 pr-3 text-[12px] font-medium text-ink3 hover:text-ink"
        >
          {backLabel}
        </button>
      </div>

      <div className="flex shrink-0 flex-col gap-1.5 border-b border-line-soft px-3.5 py-3">
        <div className="flex min-w-0 items-center gap-[7px]">
          {source.n > 0 ? (
            <span className="inline-flex min-h-[15px] min-w-[15px] shrink-0 items-center justify-center rounded bg-accent px-1 text-[10px] font-bold text-on-accent">
              {source.n}
            </span>
          ) : null}
          <span className="truncate text-[13px] font-semibold" title={closed ?? source.title}>
            {closed ?? source.title}
          </span>
        </div>
        {closed ? null : (
          <span className="font-mono text-[10.5px] text-ink3">
            {sourceLocation(source)}
          </span>
        )}
      </div>

      <div className="flex min-h-0 flex-1 flex-col p-3">
        {error ? (
          <p role="alert" className="m-0 rounded-lg bg-amber-soft px-3 py-2.5 text-[12.5px] text-amber">
            {error}{" "}
            <button type="button" className="cursor-pointer font-semibold underline"
              onClick={() => { setError(null); setGone(null); setAttempt((n) => n + 1); }}>
              Try again
            </button>
          </p>
        ) : null}

        {closed ? <p role="status" className="m-0 px-1 text-[13px] leading-relaxed text-ink2">{KEY_OPENS_IN}</p> : null}

        {gone ? (
          <div role="status" className={`mb-2 flex min-h-0 flex-col gap-2 rounded-lg border border-line bg-surface p-3 text-[13px] leading-relaxed ${signedUrl || photoUrl ? "max-h-[40%] shrink-0" : ""}`}>
            <p className="m-0 text-ink">
              {gone === "file"
                ? "This file isn’t in your course anymore."
                : "This file has changed since this answer, so the part it cites may have moved or gone."}
              {excerpt.trim() ? " Here’s how the part Polya used began:" : ""}
            </p>
            {excerpt.trim() ? (
              <blockquote tabIndex={0} className="m-0 min-h-0 overflow-y-auto border-l-2 border-accent pl-3 whitespace-pre-wrap text-ink2 [overflow-wrap:anywhere]">
                {excerpt}
              </blockquote>
            ) : null}
            {gone === "passage" && !signedUrl && !photoUrl ? (
              <p className="m-0 text-ink2">You can open the current copy in Materials.</p>
            ) : null}
          </div>
        ) : null}

        {!gone && !passage && (signedUrl || photoUrl) && excerpt.trim() ? (
          <details className="mb-2 shrink-0 rounded-lg border border-line bg-surface px-3">
            <summary className="cursor-pointer py-2.5 text-[12px] font-medium text-accent-ink">Citation excerpt</summary>
            <p tabIndex={0} className="m-0 max-h-[16dvh] overflow-y-auto overscroll-contain pb-3 text-[13px] leading-relaxed whitespace-pre-wrap text-ink2 [overflow-wrap:anywhere]">
              {excerpt}
            </p>
          </details>
        ) : null}

        {signedUrl && framesPdf ? (
          <iframe
            title={source.title}
            src={signedUrl}
            className="min-h-0 w-full flex-1 rounded-lg border border-line bg-surface"
          />
        ) : null}

        {photoUrl ? (
          <div className="flex min-h-0 flex-1 items-start justify-center overflow-auto rounded-lg border border-line bg-surface p-2">
            {/* eslint-disable-next-line @next/next/no-img-element -- a short-lived private link can't go through image optimization */}
            <img src={photoUrl} alt={source.title} className="h-auto max-w-full rounded" />
          </div>
        ) : null}

        {signedUrl && !framesPdf && !passage && !gone ? (
          <p className="m-0 px-1 text-[13px] leading-relaxed text-ink2">Open the PDF to read it.</p>
        ) : null}

        {passage ? (
          <CitationPassage text={passage} snippet={excerpt} />
        ) : null}

        {!signedUrl && !photoUrl && !bodyText && !error && !gone && !closed ? (
          <p className="m-0 px-1 text-[12.5px] text-ink3">Opening…</p>
        ) : null}
      </div>

      {signedUrl || photoUrl || meta?.canvas_url ? (
        <div className="flex shrink-0 flex-wrap gap-x-4 gap-y-1 border-t border-line-soft px-3.5 py-2.5">
          {signedUrl ? (
            <a
              href={freshLink ? `${freshLink}#page=${startPage ?? 1}&view=FitH` : signedUrl}
              target="_blank"
              rel="noreferrer"
              className="text-[12px] font-semibold"
            >
              Open the PDF{startPage ? ` (page ${startPage})` : ""} ↗
            </a>
          ) : null}
          {photoUrl ? (
            <a href={freshLink ?? photoUrl} target="_blank" rel="noreferrer" className="text-[12px] font-semibold">
              Open the photo ↗
            </a>
          ) : null}
          {meta?.canvas_url ? (
            <a
              href={meta.canvas_url}
              target="_blank"
              rel="noreferrer"
              className="text-[12px] font-semibold"
            >
              {sourceOpenLabel(meta.origin)} ↗
            </a>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
