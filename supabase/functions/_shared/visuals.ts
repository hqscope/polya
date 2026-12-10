// Interactive visuals in tutor and coach answers: the allowlisted kinds, their
// schemas, and the checks every spec passes before a student sees it.
//
// The model never sends code here. It writes a small JSON spec; Polya's own
// components draw it. Expressions go through study-expr (never eval), quiz
// keys are checked with study-grade before an item is kept, every visual must
// cite the course evidence it came from, and in the withholding study modes a
// spec that carries the final answer is refused.
//
// Pure module (no Deno globals): the edge functions, the app and Node tests
// all import it.
import { DISTRIBUTION_FAMILIES, FAMILY_PARAMS, paramProblem, type DistributionFamily } from "./distributions.ts";
import { evalExpression, evaluateExpr, isReservedName, parseExpr } from "./study-expr.ts";
import { withinTolerance, type PartKey } from "./study-grade.ts";

export const VISUAL_KINDS = [
  "function_plot",
  "distribution_explorer",
  "step_reveal",
  "labeled_diagram",
  "quiz",
  "flashcards",
  "html",
] as const;
export type VisualKind = (typeof VISUAL_KINDS)[number];

/** The study modes this checker knows; the same values as prompts.ts PolicyMode. */
export type VisualMode = "open" | "guided" | "practice" | "review";

/** Modes where a visual may not hand over the final answer. */
export function withholdsAnswers(mode: VisualMode): boolean {
  return mode === "guided" || mode === "practice";
}

interface VisualBase {
  title: string;
  /** One or two sentences on what the visual shows: the screen-reader label and the text fallback. */
  summary: string;
  /** Evidence numbers ([n]) the visual is built from. */
  cite: number[];
}

export interface PlotSlider {
  name: string;
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
}

export interface FunctionPlotSpec extends VisualBase {
  kind: "function_plot";
  x: { label: string; min: number; max: number };
  y: { label: string; min: number | null; max: number | null };
  curves: { expr: string; label: string }[];
  sliders: PlotSlider[];
  presets: { label: string; values: Record<string, number> }[];
  marks: { x: number; label: string }[];
}

export interface DistributionParam {
  name: string;
  min: number;
  max: number;
  step: number;
  value: number;
}

export interface DistributionExplorerSpec extends VisualBase {
  kind: "distribution_explorer";
  family: DistributionFamily;
  params: DistributionParam[];
  view: "density" | "cdf";
  highlight: { from: number; to: number } | null;
}

export interface Step {
  title: string;
  body: string;
}

export interface StepRevealSpec extends VisualBase {
  kind: "step_reveal";
  steps: Step[];
  /** The worked result. Never present in a withholding mode. */
  final: Step | null;
}

export const DIAGRAM_COLORS = ["ink", "muted", "accent", "blue", "green", "red", "amber", "purple"] as const;
export type DiagramColor = (typeof DIAGRAM_COLORS)[number];

export type DiagramShape =
  | { type: "rect"; x: number; y: number; w: number; h: number; color: DiagramColor; fill: boolean }
  | { type: "circle"; cx: number; cy: number; r: number; color: DiagramColor; fill: boolean }
  | { type: "line"; x1: number; y1: number; x2: number; y2: number; color: DiagramColor; arrow: boolean }
  | { type: "polygon"; points: [number, number][]; color: DiagramColor; fill: boolean }
  | { type: "path"; d: string; color: DiagramColor; fill: boolean };

export interface LabeledDiagramSpec extends VisualBase {
  kind: "labeled_diagram";
  width: number;
  height: number;
  shapes: DiagramShape[];
  labels: { x: number; y: number; text: string }[];
}

export type QuizOption = { text: string; expr: string };

export type QuizItem =
  | { type: "numeric"; prompt: string; answer_expr: string; explanation: string }
  | { type: "mc"; prompt: string; options: QuizOption[]; correct: number; explanation: string }
  | { type: "select_all"; prompt: string; options: QuizOption[]; correct: number[]; explanation: string };

