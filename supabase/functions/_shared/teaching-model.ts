// The one place that decides which model teaches in polya-tutor and
// polya-coach, and whether answers can carry interactive visuals.
//
// Env (edge-function secrets):
//   POLYA_TEACHING_MODEL  "claude-sonnet-5" (default) or "gemini-4-neon"
//   POLYA_VISUALS         "on" to let answers include interactive visuals
//   POLYA_VISUALS_HTML    "on" to also allow free-form sandboxed HTML visuals
//
// polya-study's question writer and checker stay on Claude on purpose: its
// independent re-solve is stronger when the checker is a different model
// family from the tutor.
//
// Pure module (no Deno globals) so Node's test runner covers it.
import type { AiProvider } from "./ai-budget.ts";

export const TEACHING_MODELS = ["claude-sonnet-5", "gemini-4-neon"] as const;
export type TeachingModel = (typeof TEACHING_MODELS)[number];

export const DEFAULT_TEACHING_MODEL: TeachingModel = "claude-sonnet-5";
/** Where a Neon turn goes when Neon fails before any text or is blocked. */
export const FALLBACK_TEACHING_MODEL: TeachingModel = "claude-sonnet-5";

/** Thinking depth, in the Claude `effort` vocabulary; Gemini's thinkingLevel uses the same words. */
export type ThinkingEffort = "low" | "medium" | "high";

/**
 * The tutor's thinking level on Gemini 4 Neon. Neon's thinking counts against
 * a reply's output cap (2,048 tokens in polya-tutor): at "high" and at
 * "medium" it spent the whole cap thinking on 5 of 8 eval questions and wrote
 * nothing; at "low", 1 of 8 ran out (npm run eval:visuals, 2026-12-06).
 */
export const GEMINI_TUTOR_THINKING: ThinkingEffort = "low";

export interface TeachingConfig {
  model: TeachingModel;
  visuals: boolean;
  visualsHtml: boolean;
  /** The raw POLYA_TEACHING_MODEL when it named no known model (the default was used). */
  unknownModel: string | null;
}

export function isTeachingModel(value: unknown): value is TeachingModel {
  return typeof value === "string" && (TEACHING_MODELS as readonly string[]).includes(value);
}

function flagOn(raw: string | undefined): boolean {
  return raw !== undefined && ["on", "true", "1", "yes"].includes(raw.trim().toLowerCase());
}

/** Reads the teaching settings. Anything unset or unrecognized means Claude and no visuals. */
export function teachingConfig(env: (name: string) => string | undefined): TeachingConfig {
  const raw = env("POLYA_TEACHING_MODEL")?.trim() ?? "";
  const known = isTeachingModel(raw);
  const visuals = flagOn(env("POLYA_VISUALS"));
  return {
    model: known ? raw : DEFAULT_TEACHING_MODEL,
    visuals,
    visualsHtml: visuals && flagOn(env("POLYA_VISUALS_HTML")),
    unknownModel: raw && !known ? raw : null,
  };
}

/** Which daily AI budget a model's calls are charged to (ai-budget.ts). */
export function providerFor(model: string): Extract<AiProvider, "anthropic" | "gemini"> {
  return model.startsWith("gemini-") ? "gemini" : "anthropic";
}

/** The models to try for a turn, in order: the chosen one, then the fallback when it differs. */
export function modelChain(model: string): string[] {
  return model === FALLBACK_TEACHING_MODEL ? [model] : [model, FALLBACK_TEACHING_MODEL];
}
