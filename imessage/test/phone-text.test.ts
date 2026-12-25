import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { phoneText, textBubbles } from "../agent/lib/phone-text.ts";

const reads = (input: string, expected: string) => assert.equal(phoneText(input), expected);

describe("math in a text", () => {
  it("writes fractions, roots and powers the way a student types them", () => {
    reads("\\( \\frac{1}{2} \\)", "1/2");
    reads("\\(\\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}\\)", "(-b ± sqrt(b^2 - 4ac))/(2a)");
    reads("\\[ x^{2} + y^{n+1} = e^{-\\lambda t} \\]", "x^2 + y^(n+1) = e^(-λt)");
    reads("$$v_{\\max} = \\sqrt[3]{8}$$", "v_max = 8^(1/3)");
    reads("$\\frac{dy}{dx} = 3x^2$", "dy/dx = 3x^2");
  });

  it("keeps the value the same when a fraction is raised or nested", () => {
    reads("\\(\\left(\\frac{5}{6}\\right)^{3}\\)", "(5/6)^3");
    reads("\\(\\frac{\\frac{1}{2}}{3}\\)", "(1/2)/3");
    reads("\\(\\frac{1}{2}x\\)", "(1/2)x");
    reads("\\(\\frac{1}{ab}\\)", "1/(ab)");
    reads("\\(x^{\\frac{1}{2}}\\)", "x^(1/2)");
    reads("\\(2\\frac{3}{4}\\)", "2(3/4)");
    reads("\\(x^\\frac12\\)", "x^(1/2)");
    reads("\\(\\frac{P(A \\cap B)}{P(B)}\\)", "P(A ∩ B)/P(B)");
    reads("\\(\\frac{(a)(b)}{c}\\)", "((a)(b))/c");
  });

  it("keeps names and symbols apart", () => {
    reads("\\(\\Delta G = \\Delta H - T\\Delta S\\)", "ΔG = ΔH - TΔS");
    reads("\\(T = 2\\pi\\sqrt{L/g}\\)", "T = 2π sqrt(L/g)");
    reads("\\(\\vec{F} = m\\vec{a}\\)", "vector F = m vector a");
    reads("\\(\\theta\\approx 0.5\\)", "θ ≈ 0.5");
    reads("\\(mg\\sin\\theta\\)", "mg sin θ");
  });

  it("puts sums, integrals and limits in words", () => {
    reads("\\(\\sum_{i=1}^{n} i\\)", "sum from i=1 to n of i");
    reads("\\(\\int_0^1 x^2\\,dx\\)", "integral from 0 to 1 of x^2 dx");
    reads("\\(\\lim_{x \\to 0} \\frac{\\sin x}{x}\\)", "limit as x -> 0 of (sin x)/x");
  });

  it("keeps chemistry readable", () => {
    reads("\\(\\ce{2H2 + O2 -> 2H2O}\\)", "2H2 + O2 -> 2H2O");
    reads("\\ce{SO4^{2-}}", "SO4^2-");
    reads("\\ce{N2 + 3H2 <=> 2NH3}", "N2 + 3H2 <-> 2NH3");
    reads("\\pu{9.8 m//s2}", "9.8 m/s2");
  });

  it("lays out matrices and lined-up steps", () => {
    reads("\\[\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}\\]", "[1, 2; 3, 4]");
    reads("\\[\\begin{aligned} x + 1 &= 3 \\\\ x &= 2 \\end{aligned}\\]", "x + 1 = 3\nx = 2");
  });

  it("reads math commands that lost their delimiters", () => {
    reads("So \\frac{1}{2} of \\theta is left.", "So 1/2 of θ is left.");
  });

  it("keeps what each power, root and minus sign applies to", () => {
    reads("\\(2\\sqrt[3]{5}\\)", "2(5^(1/3))");
    reads("\\(\\sqrt[3]{x}^2\\)", "(x^(1/3))^2");
    reads("\\(\\sqrt[3]{ab} + {ab}^2\\)", "(ab)^(1/3) + (ab)^2");
    reads("\\(x^{2}3\\)", "x^(2)3");
    reads("\\(x^{ab}c\\)", "x^(ab)c");
    reads("\\({x^2}^3\\)", "(x^2)^3");
    reads("\\({a+b}^2\\)", "(a+b)^2");
    reads("\\((-2)^{2} - 2^{-3}\\)", "(-2)^2 - 2^-3");
    reads("\\(2^{b(3)}\\)", "2^(b(3))");
    reads("\\(1/\\frac{2}{3}\\)", "1/(2/3)");
    reads("\\(\\frac{1}{2}\\left(a+b\\right)\\)", "(1/2)(a+b)");
    reads("\\(\\frac{a}{b}!\\)", "(a/b)!");
    reads("\\(-\\frac{a-b}{-c}\\)", "-(a-b)/(-c)");
    reads("\\(\\frac{\\frac{a}{b}}{\\frac{c}{d}}\\)", "(a/b)/(c/d)");
    reads("\\(\\sin^2\\theta + \\log_{2}8\\)", "sin^2 θ + log_2 8");
    reads("\\(\\ln{x+1}\\)", "ln(x+1)");
    reads("\\(\\int \\frac{1}{x}\\,dx\\)", "integral of (1/x) dx");
    reads("\\(|{-3}| + |x|\\)", "|-3| + |x|");
  });

  it("writes limits, vectors, isotopes and arrows", () => {
    reads("\\(\\lim_{x\\to 0^{-}} \\frac{1}{x} = -\\infty\\)", "limit as x -> 0^- of 1/x = -∞");
    reads("\\(\\vec{v}=(1,-2) \\cdot \\overrightarrow{AB}\\)", "vector v=(1,-2) · vector AB");
    reads("\\(\\bar{x}-\\mu\\)", "x̄-μ");
    reads("\\(\\overline{AB}\\)", "bar(AB)");
    reads("\\ce{^{238}_{92}U -> ^{234}_{90}Th + ^{4}_{2}He}", "^238_92U -> ^234_90Th + ^4_2He");
    reads("\\ce{A ->[H2SO4][\\Delta] B}", "A -(H2SO4, Δ)-> B");
    reads("\\(A \\xrightarrow[\\Delta]{\\text{HCl}} B\\)", "A -(HCl, Δ)-> B");
    reads("\\(a \\not= b,\\ a \\pmod{n}\\)", "a ≠ b, a (mod n)");
  });

  it("keeps matrices apart, inside other steps, and determinants named", () => {
    reads("\\[\\begin{bmatrix}1&-2\\\\3&4\\end{bmatrix}\\begin{bmatrix}5\\\\6\\end{bmatrix}\\]", "[1, -2; 3, 4][5; 6]");
    reads("\\[\\begin{aligned}a&=\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}\\\\b&=-1\\end{aligned}\\]", "a=[1, 2; 3, 4]\nb=-1");
    reads("\\(\\begin{vmatrix}a&b\\\\c&d\\end{vmatrix}\\)", "det [a, b; c, d]");
    reads("\\[\\left[\\begin{array}{cc|c}1&2&3\\\\4&5&6\\end{array}\\right]\\]", "[1, 2, 3; 4, 5, 6]");
    reads("\\(f(x)=\\begin{cases}x & x\\ge 0\\\\ -x & x<0\\end{cases}\\)", "f(x)={x, x ≥ 0; -x, x<0}");
  });

  it("tells dollars from math", () => {
    reads("$x$ costs \\$5, $n$ costs $10, or $20-$30.", "x costs $5, n costs $10, or $20-$30.");
    reads("I paid $20 for a_b and got $3 back", "I paid $20 for a_b and got $3 back");
  });

  it("leaves code, paths and bars that aren't a table alone, and survives broken input", () => {
    for (const text of ["|x| + |y|", "C:\\new\\text\\beta", "a < b > c", "\\", "x^", "5--3"]) reads(text, text);
    reads("`\\frac{1}{2}` and `a**b`", "\\frac{1}{2} and a**b");
    reads("```\nx = {1: '$a_b$'}\n```", "x = {1: '$a_b$'}");
    for (const text of ["\\(\\frac{1}{2\\)", "\\frac{", "\\begin{pmatrix}1&2", "\\(x^{2", "$$", "\\sqrt[", "\\begin{", "\\left"]) assert.equal(typeof phoneText(text), "string");
  });

  it("never drops a multiplication star", () => {
    for (const text of ["2*x*y = 12", "3 * 4 * 5", "x**2 + y**2", "2**3**2"]) reads(text, text);
  });

  it("leaves money, links, code and identifiers alone", () => {
    for (const text of [
      "It costs $5 now and $10 later.",
      "https://db.test/a_b_c?token=x*y*z&t=__1__#page=3",
      "Call __init__ in my_file_name.py",
      "print(\"a\\n\")",
      "The set {1, 2} and a[1]",
    ]) reads(text, text);
  });
});

