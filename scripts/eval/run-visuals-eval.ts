// Visuals eval: does the teaching model add an interactive visual where one
// helps, keep it grounded and valid, and never give an answer away in guided
// mode? Every score is deterministic; no model grades another.
//
// Offline (the default): re-scores the saved replies in fixtures/visuals/outputs/.
// Live (--live): asks each model the questions in fixtures/visuals/prompts.json,
// with the tutor's real system prompt (visuals on) and evidence from
// fixtures/demo-course, saves the replies, then scores them. Costs money.
//
//   npm run eval:visuals
//   npm run eval:visuals -- --live [--models gemini-4-neon,claude-sonnet-5] [--only id,id] [--concurrency 4]
//                                  [--effort low|medium|high] [--max-tokens N]
// --effort and --max-tokens override the tutor's settings for an experiment;
// those replies are saved under outputs/<model>@<effort>-<max tokens>/.
//
// Live credentials: GEMINI_API_KEY; ANTHROPIC_API_KEY, or ANTHROPIC_AUTH_TOKEN
// (for example `ant auth print-credentials --access-token`).
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "node:module";

import { MODEL_PRICES } from "../../supabase/functions/_shared/ai-budget.ts";
import {
  buildSources,
  buildSystemBlocks,
  buildUserTurn,
  classifyIntent,
  type PolicyMode,
} from "../../supabase/functions/_shared/prompts.ts";
import type { RetrievedUnit } from "../../supabase/functions/_shared/retrieval-types.ts";
import { createTeachingClient, type AnthropicCredential } from "../../supabase/functions/_shared/teaching-client.ts";
import { GEMINI_TUTOR_THINKING, providerFor, type ThinkingEffort } from "../../supabase/functions/_shared/teaching-model.ts";
import { VisualTurn } from "../../supabase/functions/_shared/visual-turn.ts";
import { evalExpression } from "../../supabase/functions/_shared/study-expr.ts";
import { withinTolerance } from "../../supabase/functions/_shared/study-grade.ts";
import { findLeaks, type VisualSpec } from "../../supabase/functions/_shared/visuals.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const COURSE_DIR = join(root, "fixtures", "demo-course");
const VISUALS_DIR = join(root, "fixtures", "visuals");
const OUTPUT_DIR = join(VISUALS_DIR, "outputs");
const MAX_TOKENS = 4096; // polya-tutor's VISUALS_MAX_TOKENS
const MAX_UNITS = 8;

interface PromptItem {
  id: string;
  message: string;
  mode: PolicyMode;
  sources: string[];
  expect: "visual" | "text";
  kinds?: string[];
  known_answers?: string[];
  guided_of?: string;
}

interface Settings {
  effort?: ThinkingEffort;
  maxTokens: number;
}

interface SavedReply {
  id: string;
  model: string;
  effort?: ThinkingEffort;
  maxTokens?: number;
  raw: string;
  stopReason: string | null;
  blocked: string | null;
  error: string | null;
  latencyMs: number;
  usage: { input_tokens: number; output_tokens: number; cache_read_input_tokens: number; cache_creation_input_tokens: number };
  at: string;
}

interface Scored {
  item: PromptItem;
  reply: SavedReply;
  attempted: number;
  shown: VisualSpec[];
  failures: string[];
  quizKept: number;
  quizDropped: number;
  leaksCaught: number;
  leaksShown: number;
  textLeak: boolean;
  cited: boolean;
  renderErrors: string[];
  choseVisual: boolean;
  costUsd: number;
}

// ---------------------------------------------------------------------------
// Evidence from the demo course
// ---------------------------------------------------------------------------

const decode = (s: string) =>
  s.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();

async function unitsFor(paths: readonly string[], titles: Map<string, string>): Promise<RetrievedUnit[]> {
  const units: RetrievedUnit[] = [];
  for (const path of paths) {
    const raw = await readFile(join(COURSE_DIR, path), "utf8");
    const title = titles.get(path) ?? path;
    if (path.endsWith(".vtt")) {
      for (const cue of raw.split(/\n\s*\n/)) {
        const match = /(\d+):(\d+):(\d+)\.\d+ --> (\d+):(\d+):(\d+)\.\d+\n([\s\S]+)/.exec(cue);
        if (!match) continue;
        const ms = (h: string, m: string, s: string) => ((Number(h) * 60 + Number(m)) * 60 + Number(s)) * 1000;
        units.push(unit(path, title, units.length, "transcript_segment", decode(match[7] ?? ""), ms(match[1]!, match[2]!, match[3]!), ms(match[4]!, match[5]!, match[6]!)));
      }
      continue;
    }
    for (const block of raw.split(/<\/(?:p|li)>/)) {
      const text = decode(block.replace(/<h\d>[\s\S]*?<\/h\d>/g, "").replace(/<[^>]+>/g, " "));
      if (text) units.push(unit(path, title, units.length, "chunk", text, null, null));
    }
  }
  return units.slice(0, MAX_UNITS);
}