export interface QuizSpec extends VisualBase {
  kind: "quiz";
  items: QuizItem[];
}

export interface FlashcardsSpec extends VisualBase {
  kind: "flashcards";
  cards: { front: string; back: string }[];
}

export interface HtmlVisualSpec extends VisualBase {
  kind: "html";
  html: string;
  height: number;
}

export type VisualSpec =
  | FunctionPlotSpec
  | DistributionExplorerSpec
  | StepRevealSpec
  | LabeledDiagramSpec
  | QuizSpec
  | FlashcardsSpec
  | HtmlVisualSpec;

// ---------------------------------------------------------------------------
// Limits
// ---------------------------------------------------------------------------
export const MAX_SPEC_CHARS = 24_000;
export const MAX_HTML_CHARS = 20_000;
export const MAX_VISUALS_PER_REPLY = 2;
const MAX_TITLE = 80;
const MAX_SUMMARY = 400;
const MAX_TEXT = 1_200;
const MAX_LABEL = 60;
const MAX_CURVES = 3;
const MAX_SLIDERS = 4;
const MAX_PRESETS = 4;
const MAX_MARKS = 6;
const MAX_STEPS = 8;
const MAX_SHAPES = 40;
const MAX_LABELS = 20;
const MAX_QUIZ_ITEMS = 5;
const MAX_OPTIONS = 6;
const MAX_CARDS = 12;
const MAX_DIAGRAM_SIZE = 600;
const PLOT_SAMPLES = 41;
const SLIDER_NAME_RE = /^[a-z][a-z0-9_]{0,11}$/i;
const PATH_D_RE = /^[MmLlHhVvCcSsQqTtAaZz0-9.,\s-]{1,1500}$/;
const CITE_RE = /\[(\d{1,3})\]/g;
const ANSWER_WORDS_RE = /\b(answer|solution|solved|correct value)\b/i;

// ---------------------------------------------------------------------------
// Reading untrusted JSON
// ---------------------------------------------------------------------------
class SpecError extends Error {}

