import katex from "katex";
// Adds \ce{…} and \pu{…} for chemical formulas, reactions and units.
import "katex/contrib/mhchem";

interface MacroContext {
  mode: "math" | "text";
  macros: { builtins: Record<string, Macro> };
}
type Macro = (context: MacroContext) => string;

/** Chemistry can only be drawn as math, so inside \text{…} it switches to math first. */
const alsoInText = (name: string): Macro => (context) => {
  const tex = context.macros.builtins[name]!(context);
  return context.mode === "text" ? `$${tex}$` : tex;
};

const CACHE_LIMIT = 500;
const cache = new Map<string, string>();

/**
 * LaTeX from course text and tutor answers as HTML. Both are untrusted, so
 * KaTeX runs with trust off (no \href, \url, \htmlClass…), never throws (a
 * malformed expression renders in red instead of breaking the message), and
 * caps macro expansion and sizes. Cached because a streaming answer re-renders
 * every math run on every delta.
 */
export function renderTex(tex: string, display: boolean): string {
  const cacheKey = `${display ? "D" : "I"}${tex}`;
  const hit = cache.get(cacheKey);
  if (hit !== undefined) return hit;
  const html = katex.renderToString(tex, {
    displayMode: display,
    throwOnError: false,
    trust: false,
    strict: "ignore",
    maxExpand: 200,
    maxSize: 20,
    // A new object each time, because \gdef writes to it.
    macros: { "\\ce": alsoInText("\\ce"), "\\pu": alsoInText("\\pu") },
    output: "htmlAndMathml",
  });
  if (cache.size >= CACHE_LIMIT) cache.clear();
  cache.set(cacheKey, html);
  return html;
}
