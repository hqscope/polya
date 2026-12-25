import { test } from "node:test";
import assert from "node:assert/strict";

import { readAnswer, type Question } from "../supabase/functions/_shared/study-answer.ts";
import { gradeAttempt, gradePart, withinTolerance, type PartKey } from "../supabase/functions/_shared/study-grade.ts";
import { MAX_EXPR_CHARS, evalExpression } from "../supabase/functions/_shared/study-expr.ts";

type Outcome = "right" | "wrong" | "hint";

function outcome(typed: string, value: number, question: Partial<Question> = {}, expr = String(value)): Outcome {
  const key: PartKey = { kind: "numeric", expr, value };
  const result = gradePart(key, { kind: "numeric", answer: typed }, { question: { stem: "", prompt: "", ...question } });
  return result.ok ? (result.correct ? "right" : "wrong") : "hint";
}

function hint(typed: string, question: Partial<Question> = {}): string {
  const read = readAnswer(typed, { stem: "", prompt: "", ...question });
  if (read.ok) assert.fail(`expected ${JSON.stringify(typed)} to get a hint, got ${read.value}`);
  return read.message;
}

function table(name: string, rows: [typed: string, key: number, expected: Outcome, prompt?: string, stem?: string, expr?: string][]) {
  test(name, () => {
    const wrong = rows.flatMap(([typed, key, expected, prompt = "", stem = "", expr]) => {
      const got = outcome(typed, key, { prompt, stem }, expr);
      return got === expected ? [] : [`${JSON.stringify(typed)} for ${key} (${prompt || "no wording"}): ${got}, expected ${expected}`];
    });
    assert.equal(wrong.join("\n"), "");
  });
}

table("plain numbers, signs and spaces", [
  ["5", 5, "right"],
  ["  5  ", 5, "right"],
  ["+5", 5, "right"],
  ["5.0", 5, "right"],
  ["5.", 5, "right"],
  [".5", 0.5, "right"],
  ["-3/4", -0.75, "right"],
  ["−3/4", -0.75, "right"], // U+2212
  ["–3/4", -0.75, "right"], // en dash
  ["—3/4", -0.75, "right"], // em dash
  ["- 3 / 4", -0.75, "right"],
  ["3/4", -0.75, "wrong"],
  ["-3/4", 0.75, "wrong"],
  ["3⁄4", 0.75, "right"], // fraction slash
  ["3∕4", 0.75, "right"], // division slash
  ["\u00a05\u202f", 5, "right"],
  ["\u200b5\u2060", 5, "right"],
  ["５.２", 5.2, "right"], // full-width digits
  ["0.333...", 1 / 3, "right"],
  ["0.333…", 1 / 3, "right"],
  ["≈0.333", 1 / 3, "right"],
  ["~ 0.333", 1 / 3, "right"],
  ["= 5", 5, "right"],
  ["== 5", 5, "right"],
  ["1=2=3", 3, "hint"],
  ["1.5.2", 1.5, "hint"],
  ["0.(3)", 1 / 3, "hint"],
  ["0.(3)", 0, "hint"],
]);

table("thousands, decimal commas and lists", [
  ["1,000", 1000, "right"],
  ["-1,000", -1000, "right"],
  ["12,345.6", 12345.6, "right"],
  ["1,234,567", 1234567, "right"],
  ["1 000", 1000, "right"],
  ["1\u202f000", 1000, "right"],
  ["12 500.5", 12500.5, "right"],
  ["100 000/2", 100, "hint"],
  ["100 000/2", 50000, "hint"],
  ["1 500/600", 2.5, "hint"],
  ["1,000", 1, "hint"], // a decimal comma, not a miss
  ["1,250", 1.25, "hint"],
  ["1,250 m", 1.25, "hint", "How far does it go, in meters?"],
  ["x = 1,250", 1.25, "hint", "Solve for x."],
  ["1,000", 100, "wrong"],
  ["1,000 + 5", 1005, "right"],
  ["(1,000 + 500)/3", 500, "right"],
  ["2*1,000", 2000, "right"],
  ["0,75", 0.75, "hint"],
  ["0,750", 0.75, "hint"],
  ["3,5", 3.5, "hint"],
  ["1.000,50", 1000.5, "hint"],
  ["1,00", 1, "hint"],
  ["1,0000", 10000, "hint"],
  ["12,34,567", 1234567, "hint"],
  ["1, 000", 1000, "hint"],
  ["1,2", 12, "hint"],
  ["(1,2)", 1, "hint"],
  ["2, 3", 2, "hint"],
  ["1,000", 1000, "hint", "List the roots, separated by commas."],
  ["1 000", 1000, "hint", "Give the ordered pair."],
  ["1000", 1000, "right", "List the roots, separated by commas."],
  ["C(10,300)", 0, "right"],
  ["C(10,3)", 120, "right"],
  ["perm(200,100)/perm(200,100)", 1, "right"],
  ["C(5,2) + 1,000", 1010, "right"],
]);

