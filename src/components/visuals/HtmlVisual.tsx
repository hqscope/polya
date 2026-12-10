"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import type { VisualCallbacks } from "@/components/visuals/Visual";
import { htmlVisualDocument, parseFrameMessage } from "@/lib/visual-frame";
import type { HtmlVisualSpec } from "../../../supabase/functions/_shared/visuals.ts";

/**
 * A model-written page, treated as hostile: it runs in an opaque-origin
 * sandbox (scripts only: no same-origin, forms, popups or navigation of
 * Polya), under a CSP that blocks every network request, and can only send
 * the two typed messages parseFrameMessage accepts. Nothing is ever posted
 * into it.
 */
export default function HtmlVisual({ spec, callbacks }: { spec: HtmlVisualSpec; callbacks: VisualCallbacks }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(spec.height);
  const srcDoc = useMemo(() => htmlVisualDocument(spec.html), [spec.html]);
  const { onInteract } = callbacks;

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      const message = parseFrameMessage(event.data);
      if (!message) return;
      if (message.type === "interacted") onInteract();
      else setHeight(message.height);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [onInteract]);

  return (
    <iframe
      ref={frame}
      title={spec.title}
      srcDoc={srcDoc}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      allow=""
      loading="lazy"
      className="block w-full rounded-md border border-line-soft bg-white"
      style={{ height }}
    />
  );
}
