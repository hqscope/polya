// One reply's visuals, for polya-tutor and polya-coach. Feed it the model's
// text as it streams; it returns what to send the student: text, a
// placeholder when a visual starts, and the checked visual (or a failure)
// when its block ends. A failed visual never costs the student the text.
//
// With visuals off it passes text straight through, byte for byte.
//
// Pure module (no Deno globals) so Node tests can import it.
import { VisualStreamSplitter } from "./visual-stream.ts";
import {
  MAX_VISUALS_PER_REPLY,
  validateVisual,
  VISUAL_KINDS,
  type ValidationContext,
  type VisualKind,
  type VisualSpec,
} from "./visuals.ts";

export type VisualOut =
  | { type: "text"; text: string }
  | { type: "visual_pending"; index: number; offset: number }
  | { type: "visual"; index: number; offset: number; spec: VisualSpec }
  | { type: "visual_error"; index: number };

/** A checked visual as it is stored in a message's meta.visuals. */
export interface StoredVisual {
  index: number;
  /** Where in the reply's text it appears (characters before it). */
  offset: number;
  spec: VisualSpec;
}

export interface VisualFailure {
  index: number;
  kind: VisualKind | "unknown";
  /** Short code for logs and polya_visual_events: invalid, leak, uncited, kind_off, too_many, unclosed, not_here. */
  code: string;
  /** Field-level detail for server logs; never includes the student's text. */
  detail: string;
}

export class VisualTurn {
  private readonly splitter = new VisualStreamSplitter();
  private readonly offsets = new Map<number, number>();
  private displayText = "";
  readonly visuals: StoredVisual[] = [];
  readonly failures: VisualFailure[] = [];
  /** Quiz items dropped because their key didn't check out, per visual. */
  readonly droppedItems: { index: number; detail: string }[] = [];

  private readonly enabled: boolean;
  private readonly ctx: ValidationContext;
  private readonly showVisuals: boolean;

  /**
   * `enabled`: the model was told about visuals, so blocks are split out of the
   * text. `showVisuals` false refuses every block (a turn that must not show
   * one, such as a mastery check) while still keeping it out of the text.
   */
  constructor(enabled: boolean, ctx: ValidationContext, showVisuals = true) {
    this.enabled = enabled;
    this.ctx = { ...ctx };
    this.showVisuals = showVisuals;
  }

  /** The coach finds more evidence mid-turn; later visuals may cite it. */
  setSourceCount(count: number): void {
    this.ctx.sourceCount = count;
  }

  get text(): string {
    return this.displayText;
  }

  /** Whether anything has reached the student yet (text or a placeholder). */
  get shown(): boolean {
    return this.displayText.length > 0 || this.offsets.size > 0;
  }

  push(chunk: string): VisualOut[] {
    if (!this.enabled) return this.passText(chunk);
    return this.splitter.push(chunk).flatMap((event) => this.handle(event));
  }

  end(): VisualOut[] {
    if (!this.enabled) return [];
    return this.splitter.end().flatMap((event) => this.handle(event));
  }

  private passText(text: string): VisualOut[] {
    if (!text) return [];
    this.displayText += text;
    return [{ type: "text", text }];
  }

  private handle(event: ReturnType<VisualStreamSplitter["push"]>[number]): VisualOut[] {
    switch (event.type) {
      case "text":
        return this.passText(event.text);
      case "visual_start":
        this.offsets.set(event.index, this.displayText.length);
        return [{ type: "visual_pending", index: event.index, offset: this.displayText.length }];
      case "visual_end": {
        const offset = this.offsets.get(event.index) ?? this.displayText.length;
        const kind = kindOf(event.raw);
        if (event.index >= MAX_VISUALS_PER_REPLY) {
          return this.fail(event.index, kind, "too_many", "more visuals than one reply allows");
        }
        if (!event.closed) return this.fail(event.index, kind, "unclosed", "the reply ended inside a visual");
        if (!this.showVisuals) return this.fail(event.index, kind, "not_here", "this turn doesn't show visuals");
        const result = validateVisual(event.raw, this.ctx);
        if (!result.ok) return this.fail(event.index, kind, result.code, result.error);
        for (const detail of result.dropped) this.droppedItems.push({ index: event.index, detail });
        this.visuals.push({ index: event.index, offset, spec: result.spec });
        return [{ type: "visual", index: event.index, offset, spec: result.spec }];
      }
    }
  }

  private fail(index: number, kind: VisualFailure["kind"], code: string, detail: string): VisualOut[] {
    this.failures.push({ index, kind, code, detail });
    return [{ type: "visual_error", index }];
  }
}

/** The kind a raw block names, when it can be read, for logging a failure. */
function kindOf(raw: string): VisualKind | "unknown" {
  const match = /"kind"\s*:\s*"([a-z_]+)"/.exec(raw);
  const kind = match?.[1];
  return kind && (VISUAL_KINDS as readonly string[]).includes(kind) ? (kind as VisualKind) : "unknown";
}

/** Reads meta.visuals from a stored message; anything malformed is skipped. */
export function storedVisuals(meta: unknown): StoredVisual[] {
  if (typeof meta !== "object" || meta === null) return [];
  const list = (meta as { visuals?: unknown }).visuals;
  if (!Array.isArray(list)) return [];
  return list.filter(
    (v): v is StoredVisual =>
      typeof v === "object" &&
      v !== null &&
      typeof (v as StoredVisual).index === "number" &&
      typeof (v as StoredVisual).offset === "number" &&
      typeof (v as StoredVisual).spec === "object" &&
      (v as StoredVisual).spec !== null &&
      (VISUAL_KINDS as readonly string[]).includes((v as StoredVisual).spec.kind),
  );
}

/**
 * An assistant reply as later turns see it: its text, plus one line per
 * visual it showed, so the model knows what the student has in front of them.
 * Deterministic, so stored history keeps rendering byte-identically.
 */
export function assistantHistoryText(content: string, meta: unknown): string {
  const visuals = storedVisuals(meta);
  if (visuals.length === 0) return content;
  return `${content}\n\n${visuals.map((v) => visualNote(v.spec)).join("\n")}`;
}

/** One line naming a visual a reply showed, for history and stored text. */
export function visualNote(spec: VisualSpec): string {
  return `(Shown with this reply: an interactive ${spec.kind.replace(/_/g, " ")}, "${spec.title}".)`;
}
