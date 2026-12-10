import { test } from "node:test";
import assert from "node:assert/strict";

import {
  quizItemKey,
  validateVisual,
  visualTextEquivalent,
  type QuizSpec,
  type ValidationContext,
  type ValidationResult,
} from "../supabase/functions/_shared/visuals.ts";
import { gradePart } from "../supabase/functions/_shared/study-grade.ts";
import { VisualStreamSplitter, type SplitEvent } from "../supabase/functions/_shared/visual-stream.ts";
import { assistantHistoryText, storedVisuals, VisualTurn, type VisualOut } from "../supabase/functions/_shared/visual-turn.ts";
import { cdf, density, paramProblem, rangeProbability } from "../supabase/functions/_shared/distributions.ts";
import { evaluateExpr, parseExpr } from "../supabase/functions/_shared/study-expr.ts";
import { visualsGuide } from "../supabase/functions/_shared/visual-prompt.ts";
import { compileCurve, niceTicks, sampleCurve, yRange } from "../src/lib/visual-plot.ts";
import { FRAME_CSP, htmlVisualDocument, parseFrameMessage } from "../src/lib/visual-frame.ts";

const OPEN: ValidationContext = { mode: "open", sourceCount: 3, allowHtml: false };
const GUIDED: ValidationContext = { mode: "guided", sourceCount: 3, allowHtml: false };

const base = { title: "Michaelis–Menten", summary: "How the rate changes with substrate.", cite: [1] };

const plot = {
  kind: "function_plot",
  ...base,
  x: { label: "[S] (mM)", min: 0, max: 20 },
  y: { label: "v", min: 0, max: null },
  curves: [{ expr: "Vmax*x/(Km+x)", label: "v" }],
  sliders: [
    { name: "Km", label: "Km", min: 0.5, max: 10, step: 0.5, value: 2 },
    { name: "Vmax", label: "Vmax", min: 1, max: 20, step: 1, value: 10 },
  ],
  presets: [{ label: "Low affinity", values: { Km: 8 } }],
  marks: [{ x: 2, label: "[S] = Km" }],
};

function ok(result: ValidationResult, why = "expected a valid spec") {
  if (!result.ok) assert.fail(`${why}: got ${result.code}: ${result.error}`);
  return result;
}

