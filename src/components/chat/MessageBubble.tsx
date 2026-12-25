"use client";

import { useEffect } from "react";

import type { TutorSource } from "@/lib/sse";
import { MessagePhotos, type ChatPhoto } from "@/components/chat/Photos";
import RichText from "@/components/chat/RichText";
import MathText, { loadMath } from "@/components/MathText";
import Visual, { VisualPlaceholder } from "@/components/visuals/Visual";
import type { VisualSpec } from "../../../supabase/functions/_shared/visuals.ts";

/** A visual in an answer: where it sits in the text, and its spec once it has arrived. */
export interface ChatVisual {
  index: number;
  offset: number;
  spec: VisualSpec | null;
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  // The numbered evidence behind THIS answer — [n] pills resolve against it,
  // so citations stay correct across answers and on resumed conversations.
  sources?: TutorSource[];
  /** Photos the student attached to this message. */
  photos?: ChatPhoto[];
  /** The saved answer's id, once it has one. */
  id?: string;
  /** Interactive visuals shown inside this answer. */
  visuals?: ChatVisual[];
}

interface Props {
  message: ChatMessage;
  /** Index of this message in the conversation — citation clicks carry it. */
  messageIndex: number;
  onCiteClick?: (messageIndex: number, n: number) => void;
  activeCitation?: number | null;
  /** Show a blinking caret after the text while it streams in. */
  caret?: boolean;
  conversationId?: string | null;
}

export default function MessageBubble({
  message,
  messageIndex,
  onCiteClick,
  activeCitation,
  caret,
  conversationId = null,
}: Props) {
  // Any message can be followed by math, so have it ready.
  useEffect(loadMath, []);
  if (message.role === "user") {
    return (
      <div className="flex flex-col items-end gap-1.5">
        {message.photos?.length ? <MessagePhotos photos={message.photos} /> : null}
        {message.content.trim() ? (
          <div data-chat-body className="max-w-[78%] rounded-[10px] bg-line-soft px-[13px] py-[9px] text-[13.5px] leading-relaxed whitespace-pre-wrap wrap-anywhere">
            <MathText text={message.content} />
          </div>
        ) : null}
      </div>
    );
  }

  const handleCite = onCiteClick ? (n: number) => onCiteClick(messageIndex, n) : undefined;

  const pieces = splitAtVisuals(message.content, message.visuals ?? []);
  return (
    <div className="min-w-0 animate-fade-up text-[14px] leading-[1.75] text-ink wrap-break-word">
      {pieces.map((piece, i) =>
        piece.type === "text" ? (
          piece.text.trim() ? (
            <RichText
              key={i}
              text={piece.text}
              onCite={handleCite}
              activeCitation={activeCitation}
              caret={caret && i === pieces.length - 1}
            />
          ) : null
        ) : piece.visual.spec ? (
          <Visual
            key={`v${piece.visual.index}`}
            spec={piece.visual.spec}
            logRef={message.id ? { surface: "tutor", conversationId, messageId: message.id, index: piece.visual.index } : null}
            onCite={handleCite}
            activeCitation={activeCitation}
          />
        ) : (
          <VisualPlaceholder key={`v${piece.visual.index}`} />
        ),
      )}
    </div>
  );
}

type Piece = { type: "text"; text: string } | { type: "visual"; visual: ChatVisual };

/** The answer's text cut where each visual sits, with the visuals in between. */
function splitAtVisuals(text: string, visuals: readonly ChatVisual[]): Piece[] {
  if (visuals.length === 0) return [{ type: "text", text }];
  const pieces: Piece[] = [];
  let at = 0;
  for (const visual of [...visuals].sort((a, b) => a.offset - b.offset || a.index - b.index)) {
    const cut = Math.min(Math.max(visual.offset, at), text.length);
    if (cut > at) pieces.push({ type: "text", text: text.slice(at, cut) });
    pieces.push({ type: "visual", visual });
    at = cut;
  }
  pieces.push({ type: "text", text: text.slice(at) });
  return pieces;
}