function fail(message: string): never {
  throw new SpecError(message);
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function text(value: unknown, field: string, max: number, required = true): string {
  if (value === undefined || value === null) {
    if (required) fail(`${field} is missing`);
    return "";
  }
  if (typeof value !== "string") return fail(`${field} must be text`);
  const trimmed = value.trim();
  if (required && !trimmed) fail(`${field} is empty`);
  if (trimmed.length > max) fail(`${field} is too long`);
  return trimmed;
}

function num(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fail(`${field} must be a number`);
  return value;
}

function optionalNum(value: unknown, field: string): number | null {
  return value === undefined || value === null ? null : num(value, field);
}

function list(value: unknown, field: string, min: number, max: number): unknown[] {
  if (value === undefined && min === 0) return [];
  if (!Array.isArray(value)) return fail(`${field} must be a list`);
  if (value.length < min) fail(`${field} needs at least ${min}`);
  if (value.length > max) fail(`${field} allows at most ${max}`);
  return value;
}

function record(value: unknown, field: string): Record<string, unknown> {
  return isRecord(value) ? value : fail(`${field} must be an object`);
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fail(`${field} must be one of ${allowed.join(", ")}`);
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------
export interface ValidationContext {
  mode: VisualMode;
  /** How many evidence passages this turn has; citations must fall in 1..sourceCount. */
  sourceCount: number;
  /** Whether free-form sandboxed HTML visuals are allowed (POLYA_VISUALS_HTML). */
  allowHtml: boolean;
  /**
   * Final answers this turn must not give away. Empty in production (Polya
   * doesn't know the answer to a student's own question); the eval fills it
   * from its labels so leaks it can recognize are caught.
   */
  knownAnswers?: readonly string[];
}

export type ValidationResult =
  | { ok: true; spec: VisualSpec; dropped: string[] }
  | { ok: false; code: "invalid" | "leak" | "uncited" | "kind_off"; error: string };

/** Parses and checks one spec from the model. Never throws. */
export function validateVisual(raw: string | unknown, ctx: ValidationContext): ValidationResult {
  let value: unknown = raw;
  if (typeof raw === "string") {
    if (raw.length > MAX_SPEC_CHARS) return { ok: false, code: "invalid", error: "spec is too long" };
    try {
      value = JSON.parse(raw);
    } catch {
      return { ok: false, code: "invalid", error: "spec is not valid JSON" };
    }
  }
  const dropped: string[] = [];
  let spec: VisualSpec;
  try {
    spec = readSpec(record(value, "spec"), ctx, dropped);
  } catch (error) {
    if (error instanceof SpecError) {
      const code = error.message.startsWith("cite") ? "uncited" : error.message === "kind is off" ? "kind_off" : "invalid";
      return { ok: false, code, error: error.message };
    }
    throw error;
  }
  const leaks = findLeaks(spec, ctx.mode, ctx.knownAnswers ?? []);
  if (leaks.length > 0) return { ok: false, code: "leak", error: leaks.join("; ") };
  return { ok: true, spec, dropped };
}

function readSpec(input: Record<string, unknown>, ctx: ValidationContext, dropped: string[]): VisualSpec {
  const kind = oneOf(input.kind, VISUAL_KINDS, "kind");
  if (kind === "html" && !ctx.allowHtml) fail("kind is off");
  const base: VisualBase = {
    title: text(input.title, "title", MAX_TITLE),
    summary: text(input.summary, "summary", MAX_SUMMARY),
    cite: readCite(input.cite, ctx.sourceCount),
  };
  let spec: VisualSpec;
  switch (kind) {
    case "function_plot":
      spec = { kind, ...base, ...readPlot(input) };
      break;
    case "distribution_explorer":
      spec = { kind, ...base, ...readDistribution(input) };
      break;
    case "step_reveal":
      spec = { kind, ...base, ...readSteps(input) };
      break;
    case "labeled_diagram":
      spec = { kind, ...base, ...readDiagram(input) };
      break;
    case "quiz":
      spec = { kind, ...base, items: readQuiz(input, dropped) };
      break;
    case "flashcards":
      spec = {
        kind,
        ...base,
        cards: list(input.cards, "cards", 2, MAX_CARDS).map((card, i) => {
          const c = record(card, `cards[${i}]`);
          return { front: text(c.front, `cards[${i}].front`, MAX_TEXT), back: text(c.back, `cards[${i}].back`, MAX_TEXT) };
        }),
      };
      break;
    case "html":
      spec = {
        kind,
        ...base,
        html: text(input.html, "html", MAX_HTML_CHARS),
        height: clampHeight(optionalNum(input.height, "height")),
      };
      break;
  }
  checkInlineCitations(spec, ctx.sourceCount);
  return spec;
}

function readCite(value: unknown, sourceCount: number): number[] {
  if (sourceCount <= 0) return fail("cite: there is no course evidence to cite");
  const cites = list(value, "cite", 1, 8).map((n) => num(n, "cite"));
  const valid = [...new Set(cites.filter((n) => Number.isInteger(n) && n >= 1 && n <= sourceCount))];
  if (valid.length === 0) fail("cite: no citation matches the evidence");
  return valid;
}

/** Every [n] written inside a visual's text must name a real passage. */
function checkInlineCitations(spec: VisualSpec, sourceCount: number): void {
  for (const value of textFields(spec)) {
    for (const match of value.matchAll(CITE_RE)) {
      const n = Number(match[1]);
      if (n < 1 || n > sourceCount) fail(`cite: [${n}] doesn't match the evidence`);
    }
  }
}

function clampHeight(value: number | null): number {
  if (value === null) return 320;
  return Math.min(640, Math.max(160, Math.round(value)));
}

function readPlot(input: Record<string, unknown>): Omit<FunctionPlotSpec, "kind" | keyof VisualBase> {
  const xIn = record(input.x, "x");
  const x = { label: text(xIn.label, "x.label", MAX_LABEL, false), min: num(xIn.min, "x.min"), max: num(xIn.max, "x.max") };
  if (!(x.max > x.min)) fail("x.max must be greater than x.min");
  const yIn = input.y === undefined ? {} : record(input.y, "y");
  const y = {
    label: text(yIn.label, "y.label", MAX_LABEL, false),
    min: optionalNum(yIn.min, "y.min"),
    max: optionalNum(yIn.max, "y.max"),
  };
  if (y.min !== null && y.max !== null && !(y.max > y.min)) fail("y.max must be greater than y.min");

  const sliders = list(input.sliders, "sliders", 0, MAX_SLIDERS).map((raw, i) => {
    const s = record(raw, `sliders[${i}]`);
    const name = text(s.name, `sliders[${i}].name`, 12);
    if (!SLIDER_NAME_RE.test(name) || name === "x" || isReservedName(name)) fail(`sliders[${i}].name can't be used`);
    const slider = {
      name,
      label: text(s.label, `sliders[${i}].label`, MAX_LABEL),
      min: num(s.min, `sliders[${i}].min`),
      max: num(s.max, `sliders[${i}].max`),
      step: num(s.step, `sliders[${i}].step`),
      value: num(s.value, `sliders[${i}].value`),
    };
    if (!(slider.max > slider.min) || !(slider.step > 0) || (slider.max - slider.min) / slider.step > 10_000) {
      fail(`sliders[${i}] has a bad range`);
    }
    if (slider.value < slider.min || slider.value > slider.max) fail(`sliders[${i}].value is outside its range`);
    return slider;
  });
  const names = sliders.map((s) => s.name);
  if (new Set(names).size !== names.length) fail("slider names must differ");
  const variables = ["x", ...names];
  const defaults = Object.fromEntries(sliders.map((s) => [s.name, s.value]));

  const curves = list(input.curves, "curves", 1, MAX_CURVES).map((raw, i) => {
    const c = record(raw, `curves[${i}]`);
    const expr = text(c.expr, `curves[${i}].expr`, 300);
    const parsed = parseExpr(expr, variables);
    if (!parsed.ok) return fail(`curves[${i}].expr: ${parsed.error}`);
    let finite = 0;
    for (let k = 0; k < PLOT_SAMPLES; k++) {
      const xv = x.min + ((x.max - x.min) * k) / (PLOT_SAMPLES - 1);
      if (evaluateExpr(parsed.expr, { ...defaults, x: xv }).ok) finite++;
    }
    if (finite < PLOT_SAMPLES / 2) fail(`curves[${i}].expr can't be drawn over the x range`);
    return { expr, label: text(c.label, `curves[${i}].label`, MAX_LABEL, false) };
  });

  const presets = list(input.presets, "presets", 0, MAX_PRESETS).map((raw, i) => {
    const p = record(raw, `presets[${i}]`);
    const values = record(p.values, `presets[${i}].values`);
    const out: Record<string, number> = {};
    for (const slider of sliders) {
      if (values[slider.name] === undefined) continue;
      const v = num(values[slider.name], `presets[${i}].values.${slider.name}`);
      if (v < slider.min || v > slider.max) fail(`presets[${i}].values.${slider.name} is outside its slider`);
      out[slider.name] = v;
    }
    if (Object.keys(out).length === 0) fail(`presets[${i}] sets no slider`);
    return { label: text(p.label, `presets[${i}].label`, MAX_LABEL), values: out };
  });

  const marks = list(input.marks, "marks", 0, MAX_MARKS).map((raw, i) => {
    const m = record(raw, `marks[${i}]`);
    const xv = num(m.x, `marks[${i}].x`);
    if (xv < x.min || xv > x.max) fail(`marks[${i}].x is outside the x range`);
    return { x: xv, label: text(m.label, `marks[${i}].label`, MAX_LABEL) };
  });

  return { x, y, curves, sliders, presets, marks };
}

function readDistribution(input: Record<string, unknown>): Omit<DistributionExplorerSpec, "kind" | keyof VisualBase> {
  const family = oneOf(input.family, DISTRIBUTION_FAMILIES, "family");
  const given = list(input.params, "params", 1, 2).map((raw, i) => record(raw, `params[${i}]`));
  const params = FAMILY_PARAMS[family].map((rule) => {
    const p = given.find((g) => g.name === rule.name);
    if (!p) return fail(`params needs ${rule.name}`);
    const value = num(p.value, `${rule.name}.value`);
    const min = p.min === undefined ? value : num(p.min, `${rule.name}.min`);
    const max = p.max === undefined ? value : num(p.max, `${rule.name}.max`);
    const step = p.step === undefined ? (rule.integer ? 1 : (max - min) / 100 || 1) : num(p.step, `${rule.name}.step`);
    if (min > value || value > max || !(step > 0)) fail(`${rule.name} has a bad range`);
    if (min < rule.min || max > rule.max) fail(`${rule.name} is out of range`);
    if (rule.integer && (!Number.isInteger(min) || !Number.isInteger(max) || !Number.isInteger(step))) {
      fail(`${rule.name} must use whole numbers`);
    }
    return { name: rule.name, min, max, step, value };
  });
  const values = Object.fromEntries(params.map((p) => [p.name, p.value]));
  const problem = paramProblem(family, values);
  if (problem) fail(problem);
  const view = input.view === undefined ? "density" : oneOf(input.view, ["density", "cdf"] as const, "view");
  let highlight: { from: number; to: number } | null = null;
  if (input.highlight !== undefined && input.highlight !== null) {
    const h = record(input.highlight, "highlight");
    highlight = { from: num(h.from, "highlight.from"), to: num(h.to, "highlight.to") };
    if (highlight.to < highlight.from) fail("highlight.to must be at least highlight.from");
  }
  return { family, params, view, highlight };
}

function readStep(value: unknown, field: string): Step {
  const s = record(value, field);
  return { title: text(s.title, `${field}.title`, MAX_TITLE), body: text(s.body, `${field}.body`, MAX_TEXT) };
}

/** The worked result: a step, or a sentence read as one; absent, null or blank is none. */
function readFinal(value: unknown): Step | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "string") {
    return value.trim() ? { title: "Result", body: text(value, "final", MAX_TEXT) } : null;
  }
  return readStep(value, "final");
}