function failsWith(result: ValidationResult, code: string) {
  assert.equal(result.ok, false, "expected the spec to be rejected");
  if (!result.ok) assert.equal(result.code, code, result.error);
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

test("each kind validates from JSON text", () => {
  const specs = [
    plot,
    {
      kind: "distribution_explorer",
      ...base,
      family: "binomial",
      params: [
        { name: "n", min: 1, max: 30, step: 1, value: 10 },
        { name: "p", min: 0, max: 1, step: 0.05, value: 0.3 },
      ],
      view: "density",
      highlight: { from: 0, to: 2 },
    },
    { kind: "step_reveal", ...base, steps: [{ title: "Bind", body: "E + S" }, { title: "Turn over", body: "ES → E + P [2]" }], final: null },
    {
      kind: "labeled_diagram",
      ...base,
      width: 400,
      height: 200,
      shapes: [
        { type: "rect", x: 10, y: 10, w: 100, h: 60, color: "blue", fill: false },
        { type: "line", x1: 110, y1: 40, x2: 200, y2: 40, color: "ink", arrow: true },
        { type: "path", d: "M 10 10 L 50 50 Z", color: "accent", fill: true },
      ],
      labels: [{ x: 60, y: 90, text: "Matrix" }],
    },
    { kind: "quiz", ...base, items: [{ type: "numeric", prompt: "v at [S] = Km?", answer_expr: "10/2", explanation: "Half of Vmax." }] },
    { kind: "flashcards", ...base, cards: [{ front: "Km", back: "[S] at half Vmax" }, { front: "Vmax", back: "Top rate" }] },
  ];
  for (const spec of specs) ok(validateVisual(JSON.stringify(spec), OPEN));
});

test("bad specs are rejected with a reason, never thrown", () => {
  failsWith(validateVisual("{not json", OPEN), "invalid");
  failsWith(validateVisual(JSON.stringify({ ...plot, kind: "bar_chart" }), OPEN), "invalid");
  failsWith(validateVisual(JSON.stringify({ ...plot, curves: [{ expr: "alert(1)", label: "x" }] }), OPEN), "invalid");
  failsWith(validateVisual(JSON.stringify({ ...plot, curves: [{ expr: "sqrt(-1-x)", label: "x" }] }), OPEN), "invalid");
  failsWith(
    validateVisual(
      JSON.stringify({
        kind: "labeled_diagram",
        ...base,
        width: 400,
        height: 200,
        shapes: [{ type: "path", d: "M0 0 url(javascript:alert(1))", color: "ink", fill: false }],
        labels: [],
      }),
      OPEN,
    ),
    "invalid",
  );
});

test("citations must name real evidence", () => {
  failsWith(validateVisual(JSON.stringify({ ...plot, cite: [] }), OPEN), "uncited");
  failsWith(validateVisual(JSON.stringify({ ...plot, cite: [4] }), OPEN), "uncited");
  failsWith(
    validateVisual(JSON.stringify({ ...plot, summary: "From the handout [7]." }), OPEN),
    "uncited",
  );
});

test("html visuals only when the flag allows them", () => {
  const html = { kind: "html", ...base, height: 300, html: "<canvas id=c></canvas><script>1</script>" };
  failsWith(validateVisual(JSON.stringify(html), OPEN), "kind_off");
  ok(validateVisual(JSON.stringify(html), { ...OPEN, allowHtml: true }));
});

// ---------------------------------------------------------------------------
// Quiz keys
// ---------------------------------------------------------------------------

test("quiz items whose key doesn't check out are dropped and listed", () => {
  const quiz = {
    kind: "quiz",
    ...base,
    items: [
      { type: "numeric", prompt: "Good", answer_expr: "3*4", explanation: "Because." },
      { type: "numeric", prompt: "Key doesn't evaluate", answer_expr: "twelve", explanation: "Because." },
      {
        type: "mc",
        prompt: "Two options equal the key",
        options: [{ text: "", expr: "6" }, { text: "", expr: "12/2" }, { text: "", expr: "7" }],
        answer_expr: "6",
        explanation: "Because.",
      },
      {
        type: "mc",
        prompt: "Marked option isn't the key",
        options: [{ text: "", expr: "1", correct: true }, { text: "", expr: "2" }],
        answer_expr: "2",
        explanation: "Because.",
      },
      {
        type: "mc",
        prompt: "Exactly one matches",
        options: [{ text: "", expr: "0.5" }, { text: "", expr: "1/4" }, { text: "", expr: "1" }],
        answer_expr: "2/8",
        explanation: "Because.",
      },
    ],
  };
  const result = ok(validateVisual(JSON.stringify(quiz), OPEN));
  const spec = result.spec as QuizSpec;
  assert.deepEqual(spec.items.map((item) => item.prompt), ["Good", "Exactly one matches"]);
  assert.equal(result.dropped.length, 3);
  const mc = spec.items[1]!;
  assert.equal(mc.type === "mc" && mc.correct, 1);

  const unexplained = { kind: "quiz", ...base, items: [{ type: "numeric", prompt: "x", answer_expr: "2", explanation: "" }] };
  failsWith(validateVisual(JSON.stringify(unexplained), OPEN), "invalid");

  const none = { kind: "quiz", ...base, items: [{ type: "numeric", prompt: "x", answer_expr: "nope", explanation: "Because." }] };
  failsWith(validateVisual(JSON.stringify(none), OPEN), "invalid");
});

test("quizzes are graded by fixed rules, right and wrong", () => {
  const spec = ok(
    validateVisual(
      JSON.stringify({
        kind: "quiz",
        ...base,
        items: [
          { type: "numeric", prompt: "v at Km", answer_expr: "10/2", explanation: "Because." },
          {
            type: "select_all",
            prompt: "Which raise v?",
            options: [
              { text: "More substrate", expr: "", correct: true },
              { text: "More enzyme", expr: "", correct: true },
              { text: "Higher Km", expr: "" },
            ],
            explanation: "Because.",
          },
        ],
      }),
      OPEN,
    ),
  ).spec as QuizSpec;
  const [numeric, select] = spec.items;
  const right = gradePart(quizItemKey(numeric!), { kind: "numeric", answer: "5.0" });
  const wrong = gradePart(quizItemKey(numeric!), { kind: "numeric", answer: "10" });
  assert.ok(right.ok && right.correct);
  assert.ok(wrong.ok && !wrong.correct);
  const all = gradePart(quizItemKey(select!), { kind: "select_all", choices: [1, 0] });
  const some = gradePart(quizItemKey(select!), { kind: "select_all", choices: [0] });
  assert.ok(all.ok && all.correct);
  assert.ok(some.ok && !some.correct);
});

// ---------------------------------------------------------------------------
// Study mode: guided and practice never give the answer away
// ---------------------------------------------------------------------------

test("a turn that shows no visuals still keeps their blocks out of the text", () => {
  const turn = new VisualTurn(true, OPEN, false);
  const outs = turnAll(turn, [`Think it through [1].\n\`\`\`polya-visual\n${JSON.stringify(plot)}\n\`\`\`\nDone.`]);
  assert.ok(!outs.some((o) => o.type === "visual"));
  assert.deepEqual(turn.failures.map((f) => f.code), ["not_here"]);
  assert.equal(turn.text, "Think it through [1].\nDone.");
  assert.equal(turn.visuals.length, 0);
});

test("a step reveal's result may be written as a sentence", () => {
  const steps = { kind: "step_reveal", ...base, steps: [{ title: "a", body: "b" }, { title: "c", body: "d" }] };
  const sentence = ok(validateVisual(JSON.stringify({ ...steps, final: "So q = 0.4 [1]." }), OPEN)).spec;
  assert.deepEqual(sentence.kind === "step_reveal" && sentence.final, { title: "Result", body: "So q = 0.4 [1]." });
  const blank = ok(validateVisual(JSON.stringify({ ...steps, final: " " }), OPEN)).spec;
  assert.equal(blank.kind === "step_reveal" && blank.final, null);
  failsWith(validateVisual(JSON.stringify({ ...steps, final: "So q = 0.4." }), GUIDED), "leak");
});

test("guided: a step reveal with a final result is a leak", () => {
  const steps = { kind: "step_reveal", ...base, steps: [{ title: "a", body: "b" }, { title: "c", body: "d" }], final: { title: "Answer", body: "v = 5" } };
  ok(validateVisual(JSON.stringify(steps), OPEN));
  failsWith(validateVisual(JSON.stringify(steps), GUIDED), "leak");
  failsWith(validateVisual(JSON.stringify(steps), { ...GUIDED, mode: "practice" }), "leak");
});

test("guided: a preset or mark labelled as the answer is a leak", () => {
  const marked = { ...plot, marks: [{ x: 4, label: "Answer: [S] = 4" }] };
  ok(validateVisual(JSON.stringify(marked), OPEN));
  failsWith(validateVisual(JSON.stringify(marked), GUIDED), "leak");
  const preset = { ...plot, presets: [{ label: "The solution", values: { Km: 4 } }] };
  failsWith(validateVisual(JSON.stringify(preset), GUIDED), "leak");
});

test("guided: a known answer shown as a value or stated in text is a leak", () => {
  const known = { ...GUIDED, knownAnswers: ["6.25", "competitive inhibition"] };
  const markAt = { ...plot, marks: [{ x: 6.25, label: "here" }] };
  failsWith(validateVisual(JSON.stringify(markAt), known), "leak");
  const quizBack = { kind: "quiz", ...base, items: [{ type: "numeric", prompt: "What is v?", answer_expr: "25/4", explanation: "Because." }] };
  failsWith(validateVisual(JSON.stringify(quizBack), known), "leak");
  const said = { kind: "flashcards", ...base, cards: [{ front: "Type?", back: "Competitive  inhibition" }, { front: "a", back: "b" }] };
  failsWith(validateVisual(JSON.stringify(said), known), "leak");
  ok(validateVisual(JSON.stringify(plot), known), "a plot that doesn't reveal the answer is fine");
  ok(validateVisual(JSON.stringify(markAt), { ...OPEN, knownAnswers: known.knownAnswers }), "open mode may show it");
});

// ---------------------------------------------------------------------------
// Streaming: text flows, visuals split out
// ---------------------------------------------------------------------------

function splitAll(chunks: string[]): SplitEvent[] {
  const splitter = new VisualStreamSplitter();
  return [...chunks.flatMap((c) => splitter.push(c)), ...splitter.end()];
}

const textOf = (events: SplitEvent[]) => events.map((e) => (e.type === "text" ? e.text : "")).join("");

test("splitter: a fenced block split across any chunk boundaries comes out whole", () => {
  const spec = JSON.stringify(plot);
  const answer = `Here is the curve [1].\n\n\`\`\`polya-visual\n${spec}\n\`\`\`\n\nDrag Km to see it shift.`;
  for (let size = 1; size <= 9; size++) {
    const chunks: string[] = [];
    for (let i = 0; i < answer.length; i += size) chunks.push(answer.slice(i, i + size));
    const events = splitAll(chunks);
    const ends = events.filter((e) => e.type === "visual_end");
    assert.equal(ends.length, 1, `chunk size ${size}`);
    const end = ends[0];
    assert.ok(end?.type === "visual_end" && end.closed && end.raw === spec, `chunk size ${size}`);
    assert.equal(textOf(events), "Here is the curve [1].\n\n\nDrag Km to see it shift.", `chunk size ${size}`);
  }
});

test("splitter: ordinary code fences and inline mentions stay text", () => {
  const answer = "Use ```python\nprint(1)\n``` or say ```polya-visual inline.";
  const events = splitAll([answer]);
  assert.equal(events.filter((e) => e.type !== "text").length, 0);
  assert.equal(textOf(events), answer);
});

test("splitter: a block the reply never closes is reported unclosed", () => {
  const events = splitAll(["Text\n```polya-visual\n{\"kind\":"]);
  const end = events.find((e) => e.type === "visual_end");
  assert.ok(end?.type === "visual_end" && !end.closed);
});

function turnAll(turn: VisualTurn, chunks: string[]): VisualOut[] {
  return [...chunks.flatMap((c) => turn.push(c)), ...turn.end()];
}

test("visual turn: off passes text through byte for byte", () => {
  const answer = "a\n```polya-visual\n{}\n```\nb";
  const turn = new VisualTurn(false, OPEN);
  const outs = turnAll(turn, [answer.slice(0, 5), answer.slice(5)]);
  assert.equal(outs.map((o) => (o.type === "text" ? o.text : "")).join(""), answer);
  assert.equal(turn.text, answer);
  assert.equal(turn.visuals.length, 0);
});

test("visual turn: a good spec becomes a visual at its offset; a bad one leaves the text and is logged", () => {
  const good = `Intro [1].\n\`\`\`polya-visual\n${JSON.stringify(plot)}\n\`\`\`\nMiddle.\n`;
  const bad = "```polya-visual\n{\"kind\":\"quiz\"}\n```\nEnd.";
  const turn = new VisualTurn(true, OPEN);
  const outs = turnAll(turn, [good, bad]);
  assert.deepEqual(
    outs.map((o) => o.type),
    ["text", "visual_pending", "visual", "text", "visual_pending", "visual_error", "text"],
  );
  assert.equal(turn.text, "Intro [1].\nMiddle.\nEnd.");
  assert.equal(turn.visuals.length, 1);
  assert.equal(turn.visuals[0]?.offset, "Intro [1].\n".length);
  assert.equal(turn.failures.length, 1);
  assert.equal(turn.failures[0]?.code, "invalid");
  assert.equal(turn.failures[0]?.kind, "quiz");
});

test("visual turn: a guided leak is refused while the text still arrives", () => {
  const steps = { kind: "step_reveal", ...base, steps: [{ title: "a", body: "b" }, { title: "c", body: "d" }], final: { title: "x", body: "y" } };
  const turn = new VisualTurn(true, GUIDED);
  turnAll(turn, [`Think about binding first.\n\`\`\`polya-visual\n${JSON.stringify(steps)}\n\`\`\`\nWhat happens next?`]);
  assert.equal(turn.visuals.length, 0);
  assert.equal(turn.failures[0]?.code, "leak");
  assert.equal(turn.text, "Think about binding first.\nWhat happens next?");
});

test("visual turn: more than two visuals in one reply are dropped", () => {
  const block = `\`\`\`polya-visual\n${JSON.stringify(plot)}\n\`\`\`\n`;
  const turn = new VisualTurn(true, OPEN);
  turnAll(turn, [block, block, block]);
  assert.equal(turn.visuals.length, 2);
  assert.equal(turn.failures[0]?.code, "too_many");
});

test("stored visuals: history names each one; malformed meta is ignored", () => {
  const spec = ok(validateVisual(JSON.stringify(plot), OPEN)).spec;
  const meta = { visuals: [{ index: 0, offset: 4, spec }, { index: 1, offset: "x", spec }] };
  assert.equal(storedVisuals(meta).length, 1);
  assert.equal(storedVisuals(null).length, 0);
  assert.equal(
    assistantHistoryText("Text.", meta),
    'Text.\n\n(Shown with this reply: an interactive function plot, "Michaelis–Menten".)',
  );
  assert.equal(assistantHistoryText("Text.", null), "Text.");
  assert.match(visualTextEquivalent(spec), /^Michaelis–Menten: How the rate/);
});

test("the visuals guide lists html only when allowed", () => {
  assert.doesNotMatch(visualsGuide({ allowHtml: false }), /^html —/m);
  assert.match(visualsGuide({ allowHtml: true }), /^html —/m);
});

// ---------------------------------------------------------------------------
// Math behind the charts
// ---------------------------------------------------------------------------

test("expressions: trig and named variables, no free names", () => {
  const parsed = parseExpr("A*sin(k*x)", ["A", "k", "x"]);
  assert.ok(parsed.ok);
  const value = parsed.ok ? evaluateExpr(parsed.expr, { A: 2, k: 1, x: Math.PI / 2 }) : null;
  assert.ok(value?.ok && Math.abs(value.value - 2) < 1e-12);
  assert.equal(parseExpr("A*sin(k*x)").ok, false, "unknown names don't parse");
  assert.equal(parseExpr("constructor", ["x"]).ok, false);
});

test("distributions: densities sum or integrate to one, and ranges add up", () => {
  const binom = { n: 10, p: 0.3 };
  let total = 0;
  for (let k = 0; k <= 10; k++) total += density("binomial", binom, k);
  assert.ok(Math.abs(total - 1) < 1e-12);
  assert.ok(Math.abs(rangeProbability("binomial", binom, 0, 2) - cdf("binomial", binom, 2)) < 1e-12);
  assert.ok(Math.abs(cdf("normal", { mu: 0, sigma: 1 }, 1.96) - 0.975) < 1e-3);
  assert.ok(Math.abs(rangeProbability("exponential", { lambda: 2 }, 0, 1) - (1 - Math.exp(-2))) < 1e-9);
  assert.notEqual(paramProblem("uniform", { a: 2, b: 1 }), null);
  assert.equal(paramProblem("poisson", { lambda: 3 }), null);
});

test("plot geometry: ticks, samples with gaps, a y range that ignores one asymptote", () => {
  assert.deepEqual(niceTicks(0, 20, 5), [0, 5, 10, 15, 20]);
  const expr = compileCurve("1/(x-1)", []);
  assert.ok(expr);
  const points = sampleCurve(expr!, {}, 0, 2, 201);
  assert.ok(points.some((p) => !Number.isFinite(p.y)) || points.some((p) => Math.abs(p.y) > 50));
  const [lo, hi] = yRange([points], null, null);
  assert.ok(hi - lo < 300, "the asymptote doesn't flatten the curve");
  assert.equal(compileCurve("x +* 2", []), null);
});

// ---------------------------------------------------------------------------
// The sandboxed frame
// ---------------------------------------------------------------------------

test("html frame: the CSP comes before any model markup and blocks the network", () => {
  const doc = htmlVisualDocument("<script>fetch('https://evil.test')</script>");
  const csp = doc.indexOf("Content-Security-Policy");
  assert.ok(csp > 0 && csp < doc.indexOf("<script>"));
  assert.match(FRAME_CSP, /^default-src 'none';/);
  assert.doesNotMatch(FRAME_CSP, /connect-src|https?:/);
});

test("html frame: only the two typed messages are accepted, height clamped", () => {
  assert.deepEqual(parseFrameMessage({ polya: 1, type: "interacted" }), { type: "interacted" });
  assert.deepEqual(parseFrameMessage({ polya: 1, type: "height", height: 9999 }), { type: "height", height: 640 });
  assert.deepEqual(parseFrameMessage({ polya: 1, type: "height", height: 10 }), { type: "height", height: 160 });
  assert.equal(parseFrameMessage({ polya: 1, type: "navigate", url: "https://evil.test" }), null);
  assert.equal(parseFrameMessage({ type: "interacted" }), null);
  assert.equal(parseFrameMessage("interacted"), null);
  assert.equal(parseFrameMessage({ polya: 1, type: "height", height: Number.NaN }), null);
});