describe("Markdown in a text", () => {
  it("drops the marks and keeps the words", () => {
    reads("## Step 1\n**Net force** is *zero*, so `a = 0`.", "Step 1\nNet force is zero, so a = 0.");
    reads("* one\n* two", "- one\n- two");
    reads("[Lecture 7](https://x.test/a_b)", "Lecture 7: https://x.test/a_b");
    reads("```python\n# add\nx = 2*y*z\n```", "# add\nx = 2*y*z");
    reads("| Mode | Help |\n|---|---|\n| Open | full |", "Mode | Help\nOpen | full");
  });

  it("changes nothing the second time", () => {
    const once = phoneText("**So** \\(\\frac{1}{2}x^{n+1}\\)\n\n- 2*x*y");
    assert.equal(phoneText(once), once);
  });
});

describe("textBubbles", () => {
  it("keeps a normal reply in one text", () => {
    assert.deepEqual(textBubbles("First idea.\n\nWhat does the slope tell you?"), ["First idea.\n\nWhat does the slope tell you?"]);
  });

  it("splits a long reply between paragraphs and loses nothing", () => {
    const paragraphs = Array.from({ length: 6 }, (_, i) => `${i + 1}. ${"word ".repeat(60).trim()}.`);
    const bubbles = textBubbles(paragraphs.join("\n\n"));
    assert.ok(bubbles.length > 1);
    assert.ok(bubbles.every((bubble) => bubble.length <= 900));
    assert.equal(bubbles.join("\n\n"), paragraphs.join("\n\n"));
  });

  it("breaks one huge paragraph after a sentence, never inside a link", () => {
    const link = `https://db.test/${"a".repeat(1200)}`;
    const text = `${"This is a sentence. ".repeat(60)}${link}`;
    const bubbles = textBubbles(text);
    assert.ok(bubbles.some((bubble) => bubble.includes(link)));
    assert.equal(bubbles.join(" "), text);
  });

  it("sends a few texts at most, in order, however long the reply is", () => {
    const text = Array.from({ length: 80 }, (_, i) => `Step ${i + 1}. ${"word ".repeat(20).trim()}.`).join("\n\n");
    const bubbles = textBubbles(text);
    assert.ok(bubbles.length > 1 && bubbles.length <= 4, String(bubbles.length));
    assert.equal(bubbles.join("\n\n"), text);
  });

  it("never splits a formula or stops at an abbreviation", () => {
    const steps = `\\[\\begin{aligned} ${Array.from({ length: 40 }, (_, i) => `x_{${i}} &= n! + ${i}.5`).join(" \\\\ ")} \\end{aligned}\\]`;
    const reply = `${"Read this first. ".repeat(45)}\n${steps}\n${"See e.g. Section 2, vs. Fig. 3 for n! Ways. ".repeat(20)}`;
    const bubbles = textBubbles(reply);
    assert.equal(bubbles.filter((bubble) => bubble.includes(phoneText(steps))).length, 1);
    for (const bubble of bubbles) assert.doesNotMatch(bubble, /(?:e\.g\.|vs\.|Fig\.|n!)$/);
    assert.equal(bubbles.join(" ").replace(/\s+/g, " "), phoneText(reply).replace(/\s+/g, " "));
  });

  it("has nothing to send for an empty reply", () => assert.deepEqual(textBubbles("  \n "), []));
});