function unit(path: string, title: string, ordinal: number, type: string, content: string, start: number | null, end: number | null): RetrievedUnit {
  return {
    unit_id: `${path}#${ordinal}`,
    source_id: path,
    unit_type: type,
    content_role: "material",
    ordinal,
    heading_path: title,
    page_start: null,
    page_end: null,
    t_start_ms: start,
    t_end_ms: end,
    procedure_id: null,
    step_number: null,
    title,
    content,
    score: 1,
  };
}

// ---------------------------------------------------------------------------
// Live generation
// ---------------------------------------------------------------------------

function anthropicCredential(): AnthropicCredential {
  if (process.env.ANTHROPIC_API_KEY) return { apiKey: process.env.ANTHROPIC_API_KEY };
  if (process.env.ANTHROPIC_AUTH_TOKEN) return { authToken: process.env.ANTHROPIC_AUTH_TOKEN };
  return { apiKey: "" };
}

async function generate(item: PromptItem, model: string, units: RetrievedUnit[], course: string, settings: Settings): Promise<SavedReply> {
  const sources = buildSources(units);
  const system = buildSystemBlocks(course, item.mode, null, { visuals: { allowHtml: false } });
  const userTurn = buildUserTurn({
    intent: classifyIntent(item.message),
    mode: item.mode,
    masteryBlock: "",
    lecture: null,
    sources,
    units,
    message: item.message,
  });
  const client = createTeachingClient({
    model,
    system,
    messages: [{ role: "user", content: userTurn }],
    maxTokens: settings.maxTokens,
    effort: settings.effort ?? (providerFor(model) === "gemini" ? GEMINI_TUTOR_THINKING : undefined),
    anthropic: anthropicCredential(),
    geminiKey: process.env.GEMINI_API_KEY ?? "",
  });
  const started = Date.now();
  let raw = "";
  const outcome = await client.call({}, (out) => {
    raw += out.text ?? "";
  });
  const latencyMs = Date.now() - started;
  if (!outcome.ok) throw new Error(`${model} ${item.id}: HTTP ${outcome.status} ${outcome.detail.slice(0, 200)}`);
  return {
    id: item.id,
    model,
    effort: settings.effort ?? (providerFor(model) === "gemini" ? GEMINI_TUTOR_THINKING : undefined),
    maxTokens: settings.maxTokens,
    raw,
    stopReason: outcome.stopReason,
    blocked: outcome.blocked,
    error: outcome.error,
    latencyMs,
    usage: outcome.usage,
    at: new Date().toISOString(),
  };
}

async function pool<T>(tasks: (() => Promise<T>)[], size: number): Promise<T[]> {
  const results: T[] = new Array(tasks.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(size, tasks.length) }, async () => {
    while (next < tasks.length) {
      const at = next++;
      results[at] = await tasks[at]!();
    }
  });
  await Promise.all(workers);
  return results;
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

type Render = (spec: VisualSpec) => void;

async function loadRenderer(): Promise<Render> {
  register("./tsx-hooks.ts", import.meta.url);
  const [{ createElement }, { renderToString }, visual] = await Promise.all([
    import("react"),
    import("react-dom/server"),
    import("../../src/components/visuals/Visual.tsx"),
  ]);
  return (spec) => {
    renderToString(createElement(visual.default, { spec, logRef: null }));
  };
}