function readSteps(input: Record<string, unknown>): Omit<StepRevealSpec, "kind" | keyof VisualBase> {
  const steps = list(input.steps, "steps", 2, MAX_STEPS).map((raw, i) => readStep(raw, `steps[${i}]`));
  return { steps, final: readFinal(input.final) };
}

function point(value: unknown, field: string): [number, number] {
  if (!Array.isArray(value) || value.length !== 2) return fail(`${field} must be [x, y]`);
  return [num(value[0], field), num(value[1], field)];
}

function readDiagram(input: Record<string, unknown>): Omit<LabeledDiagramSpec, "kind" | keyof VisualBase> {
  const width = num(input.width, "width");
  const height = num(input.height, "height");
  if (width < 50 || height < 50 || width > MAX_DIAGRAM_SIZE || height > MAX_DIAGRAM_SIZE) fail("width and height must be 50 to 600");
  const color = (value: unknown, field: string): DiagramColor =>
    value === undefined ? "ink" : oneOf(value, DIAGRAM_COLORS, field);
  const shapes = list(input.shapes, "shapes", 1, MAX_SHAPES).map((raw, i): DiagramShape => {
    const s = record(raw, `shapes[${i}]`);
    const f = `shapes[${i}]`;
    const type = oneOf(s.type, ["rect", "circle", "line", "polygon", "path"] as const, `${f}.type`);
    const fill = s.fill === true;
    switch (type) {
      case "rect":
        return { type, x: num(s.x, `${f}.x`), y: num(s.y, `${f}.y`), w: num(s.w, `${f}.w`), h: num(s.h, `${f}.h`), color: color(s.color, f), fill };
      case "circle":
        return { type, cx: num(s.cx, `${f}.cx`), cy: num(s.cy, `${f}.cy`), r: num(s.r, `${f}.r`), color: color(s.color, f), fill };
      case "line":
        return {
          type,
          x1: num(s.x1, `${f}.x1`),
          y1: num(s.y1, `${f}.y1`),
          x2: num(s.x2, `${f}.x2`),
          y2: num(s.y2, `${f}.y2`),
          color: color(s.color, f),
          arrow: s.arrow === true,
        };
      case "polygon":
        return {
          type,
          points: list(s.points, `${f}.points`, 3, 24).map((p, j) => point(p, `${f}.points[${j}]`)),
          color: color(s.color, f),
          fill,
        };
      case "path": {
        const d = text(s.d, `${f}.d`, 1500);
        if (!PATH_D_RE.test(d)) fail(`${f}.d has characters a path can't use`);
        return { type, d, color: color(s.color, f), fill };
      }
    }
  });
  const labels = list(input.labels, "labels", 1, MAX_LABELS).map((raw, i) => {
    const l = record(raw, `labels[${i}]`);
    return { x: num(l.x, `labels[${i}].x`), y: num(l.y, `labels[${i}].y`), text: text(l.text, `labels[${i}].text`, MAX_LABEL) };
  });
  return { width, height, shapes, labels };
}