const PERCENT = "What percent of the samples pass?";
const DECIMAL = "Write the probability as a decimal.";
table("percents follow the question", [
  ["75%", 0.75, "right"],
  ["75 %", 0.75, "right"],
  ["75 percent", 0.75, "right"],
  ["-25%", -0.25, "right"],
  ["0.75", 0.75, "right"],
  ["0.75%", 0.75, "wrong"],
  ["75", 0.75, "wrong"],
  ["75", 0.75, "wrong", DECIMAL],
  ["75%", 0.75, "right", DECIMAL],
  ["7.5%", 0.75, "wrong", DECIMAL],
  ["120%", 1.2, "right"],
  ["75%", 75, "hint", "What is the yield?"],
  ["75%", 75, "right", PERCENT],
  ["75", 75, "right", PERCENT],
  ["33 1/3%", 100 / 3, "right", PERCENT],
  ["½%", 0.5, "right", PERCENT, "", "1/200*100"],
  ["0.75", 75, "hint", PERCENT],
  ["0.75%", 75, "wrong", PERCENT],
  ["57%", 75, "wrong", PERCENT],
  // The key was written as a fraction though the question says percent.
  ["75%", 0.75, "hint", PERCENT],
  ["75", 0.75, "hint", PERCENT],
  ["0.75", 0.75, "right", PERCENT],
  ["120%", 1.2, "hint", "By what percent did it grow?"],
  ["60%", 0.75, "wrong", PERCENT],
  // The key says for itself that it's in percent.
  ["0.5%", 0.5, "right", PERCENT, "", "2/400*100"],
  ["50%", 0.5, "wrong", PERCENT, "", "2/400*100"],
  ["50", 0.5, "wrong", PERCENT, "", "2/400*100"],
  ["0%", 0, "right", PERCENT],
  // That 100 is how many there were, not a sign the key is in percent.
  ["25%", 0.25, "hint", "What percent of the 100 students passed?", "", "25/100"],
  ["0.25%", 0.25, "hint", "What percent of the 100 students passed?", "", "25/100"],
  ["39.4%", 1 - 0.995 ** 100, "hint", PERCENT, "", "1-0.995^100"],
  ["0.75%", 0.75, "right", PERCENT, "", "3*100/400"],
  ["2500%", 25, "wrong", PERCENT],
  ["2500", 25, "wrong", PERCENT],
  ["75%", 75, "right", "How many passed?", "Give every answer as a percentage."],
  ["75%", 0.75, "right", "What is 75% as a decimal?"],
  ["75", 0.75, "wrong", "Give a probability, not a percentage."],
  ["1.96", 1.96, "right", "Find z for a 95 percent confidence interval."],
  ["196%", 1.96, "right", "Find z for a 95 percent confidence interval."],
  ["1-25%", 0.75, "hint"],
  ["50%*20", 10, "hint"],
  ["3/4%", 0.75, "hint"],
  ["%", 0.75, "hint"],
  ["75%%", 0.75, "hint"],
]);

