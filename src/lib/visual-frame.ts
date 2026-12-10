// The sandboxed frame for model-written HTML visuals: the document it loads
// and the only messages it may send back. Pure so Node tests can check both.

/** The frame's content security policy: inline script and style, data: images, nothing fetched. */
export const FRAME_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:";

export const FRAME_MIN_HEIGHT = 160;
export const FRAME_MAX_HEIGHT = 640;

/**
 * The srcdoc for a visual: the CSP meta tag comes first, before any of the
 * model's markup, so it governs everything the markup loads or runs.
 */
export function htmlVisualDocument(html: string): string {
  return `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${FRAME_CSP}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;font:14px/1.5 system-ui,sans-serif;color:#191f1d;background:#fff}</style></head><body>${html}</body></html>`;
}

/** What a frame may tell Polya: that the student used it, or how tall it wants to be. */
export type FrameMessage = { type: "interacted" } | { type: "height"; height: number };

/** Reads a postMessage payload from a frame; anything else is ignored. */
export function parseFrameMessage(data: unknown): FrameMessage | null {
  if (typeof data !== "object" || data === null) return null;
  const message = data as { polya?: unknown; type?: unknown; height?: unknown };
  if (message.polya !== 1) return null;
  if (message.type === "interacted") return { type: "interacted" };
  if (message.type === "height" && typeof message.height === "number" && Number.isFinite(message.height)) {
    return { type: "height", height: Math.round(Math.min(FRAME_MAX_HEIGHT, Math.max(FRAME_MIN_HEIGHT, message.height))) };
  }
  return null;
}