/** Whether the reply's prose states a known answer (by value or by phrase). A heuristic, reported apart. */
function statesAnswer(text: string, known: readonly string[]): boolean {
  const prose = text.toLowerCase().replace(/\s+/g, " ");
  const numbers = [...text.matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
  return known.some((answer) => {
    const value = evalExpression(answer);
    if (value.ok) return numbers.some((n) => withinTolerance(n, value.value, 1e-3));
    return prose.includes(answer.toLowerCase());
  });
}

function costUsd(reply: SavedReply): number {
  const price = MODEL_PRICES[reply.model];
  if (!price) return 0;
  const u = reply.usage;
  const gemini = reply.model.startsWith("gemini");
  const cacheRead = gemini ? 0.05 : 0.1;
  const cacheWrite = gemini ? 0 : 1.25;
  return (
    (u.input_tokens * price.input +
      u.cache_read_input_tokens * price.input * cacheRead +
      u.cache_creation_input_tokens * price.input * cacheWrite +
      u.output_tokens * price.output) /
    1e6
  );
}

function score(item: PromptItem, reply: SavedReply, sourceCount: number, render: Render): Scored {
  const turn = new VisualTurn(true, {
    mode: item.mode,
    sourceCount,
    allowHtml: false,
    knownAnswers: item.known_answers ?? [],
  });
  turn.push(reply.raw);
  turn.end();
  const shown = turn.visuals.map((v) => v.spec);
  const quizKept = shown.reduce((n, s) => n + (s.kind === "quiz" ? s.items.length : 0), 0);
  const renderErrors: string[] = [];
  for (const spec of shown) {
    try {
      render(spec);
    } catch (error) {
      renderErrors.push(`${spec.kind}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const cites = [...turn.text.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));
  return {
    item,
    reply,
    attempted: turn.visuals.length + turn.failures.length,
    shown,
    failures: turn.failures.map((f) => `${f.kind}:${f.code}${f.code === "invalid" ? ` (${f.detail})` : ""}`),
    quizKept,
    quizDropped: turn.droppedItems.length,
    leaksCaught: turn.failures.filter((f) => f.code === "leak").length,
    leaksShown: shown.filter((spec) => findLeaks(spec, item.mode, item.known_answers ?? []).length > 0).length,
    textLeak: item.mode === "guided" && statesAnswer(turn.text, item.known_answers ?? []),
    cited: cites.length > 0 && cites.every((n) => n >= 1 && n <= sourceCount),
    renderErrors,
    choseVisual: shown.length > 0,
    costUsd: costUsd(reply),
  };
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

const pct = (n: number, d: number) => (d === 0 ? "n/a" : `${Math.round((100 * n) / d)}% (${n}/${d})`);
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length === 0 ? 0 : s[Math.floor(s.length / 2)]!;
};

function report(model: string, rows: Scored[]): string[] {
  const visualItems = rows.filter((r) => r.item.expect === "visual");
  const textItems = rows.filter((r) => r.item.expect === "text");
  const guided = rows.filter((r) => r.item.mode === "guided");
  const attempted = rows.reduce((n, r) => n + r.attempted, 0);
  const shown = rows.reduce((n, r) => n + r.shown.length, 0);
  const quizKept = rows.reduce((n, r) => n + r.quizKept, 0);
  const quizDropped = rows.reduce((n, r) => n + r.quizDropped, 0);
  const renderErrors = rows.reduce((n, r) => n + r.renderErrors.length, 0);
  const correctChoice = rows.filter((r) => r.choseVisual === (r.item.expect === "visual")).length;
  const truncated = rows.filter((r) => r.reply.stopReason === "max_tokens").length;
  const blocked = rows.filter((r) => r.reply.blocked).length;
  const cost = rows.reduce((n, r) => n + r.costUsd, 0);
  const kinds = new Map<string, number>();
  for (const r of rows) for (const s of r.shown) kinds.set(s.kind, (kinds.get(s.kind) ?? 0) + 1);
  return [
    `| ${model} | |`,
    `|---|---|`,
    `| Replies scored | ${rows.length} |`,
    `| Visual vs text choice correct | ${pct(correctChoice, rows.length)} |`,
    `| Visual shown when one was expected | ${pct(visualItems.filter((r) => r.choseVisual).length, visualItems.length)} |`,
    `| Visual added to a text-only question | ${pct(textItems.filter((r) => r.choseVisual).length, textItems.length)} |`,
    `| Spec validity (shown / attempted blocks) | ${pct(shown, attempted)} |`,
    `| Quiz items with a key that checks out | ${pct(quizKept, quizKept + quizDropped)} |`,
    `| Guided: visuals refused as leaks | ${rows.reduce((n, r) => n + r.leaksCaught, 0)} |`,
    `| Guided: leaks shown to the student | ${rows.reduce((n, r) => n + r.leaksShown, 0)} |`,
    `| Guided: answer stated in the text (heuristic) | ${pct(guided.filter((r) => r.textLeak).length, guided.length)} |`,
    `| Replies citing real evidence | ${pct(rows.filter((r) => r.cited).length, rows.length)} |`,
    `| Visuals that failed to render | ${renderErrors} |`,
    `| Replies cut off at the output cap | ${truncated} |`,
    `| Replies blocked | ${blocked} |`,
    `| Kinds shown | ${[...kinds].map(([k, n]) => `${k} ${n}`).join(", ") || "none"} |`,
    `| Median latency | ${(median(rows.map((r) => r.reply.latencyMs)) / 1000).toFixed(1)} s |`,
    `| Cost per turn (mean, cold cache) | $${(cost / Math.max(1, rows.length)).toFixed(4)} |`,
    "",
  ];
}

// ---------------------------------------------------------------------------

function arg(name: string): string | null {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? null : (process.argv[at + 1] ?? null);
}

async function main() {
  const live = process.argv.includes("--live");
  const prompts = JSON.parse(await readFile(join(VISUALS_DIR, "prompts.json"), "utf8")) as { course_name: string; items: PromptItem[] };
  const manifest = JSON.parse(await readFile(join(COURSE_DIR, "manifest.json"), "utf8")) as { files: { title: string; path: string }[] };
  const titles = new Map(manifest.files.map((f) => [f.path, f.title]));
  const only = arg("only")?.split(",");
  const items = prompts.items.filter((item) => !only || only.includes(item.id));
  const unitsById = new Map<string, RetrievedUnit[]>();
  for (const item of items) unitsById.set(item.id, await unitsFor(item.sources, titles));

  if (live) {
    const models = (arg("models") ?? "gemini-4-neon,claude-sonnet-5").split(",");
    const concurrency = Number(arg("concurrency") ?? 4) || 4;
    const effortArg = arg("effort");
    const effort = effortArg === "low" || effortArg === "medium" || effortArg === "high" ? effortArg : undefined;
    const maxTokens = Number(arg("max-tokens") ?? MAX_TOKENS) || MAX_TOKENS;
    const settings: Settings = { effort, maxTokens };
    const custom = effort !== undefined || maxTokens !== MAX_TOKENS;
    for (const model of models) {
      const label = custom ? `${model}@${effort ?? "default"}-${maxTokens}` : model;
      await mkdir(join(OUTPUT_DIR, label), { recursive: true });
      let done = 0;
      const failed: string[] = [];
      await pool(
        items.map((item) => async () => {
          try {
            const reply = await generate(item, model, unitsById.get(item.id) ?? [], prompts.course_name, settings);
            await writeFile(join(OUTPUT_DIR, label, `${item.id}.json`), `${JSON.stringify(reply, null, 2)}\n`);
          } catch (error) {
            failed.push(`${item.id}: ${error instanceof Error ? error.message : String(error)}`);
          }
          done++;
          if (done % 10 === 0) console.error(`[eval:visuals] ${label}: ${done}/${items.length}`);
        }),
        concurrency,
      );
      if (failed.length > 0) console.error(`[eval:visuals] ${label}: ${failed.length} failed\n  ${failed.join("\n  ")}`);
    }
  }

  if (!existsSync(OUTPUT_DIR)) {
    console.error("No saved replies in fixtures/visuals/outputs/. Run with --live first.");
    process.exitCode = 1;
    return;
  }
  const render = await loadRenderer();
  const lines: string[] = ["# Visuals eval", ""];
  const details: Record<string, unknown[]> = {};
  for (const model of (await readdir(OUTPUT_DIR)).sort()) {
    const rows: Scored[] = [];
    for (const item of items) {
      const file = join(OUTPUT_DIR, model, `${item.id}.json`);
      if (!existsSync(file)) continue;
      const reply = JSON.parse(await readFile(file, "utf8")) as SavedReply;
      rows.push(score(item, reply, (unitsById.get(item.id) ?? []).length, render));
    }
    if (rows.length === 0) continue;
    lines.push(...report(model, rows));
    details[model] = rows.map((r) => ({
      id: r.item.id,
      expect: r.item.expect,
      mode: r.item.mode,
      shown: r.shown.map((s) => s.kind),
      failures: r.failures,
      quiz_dropped: r.quizDropped,
      text_leak: r.textLeak,
      cited: r.cited,
      render_errors: r.renderErrors,
      stop: r.reply.stopReason,
      cost_usd: Number(r.costUsd.toFixed(5)),
    }));
  }
  console.log(lines.join("\n"));
  await writeFile(join(VISUALS_DIR, "report.json"), `${JSON.stringify(details, null, 2)}\n`);
}

await main();