table("units, when the question asks for them", [
  ["0.75 m", 0.75, "right", "How far does it move, in meters?"],
  ["0.75m", 0.75, "right", "How far does it move (in m)?"],
  ["0.75 metres", 0.75, "right", "How far does it move (m)?"],
  ["75 cm", 0.75, "hint", "How far does it move, in meters?"],
  ["0.75 km", 0.75, "hint", "How far does it move, in meters?"],
  ["0.8 m", 0.75, "wrong", "How far does it move, in meters?"],
  ["0.75 m", 0.75, "hint", "How far does it move?"],
  ["3 km", 3, "hint", "How far is that?", "A car drives 3 km."],
  ["9.8 m/s^2", 9.8, "right", "Find the acceleration in \\(\\text{m/s}^2\\)."],
  ["9.8 m/s²", 9.8, "right", "Find the acceleration in m/s²."],
  ["9.8 m s^-2", 9.8, "right", "Find the acceleration in m/s^2."],
  ["9.8 meters per second squared", 9.8, "right", "Find the acceleration in m/s^2."],
  ["9.8 m/s", 9.8, "hint", "Find the acceleration in m/s^2."],
  ["4 m", 4, "hint", "What is the area in m^2?"],
  ["8.314 J/(mol K)", 8.314, "right", "Give R in \\(\\mathrm{J/(mol\\cdot K)}\\)."],
  ["30°", 30, "right", "Find the angle in degrees."],
  ["30 deg", 30, "right", "Find the angle in degrees."],
  ["30°", 30, "hint", "Find the angle in radians."],
  ["25 °C", 25, "right", "What is the temperature in °C?"],
  ["25 °F", 25, "hint", "What is the temperature in °C?"],
  ["$5", 5, "right", "What is the expected payout?", "A ticket costs $5."],
  ["-$5.50", -5.5, "right", "What is the expected payout in dollars?"],
  ["$1,000", 1000, "right", "How much is it worth, in dollars?"],
  ["5 dollars", 5, "right", "How many dollars is that?"],
  ["$5", 5, "hint", "What is the cost in cents?"],
  ["$5", 5, "hint", "How many heads do you expect?"],
  ["12 students", 12, "right", "How many students passed?"],
  ["12 student", 12, "right", "How many students passed?"],
  ["12 teachers", 12, "hint", "How many students passed?"],
  ["1.5 x 10^3 g", 1500, "right", "Find the mass in grams."],
  ["2*pi m", 2 * Math.PI, "right", "Find the length in m."],
  ["2π m", 2 * Math.PI, "right", "Find the length in m."],
  ["3 1/2 min", 3.5, "right", "How many minutes?"],
  ["sqrt(3) m", Math.sqrt(3), "right", "Find the length in m."],
  ["√3 m", Math.sqrt(3), "right", "Find the length in m."],
  ["5 M", 5, "hint", "Find the length in m."],
  ["5 mm", 5, "hint", "Find the length in m."],
  ["5 m", 5, "hint", "It covers a distance in m each second. Find the time in s."],
  ["5x", 5, "hint", "Find the slope."],
]);

table("fractions, mixed numbers and powers of ten", [
  ["½", 0.5, "right"],
  ["-½", -0.5, "right"],
  ["3½", 3.5, "right"],
  ["3 ½", 3.5, "right"],
  ["-3½", -3.5, "right"],
  ["¾", 0.75, "right"],
  ["⅓", 1 / 3, "right"],
  ["¹⁄₂", 0.5, "right"],
  ["2^½", Math.SQRT2, "right"],
  ["1.5½", 0.75, "hint"],
  ["3(1/2)", 1.5, "right"],
  ["3(1/2)", 3.5, "wrong"],
  ["3 (1/2)", 3.5, "hint"],
  ["3 (1/2)", 1.5, "hint"],
  ["√½", Math.SQRT1_2, "right"],
  ["3½ m", 3.5, "right", "How long is it, in meters?"],
  ["3 1/2", 3.5, "right"],
  ["-3 1/2", -3.5, "right"],
  ["3  1 / 2", 3.5, "right"],
  ["3 1/2", 1.5, "wrong"],
  ["31/2", 15.5, "right"],
  ["3 5/2", 17.5, "hint"],
  ["3 5/2", 5.5, "hint"],
  ["3 1/0", 3, "hint"],
  ["1/3 1/2", 2, "hint"],
  ["1/3½", 2 / 7, "hint"],
  ["1/(3 1/2)", 2 / 7, "right"],
  ["2*3 1/2", 7, "right"],
  ["2 3", 6, "hint"],
  ["1e−3", 0.001, "right"],
  ["1E-3", 0.001, "right"],
  ["1.5×10⁻³", 0.0015, "right"],
  ["1.5 x 10^-3", 0.0015, "right"],
  ["1.5 X 10^3", 1500, "right"],
  ["1.5·10^3", 1500, "right"],
  ["1.5∙10^3", 1500, "right"],
  ["10²", 100, "right"],
  ["10²", 102, "wrong"],
  ["1 e-3", 0.001, "hint"],
  ["1e -3", 0.001, "hint"],
  ["2 e - 3", 2 * Math.E - 3, "hint"],
  ["2*e - 3", 2 * Math.E - 3, "right"],
]);