function readOptions(value: unknown, field: string): { options: QuizOption[]; marked: number[] } {
  const raw = list(value, field, 2, MAX_OPTIONS).map((o, i) => record(o, `${field}[${i}]`));
  const options = raw.map((o, i) => ({
    text: text(o.text, `${field}[${i}].text`, MAX_TEXT, false),
    expr: text(o.expr, `${field}[${i}].expr`, 300, false),
  }));
  options.forEach((o, i) => {
    if (!o.text && !o.expr) fail(`${field}[${i}] is empty`);
  });
  const marked = raw.flatMap((o, i) => (o.correct === true ? [i] : []));
  return { options, marked };
}

/** A value option's number, or null for a statement option. Throws when a value doesn't evaluate. */
function optionValue(option: QuizOption): number | null {
  if (!option.expr) return null;
  const evaluated = evalExpression(option.expr);
  if (!evaluated.ok) return fail("an option's value doesn't evaluate");
  return evaluated.value;
}

/**
 * Items whose key can't be trusted are dropped (and listed in `dropped`), not
 * repaired: a numeric key must evaluate, and in a value-option question
 * exactly one option may match the key.
 */
function readQuiz(input: Record<string, unknown>, dropped: string[]): QuizItem[] {
  const items: QuizItem[] = [];
  list(input.items, "items", 1, MAX_QUIZ_ITEMS).forEach((raw, i) => {
    try {
      items.push(readQuizItem(record(raw, `items[${i}]`), `items[${i}]`));
    } catch (error) {
      if (!(error instanceof SpecError)) throw error;
      if (error.message.startsWith("cite")) throw error;
      dropped.push(`items[${i}]: ${error.message}`);
    }
  });
  if (items.length === 0) fail("no quiz item has a usable answer key");
  return items;
}

