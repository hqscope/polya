// Splits a streamed answer into the text the student reads and the visual
// blocks the model wrote inside it (```polya-visual fences). Text streams
// through as it arrives; a block is held back until its closing fence, then
// handed over whole for validation. Only the few characters that might be the
// start of a fence are ever held back.
//
// Pure module (no Deno globals) so Node tests can import it.

export const VISUAL_FENCE = "```polya-visual";

export type SplitEvent =
  | { type: "text"; text: string }
  | { type: "visual_start"; index: number }
  | { type: "visual_end"; index: number; raw: string; closed: boolean };

const CLOSE_RE = /\n[ \t]*```[ \t]*\n/;

export class VisualStreamSplitter {
  private pending = "";
  private block = "";
  private inside = false;
  private atLineStart = true;
  private count = 0;

  push(chunk: string): SplitEvent[] {
    const events: SplitEvent[] = [];
    let input = chunk;
    while (input) {
      if (this.inside) {
        this.block += input;
        input = "";
        const close = CLOSE_RE.exec(this.block);
        if (close) {
          const raw = this.block.slice(0, close.index);
          input = this.block.slice(close.index + close[0].length);
          this.block = "";
          this.inside = false;
          this.atLineStart = true;
          events.push({ type: "visual_end", index: this.count - 1, raw: raw.trim(), closed: true });
        }
        continue;
      }
      this.pending += input;
      input = "";
      const open = this.findFence();
      if (open !== -1) {
        this.emitText(this.pending.slice(0, open), events);
        input = this.pending.slice(open + VISUAL_FENCE.length);
        this.pending = "";
        this.inside = true;
        // The block's first newline is part of the closing pattern, so a
        // spec on the fence line itself still parses.
        this.block = "\n";
        events.push({ type: "visual_start", index: this.count++ });
        continue;
      }
      const hold = this.holdFrom();
      this.emitText(this.pending.slice(0, hold), events);
      this.pending = this.pending.slice(hold);
    }
    return events;
  }

  /** Call once the stream ends: flushes held text, and closes a block left open. */
  end(): SplitEvent[] {
    const events: SplitEvent[] = [];
    if (this.inside) {
      const trimmed = this.block.replace(/\n[ \t]*```[ \t]*$/, "");
      events.push({ type: "visual_end", index: this.count - 1, raw: trimmed.trim(), closed: trimmed !== this.block });
      this.block = "";
      this.inside = false;
    }
    this.emitText(this.pending, events);
    this.pending = "";
    return events;
  }

  private emitText(text: string, events: SplitEvent[]): void {
    if (!text) return;
    events.push({ type: "text", text });
    this.atLineStart = text.endsWith("\n");
  }

  /** Index of a fence that starts a line in `pending`, or -1. */
  private findFence(): number {
    let from = 0;
    while (true) {
      const at = this.pending.indexOf(VISUAL_FENCE, from);
      if (at === -1) return -1;
      const lineStart = at === 0 ? this.atLineStart : this.pending[at - 1] === "\n";
      if (lineStart) return at;
      from = at + 1;
    }
  }

  /** Where the text that might still become a fence begins; everything before it is safe to send. */
  private holdFrom(): number {
    const lastNewline = this.pending.lastIndexOf("\n");
    const start = lastNewline === -1 ? 0 : lastNewline + 1;
    if (lastNewline === -1 && !this.atLineStart) return this.pending.length;
    const tail = this.pending.slice(start);
    return VISUAL_FENCE.startsWith(tail) ? start : this.pending.length;
  }
}