table("roots and multiplication without a sign", [
  ["2√3", 2 * Math.sqrt(3), "right"],
  ["2 √ 3", 2 * Math.sqrt(3), "right"],
  ["√(3)/2", Math.sqrt(3) / 2, "right"],
  ["√3/2", Math.sqrt(3) / 2, "right"],
  ["√2√3", Math.sqrt(6), "right"],
  ["2√(3+1)", 4, "right"],
  ["2√3", 6, "wrong"],
  ["2sqrt3", 2 * Math.sqrt(3), "right"],
  ["2 sqrt(3)", 2 * Math.sqrt(3), "right"],
  ["Sqrt(3)", Math.sqrt(3), "right"],
  ["2Pi", 2 * Math.PI, "right"],
  ["2π", 2 * Math.PI, "right"],
  ["2π/3", (2 * Math.PI) / 3, "right"],
  ["(1/2)π", Math.PI / 2, "right"],
  ["½π", Math.PI / 2, "right"],
  ["3(4)", 12, "right"],
  ["(1+2)(3)", 9, "right"],
  // Two people would read these two ways.
  ["1/2π", Math.PI / 2, "hint"],
  ["1/2π", 1 / (2 * Math.PI), "hint"],
  ["1/2√3", 1 / (2 * Math.sqrt(3)), "hint"],
  ["√2π", Math.sqrt(2 * Math.PI), "hint"],
  ["√2(3)", Math.sqrt(6), "hint"],
  ["e^-2π", Math.exp(-2 * Math.PI), "hint"],
  ["³√8", 2, "hint"],
  ["2³√8", 4, "hint"],
  ["log(100)", 2, "hint"],
  ["log(100)", Math.log(100), "right"],
  ["log(100)", 5, "wrong"],
]);

table("labels and more than one answer", [
  ["x=5", 5, "right", "Solve for x."],
  ["x = 5", 5, "right", "Solve for \\(x\\)."],
  ["X = 5", 5, "hint", "Solve for \\(x\\)."],
  ["x ≈ 0.333", 1 / 3, "right", "Solve for x."],
  ["x=5", 6, "wrong", "Solve for x."],
  ["x=5", 5, "right", "Find the root.", "Let \\(2x = 10\\)."],
  ["y=5", 5, "hint", "Solve for x.", "Let y = 2x."],
  ["x=5", 5, "hint", "Find x and y."],
  ["x=5", 5, "hint", "Find the slope."],
  ["P(X=2)=0.25", 0.25, "right", "Find \\(P(X = 2)\\)."],
  ["P(X=3)=0.25", 0.25, "hint", "Find \\(P(X = 2)\\)."],
  ["v_0 = 3 m/s", 3, "right", "Find \\(v_0\\) in m/s."],
  ["1/2 = 0.5", 0.5, "right"],
  ["1/2 = 0.6", 0.5, "hint"],
  ["x = 1/2 = 0.5", 0.5, "right", "Solve for x."],
  ["x=5, y=3", 5, "hint", "Solve for x."],
  ["x=2 or x=3", 2, "hint", "Solve for x."],
  ["±2", 2, "hint"],
  ["2 or 3", 2, "hint"],
  ["x>5", 5, "hint", "Solve for x."],
  ["x=", 5, "hint", "Solve for x."],
  ["=", 5, "hint"],
]);

test("hints say what to type, in plain words", () => {
  assert.equal(hint("0,75"), "Type one number, with a point for decimals, like 2.5.");
  assert.equal(hint("1,000", { prompt: "List the roots." }), "If that's one number, type it without the comma or space, like 1500.");
  assert.equal(hint("75 cm", { prompt: "How long is it, in meters?" }), "This question asks for the answer in meters.");
  assert.equal(hint("0.75 m"), "Type just the number, without “m”.");
  assert.equal(hint("y=5", { prompt: "Solve for x." }), "Type just the number, without “y =”.");
  assert.equal(hint("1/2π"), "Add parentheses to show what goes together, like 1/(2*pi).");
  assert.equal(hint("2 3"), "That reads as two numbers. Type one number or expression.");
  assert.equal(hint("1 e-3"), "Write powers of ten like 2*10^-3.");
  assert.equal(hint(""), "Enter a number or an expression.");
  assert.equal(hint("foo"), "Unknown name “foo”.");
});