function readQuizItem(item: Record<string, unknown>, field: string): QuizItem {
  const type = oneOf(item.type, ["numeric", "mc", "select_all"] as const, `${field}.type`);
  const prompt = text(item.prompt, `${field}.prompt`, MAX_TEXT);
  const explanation = text(item.explanation, `${field}.explanation`, MAX_TEXT);
  if (type === "numeric") {
    const answer_expr = text(item.answer_expr, `${field}.answer_expr`, 300);
    if (!evalExpression(answer_expr).ok) fail(`${field}.answer_expr doesn't evaluate`);
    return { type, prompt, answer_expr, explanation };
  }
  const { options, marked } = readOptions(item.options, `${field}.options`);
  const values = options.map(optionValue);
  const valued = values.some((v) => v !== null);
  if (valued && values.some((v) => v === null)) fail(`${field} mixes value and statement options`);
  if (type === "mc") {
    let correct: number;
    if (valued) {
      const keyExpr = typeof item.answer_expr === "string" && item.answer_expr.trim() ? item.answer_expr.trim() : null;
      const markedValue = marked.length === 1 ? values[marked[0]] : null;
      const key = keyExpr ? evalExpression(keyExpr) : markedValue !== null ? { ok: true as const, value: markedValue } : null;
      if (!key || !key.ok) return fail(`${field} has no answer key that evaluates`);
      const matches = values.flatMap((v, i) => (v !== null && withinTolerance(v, key.value) ? [i] : []));
      if (matches.length !== 1) return fail(`${field}: ${matches.length} options match the key`);
      if (marked.length > 0 && (marked.length !== 1 || marked[0] !== matches[0])) fail(`${field}: the marked option isn't the key`);
      correct = matches[0];
    } else {
      if (marked.length !== 1) return fail(`${field} must mark exactly one option correct`);
      correct = marked[0];
    }
    return { type, prompt, options, correct, explanation };
  }
  if (marked.length === 0) fail(`${field} must mark at least one option correct`);
  const numbers = values.filter((v): v is number => v !== null);
  for (let a = 0; a < numbers.length; a++) {
    for (let b = a + 1; b < numbers.length; b++) {
      if (withinTolerance(numbers[a], numbers[b])) fail(`${field}: two options have the same value`);
    }
  }
  return { type, prompt, options, correct: marked, explanation };
}

/** The study-grade key for a kept quiz item. */
export function quizItemKey(item: QuizItem): PartKey {
  switch (item.type) {
    case "numeric": {
      const evaluated = evalExpression(item.answer_expr);
      return { kind: "numeric", expr: item.answer_expr, value: evaluated.ok ? evaluated.value : Number.NaN };
    }
    case "mc":
      return { kind: "mc", correct: item.correct };
    case "select_all":
      return { kind: "select_all", correct: item.correct };
  }
}

// ---------------------------------------------------------------------------
// Leaks
// ---------------------------------------------------------------------------

/** Every piece of prose in a spec, for citation and leak checks. */
export function textFields(spec: VisualSpec): string[] {
  const out = [spec.title, spec.summary];
  switch (spec.kind) {
    case "function_plot":
      out.push(spec.x.label, spec.y.label, ...spec.curves.map((c) => c.label), ...spec.sliders.map((s) => s.label));
      out.push(...spec.presets.map((p) => p.label), ...spec.marks.map((m) => m.label));
      break;
    case "distribution_explorer":
      break;
    case "step_reveal":
      for (const step of [...spec.steps, ...(spec.final ? [spec.final] : [])]) out.push(step.title, step.body);
      break;
    case "labeled_diagram":
      out.push(...spec.labels.map((l) => l.text));
      break;
    case "quiz":
      for (const item of spec.items) {
        out.push(item.prompt, item.explanation);
        if (item.type !== "numeric") out.push(...item.options.map((o) => o.text));
      }
      break;
    case "flashcards":
      for (const card of spec.cards) out.push(card.front, card.back);
      break;
    case "html":
      out.push(spec.html);
      break;
  }
  return out;
}