test("a hint before checking never depends on the answer", () => {
  assert.equal(readAnswer.length, 2);
});

test("a timed mock can't ask again: a percent in the wrong form counts, a typo doesn't", () => {
  const grade = (typed: string, value: number, prompt: string) => {
    const result = gradeAttempt([{ kind: "numeric", expr: String(value), value }], [{ kind: "numeric", answer: typed }], {
      blankIsWrong: true,
      questions: [{ stem: "", prompt }],
    });
    return result.ok && result.grade.allCorrect;
  };
  assert.equal(grade("75%", 0.75, PERCENT), true);
  assert.equal(grade("75", 0.75, PERCENT), true);
  assert.equal(grade("0.75", 75, PERCENT), false);
  assert.equal(grade("60%", 0.75, PERCENT), false);
  assert.equal(grade("0,75", 0.75, PERCENT), false);
  assert.equal(grade("1,000", 1000, "How many?"), true);
});

test("very small keys are held to the same one percent", () => {
  assert.equal(withinTolerance(2e-9, 1e-9), false);
  assert.equal(withinTolerance(1.005e-9, 1e-9), true);
  assert.equal(outcome("0", 1.2e-16, {}, "sin(pi)"), "right"); // saved with rounding
  assert.equal(outcome("0", 5.6e-17, {}, "0.1+0.2-0.3"), "right");
  assert.equal(outcome("0", 1e-16, {}, "sum(k, 1, 4, sin(k*pi))"), "right");
  for (const typed of ["0", "1.6e-18", "9.1e-31", "-1.6e-19", "1e-7"]) assert.equal(outcome(typed, 1.6e-19, {}, "1.6*10^-19"), "wrong", typed);
  assert.equal(outcome("1.6×10⁻¹⁹", 1.6e-19), "right");
  assert.equal(outcome("0", 2.18e-18 * (1 / 4 - 1 / 9), {}, "2.18*10^-18*(1/4-1/9)"), "wrong");
  assert.equal(outcome("2*10^-9", 1e-9), "wrong");
  assert.equal(outcome("1×10⁻⁹", 1e-9), "right");
});

test("answer keys keep the strict grammar", () => {
  for (const typed of ["1,000", "75%", "½", "2√3", "2pi", "x=5", "3 1/2", "0.75 m"]) {
    assert.equal(evalExpression(typed).ok, false, typed);
  }
});

test("hostile and very long answers are refused quickly", () => {
  const long = [
    "1".repeat(MAX_EXPR_CHARS + 1),
    "½".repeat(MAX_EXPR_CHARS),
    "√".repeat(MAX_EXPR_CHARS),
    "=".repeat(MAX_EXPR_CHARS),
    "x=".repeat(MAX_EXPR_CHARS / 2),
    "1,".repeat(MAX_EXPR_CHARS / 2),
    "1 ".repeat(MAX_EXPR_CHARS / 2),
    " ".repeat(MAX_EXPR_CHARS),
    "(".repeat(MAX_EXPR_CHARS),
    "%".repeat(MAX_EXPR_CHARS),
    "²".repeat(MAX_EXPR_CHARS),
    "1 m".repeat(MAX_EXPR_CHARS / 3),
    "1/".repeat(MAX_EXPR_CHARS / 2),
    "9".repeat(298) + "mq",
    "m".repeat(MAX_EXPR_CHARS),
    "1" + "m/".repeat(149),
    "5".repeat(1_000_000),
    "constructor=5",
    "__proto__",
    "5 constructor",
    "5 toString",
    "alert(1)",
    "<img src=x onerror=alert(1)>",
    "sum(k,1,1000,sum(j,1,1000,1))",
    "1\u0000",
    "\u202e5",
    "NaN",
    "Infinity",
    "∞",
    "🙂",
    "５％５",
  ];
  const question = { stem: "in m ".repeat(800), prompt: "(m) how many ".repeat(90) };
  for (const typed of long) {
    const started = performance.now();
    const read = readAnswer(typed, question);
    assert.ok(performance.now() - started < 250, `slow: ${typed.slice(0, 20)}`);
    assert.equal(read.ok, false, typed.slice(0, 20));
    assert.ok(!read.ok && read.message.length < 160, typed.slice(0, 20));
  }
});