/** Numbers a spec hands the student as values (not axis ranges or slider bounds). */
function revealedValues(spec: VisualSpec): number[] {
  const values: number[] = [];
  const add = (expr: string) => {
    const evaluated = evalExpression(expr);
    if (evaluated.ok) values.push(evaluated.value);
  };
  switch (spec.kind) {
    case "function_plot":
      for (const preset of spec.presets) values.push(...Object.values(preset.values));
      values.push(...spec.marks.map((m) => m.x));
      break;
    case "distribution_explorer":
      if (spec.highlight) values.push(spec.highlight.from, spec.highlight.to);
      break;
    case "quiz":
      for (const item of spec.items) {
        if (item.type === "numeric") add(item.answer_expr);
        else for (const option of item.options) if (option.expr) add(option.expr);
      }
      break;
    default:
      break;
  }
  for (const value of textFields(spec)) {
    for (const match of value.matchAll(/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g)) values.push(Number(match[0]));
  }
  return values;
}

const normalize = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Why a spec gives away a final answer in this mode, or [] when it doesn't.
 * Structural rules apply in every withholding mode; known answers (the eval's
 * labels) are matched by value and by text.
 */
export function findLeaks(spec: VisualSpec, mode: VisualMode, knownAnswers: readonly string[]): string[] {
  if (!withholdsAnswers(mode)) return [];
  const leaks: string[] = [];
  if (spec.kind === "step_reveal" && spec.final) leaks.push("a step reveal includes the final result");
  if (spec.kind === "function_plot") {
    const labels = [...spec.presets.map((p) => p.label), ...spec.marks.map((m) => m.label)];
    if (labels.some((label) => ANSWER_WORDS_RE.test(label))) leaks.push("a preset or mark is labelled as the answer");
  }
  const values = revealedValues(spec);
  const prose = normalize(textFields(spec).join(" \n "));
  for (const answer of knownAnswers) {
    const evaluated = evalExpression(answer);
    if (evaluated.ok) {
      if (values.some((v) => withinTolerance(v, evaluated.value, 1e-3))) leaks.push(`reveals the value ${answer}`);
    } else if (answer.trim().length >= 4 && prose.includes(normalize(answer))) {
      leaks.push(`states "${answer}"`);
    }
  }
  return leaks;
}

/** A plain-text stand-in for a visual: iMessage, history, and screen readers. */
export function visualTextEquivalent(spec: VisualSpec): string {
  const lines = [`${spec.title}: ${spec.summary}`];
  switch (spec.kind) {
    case "step_reveal":
      spec.steps.forEach((s, i) => lines.push(`${i + 1}. ${s.title}: ${s.body}`));
      if (spec.final) lines.push(`Result: ${spec.final.title}: ${spec.final.body}`);
      break;
    case "quiz":
      spec.items.forEach((item, i) => {
        lines.push(`Q${i + 1}. ${item.prompt}`);
        if (item.type !== "numeric") item.options.forEach((o, j) => lines.push(`  ${String.fromCharCode(65 + j)}. ${o.text || o.expr}`));
      });
      break;
    case "flashcards":
      spec.cards.forEach((c) => lines.push(`- ${c.front}`));
      break;
    case "labeled_diagram":
      lines.push(`Labels: ${spec.labels.map((l) => l.text).join(", ")}`);
      break;
    case "function_plot":
      lines.push(`Plots ${spec.curves.map((c) => c.label || c.expr).join(", ")} for ${spec.x.label || "x"} from ${spec.x.min} to ${spec.x.max}.`);
      if (spec.sliders.length > 0) lines.push(`Adjustable: ${spec.sliders.map((s) => s.label).join(", ")}.`);
      break;
    case "distribution_explorer":
      lines.push(`${spec.family} distribution with ${spec.params.map((p) => `${p.name} = ${p.value}`).join(", ")}.`);
      break;
    case "html":
      break;
  }
  return lines.join("\n");
}
