// What the student sees in Messages: iMessage draws neither LaTeX nor Markdown, so a reply is
// rewritten in the characters a student would type. Posted as plain text, because Markdown
// rendering eats the stars in "2*x*y". Pure (test/phone-text.test.ts).

const SYMBOLS: Readonly<Record<string, string>> = {
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", zeta: "ζ", eta: "η",
  theta: "θ", vartheta: "θ", iota: "ι", kappa: "κ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π",
  rho: "ρ", sigma: "σ", tau: "τ", phi: "φ", varphi: "φ", chi: "χ", psi: "ψ", omega: "ω",
  Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π", Sigma: "Σ", Phi: "Φ", Psi: "Ψ", Omega: "Ω",
  cdot: "·", times: "×", div: "÷", pm: "±", mp: "∓", ast: "*", circ: "°", degree: "°", prime: "'",
  le: "≤", leq: "≤", ge: "≥", geq: "≥", ne: "≠", neq: "≠", approx: "≈", sim: "~", equiv: "≡", cong: "≅", propto: "∝",
  ll: "<<", gg: ">>", lt: "<", gt: ">", infty: "∞", partial: "∂", nabla: "∇", hbar: "ħ", ell: "l",
  to: "->", rightarrow: "->", longrightarrow: "->", Rightarrow: "=>", implies: "=>", leftarrow: "<-", mapsto: "->",
  leftrightarrow: "<->", rightleftharpoons: "<->", iff: "<=>", Leftrightarrow: "<=>",
  in: "∈", notin: "∉", subset: "⊂", subseteq: "⊆", cup: "∪", cap: "∩", emptyset: "∅", varnothing: "∅",
  forall: "∀", exists: "∃", neg: "¬", land: "∧", wedge: "∧", lor: "∨", vee: "∨", therefore: "∴", perp: "⊥", parallel: "∥", angle: "∠",
  mid: "|", vert: "|", lvert: "|", rvert: "|", Vert: "||", lVert: "||", rVert: "||",
  not: "not", oplus: "⊕", otimes: "⊗", setminus: "\\", nmid: "∤", lnot: "¬", supset: "⊃", supseteq: "⊇", uparrow: "↑", downarrow: "↓",
  longleftrightarrow: "<->", Longrightarrow: "=>", Longleftrightarrow: "<=>", gets: "<-", star: "*", bullet: "•", colon: ":", simeq: "≃", because: "∵",
  langle: "<", rangle: ">", lfloor: "⌊", rfloor: "⌋", lceil: "⌈", rceil: "⌉",
  ldots: "...", dots: "...", cdots: "...", vdots: "...", quad: " ", qquad: " ",
};
/** Written with a space on each side, however tight the LaTeX was. */
const SPACED = /^(?:[·×÷±≤≥≠≈~≡≅∝∈∉⊂⊆⊃⊇∪∩∧∨|∤⊥∥⊕⊗≃\\]|->|<-|=>|<->|<=>|<<|>>)$/;
const NAMES = new Set([
  "sin", "cos", "tan", "sec", "csc", "cot", "arcsin", "arccos", "arctan", "sinh", "cosh", "tanh",
  "ln", "log", "exp", "max", "min", "sup", "inf", "det", "dim", "ker", "gcd", "deg", "arg", "bmod",
]);
const OPERATORS: Readonly<Record<string, string>> = {
  sum: "sum", prod: "product", int: "integral", iint: "double integral", iiint: "triple integral", oint: "closed integral", lim: "limit",
};
const FRACTIONS = new Set(["frac", "dfrac", "tfrac", "cfrac"]);
const WRAPPERS = new Set([
  "text", "textbf", "textit", "textrm", "mathrm", "mathbf", "mathit", "mathbb", "mathcal", "mathsf", "boldsymbol", "bm",
  "operatorname", "boxed", "underline", "mathfrak", "textcolor", "mbox", "underbrace", "overbrace", "cancel",
]);
const TEXT = new Set(["text", "textbf", "textit", "textrm", "mbox"]);
/** The mark over a single letter, and the word for anything longer. */
const ACCENTS: Readonly<Record<string, readonly [mark: string, word: string]>> = {
  hat: ["\u0302", "hat"], widehat: ["\u0302", "hat"], bar: ["\u0304", "bar"], overline: ["\u0304", "bar"],
  tilde: ["\u0303", "tilde"], widetilde: ["\u0303", "tilde"], dot: ["\u0307", "dot"], ddot: ["\u0308", "double dot"],
};
const VECTORS = new Set(["vec", "overrightarrow"]);
const ARROWS: Readonly<Record<string, readonly [string, string]>> = { xrightarrow: ["-(", ")->"], xleftarrow: ["<-(", ")-"] };
/** Takes two arguments: what goes over or under, then what it's attached to. */
const STACKED = new Set(["overset", "underset", "stackrel"]);
const IGNORED = new Set([
  "left", "right", "big", "Big", "bigg", "Bigg", "bigl", "bigr", "Bigl", "Bigr", "displaystyle", "textstyle", "limits", "nolimits", "hline", "nonumber",
]);

function isKnown(name: string): boolean {
  return (
    Object.hasOwn(SYMBOLS, name) || NAMES.has(name) || Object.hasOwn(OPERATORS, name) || FRACTIONS.has(name) || WRAPPERS.has(name) || VECTORS.has(name) || STACKED.has(name) ||
    Object.hasOwn(ARROWS, name) ||
    Object.hasOwn(ACCENTS, name) || IGNORED.has(name) || ["sqrt", "binom", "ce", "pu", "pmod", "color", "begin", "end"].includes(name)
  );
}

/** The balanced `{...}` or `[...]` starting at `at`, or null when it never closes. */
function group(source: string, at: number): { body: string; end: number } | null {
  const open = source[at];
  const close = open === "[" ? "]" : "}";
  let depth = 0;
  for (let i = at; i < source.length; i += 1) {
    if (source[i] === "\\") i += 1;
    else if (source[i] === open) depth += 1;
    else if (source[i] === close && --depth === 0) return { body: source.slice(at + 1, i), end: i + 1 };
  }
  return null;
}

/** A command's next argument: a group, a command (with its own arguments), or one character. */
function argument(source: string, from: number): { body: string; end: number } {
  let at = from;
  while (source[at] === " ") at += 1;
  if (source[at] === "{") return group(source, at) ?? { body: source.slice(at + 1), end: source.length };
  const command = /^\\([a-zA-Z]+)/.exec(source.slice(at));
  if (!command) return { body: source[at] ?? "", end: at + 1 };
  let end = at + command[0].length;
  const count = FRACTIONS.has(command[1]!) || command[1] === "binom" ? 2 : command[1] === "sqrt" || WRAPPERS.has(command[1]!) || Object.hasOwn(ACCENTS, command[1]!) ? 1 : 0;
  for (let i = 0; i < count; i += 1) end = argument(source, end).end;
  return { body: source.slice(at, end), end };
}

/** Parentheses unless the part is one number, name or already-closed piece. */
function closed(value: string, simple: RegExp): string {
  if (simple.test(value)) return value;
  // "f(x)" is one piece under a fraction bar; "b(3)" may be a product, and never is in a power.
  const open = (simple === TOP || simple === BOTTOM ? /^(?:[fghA-Z]|sqrt)?\(/ : /^(?:sqrt)?\(/).exec(value)?.[0].length ?? 0;
  if (open > 0 && group(value.replace(/\(/g, "{").replace(/\)/g, "}"), open - 1)?.end === value.length) return value;
  return `(${value})`;
}
const TOP = /^-?(?:\d+(?:\.\d+)?|\d*[\p{L}∂]{1,3}(?:[_^]\w+)?)$/u;
const BOTTOM = /^(?:\d+(?:\.\d+)?|[\p{L}](?:[_^]\w+)?|[d∂]\p{L}(?:\^\d+)?)$/u;
const EXPONENT = /^(?:[+-]?(?:\d+(?:\.\d+)?|\p{L})|\d*[+-]|[°'*])$/u;
const SUBSCRIPT = /^(?:[+-]?(?:\d+(?:\.\d+)?|\p{L})|\p{L}+|\d*[+-]|[°'*])$/u;
const ONE = /^(?:\d+(?:\.\d+)?|\p{L}\p{M}*)$/u;
const WORD = /^(?:\d+(?:\.\d+)?|[\p{L}\p{M}]+)$/u;
const FUNCTION_BEFORE = new RegExp(`(?:^|[^\\p{L}])(?:${[...NAMES].join("|")})$`, "u");

/** The space before a word that would otherwise run into what's in front of it. */
function gap(before: string): string {
  return /[\p{L}\p{M}\d)\]]$/u.test(before) ? " " : "";
}

/** What a fraction followed by this would be read as part of: "1/2x", "a/b!", "1/2(a+b)". */
function continues(source: string, inMath: boolean): boolean {
  const next = inMath ? source.replace(/^(?:\s|~|\\[,;:! ])+/, "") : source;
  if (/^[\p{L}\d({^_!'[]/u.test(next)) return true;
  const command = /^\\([a-zA-Z]+)/.exec(next);
  const name = command?.[1];
  if (!command || !name) return false;
  if (TEXT.has(name)) return /^\{\S/.test(next.slice(command[0].length));
  if (name === "right" || name === "end" || name === "hline" || name === "nonumber") return false;
  const symbol = SYMBOLS[name];
  return symbol === undefined ? isKnown(name) : /^[\p{L}∂∇∞]$/u.test(symbol);
}

/** Splits on `separator` outside braces and nested environments. */
function split(body: string, separator: RegExp): string[] {
  const parts = [""];
  let depth = 0;
  for (let i = 0; i < body.length; ) {
    const rest = body.slice(i);
    const cut = depth === 0 ? separator.exec(rest) : null;
    if (cut) {
      parts.push("");
      i += cut[0].length;
      continue;
    }
    const token = /^(?:\\begin\b|\\end\b|\\[\s\S]|[\s\S])/.exec(rest)![0];
    if (token === "\\begin" || token === "{") depth += 1;
    else if (token === "\\end" || token === "}") depth -= 1;
    parts[parts.length - 1] += token;
    i += token.length;
  }
  return parts;
}

function chemistry(body: string): string {
  return body
    .replace(/(<=>|->|<-)\s*\[([^\]]*)\](?:\s*\[([^\]]*)\])?/g, (_, arrow: string, over: string, under?: string) => {
      const note = [over, under].filter(Boolean).join(", ");
      return arrow === "->" ? `-(${note})->` : `${arrow} (${note})`;
    })
    .replace(/\\([a-zA-Z]+) ?/g, (whole, name: string) => SYMBOLS[name] ?? whole)
    .replace(/<=>>?|<<=>|<-->/g, "<->")
    .replace(/ v(?=\s|$)/g, "↓")
    .replace(/ \^(?=\s|$)/g, "↑")
    .replace(/\{([^{}]*)\}/g, "$1")
    .replace(/\$/g, "")
    .trim();
}

function rows(body: string): string[] {
  return split(body.replace(/\\hline/g, ""), /^\\\\(?:\[[^\]]*\])?/).map((row) => row.trim()).filter(Boolean);
}

/** `before`: what's already written, so a determinant or an outer bracket isn't said twice. */
function environment(name: string, body: string, before: string): string {
  const cells = (from: string) => rows(from).map((row) => split(row, /^&/).map((cell) => mathLine(cell).replace(/,$/, "")).join(", ")).join("; ");
  if (/^[vV]matrix$/.test(name)) return `${/det\s*$/.test(before) ? "" : `${gap(before)}det `}[${cells(body)}]`;
  if (/matrix$/.test(name)) return `[${cells(body)}]`;
  if (name === "array") {
    const inside = cells(body.replace(/^\s*\{[^}]*\}/, ""));
    return /[[(]\s*$/.test(before) ? inside : `[${inside}]`;
  }
  if (name === "cases") return `{${cells(body)}}`;
  return rows(body).map((row) => mathLine(row)).join("\n");
}

/** The matching \\end for the \\begin whose body starts at `from`, or -1. */
function endOf(source: string, name: string, from: number): number {
  const marks = [`\\begin{${name}}`, `\\end{${name}}`] as const;
  let depth = 1;
  for (let at = from; ; ) {
    const [open, close] = marks.map((mark) => source.indexOf(mark, at)) as [number, number];
    if (close < 0) return -1;
    if (open >= 0 && open < close) {
      depth += 1;
      at = open + marks[0].length;
    } else if (--depth === 0) return close;
    else at = close + marks[1].length;
  }
}

/** `inMath`: loose braces, alignment marks and unknown commands are LaTeX too, not the student's text. */
function tex(source: string, inMath: boolean): string {
  let out = "";
  let i = 0;
  let script: { from: number; to: number } | null = null;
  // "x^{2}3" isn't x^23: once what follows a script is known, keep the two apart.
  const settle = () => {
    if (!script || out.length <= script.to) return;
    const { from, to } = script;
    script = null;
    const last = out[to - 1]!;
    const next = out[to]!;
    if (!/[\p{L}\d]/u.test(last) || !/[\p{L}\d]/u.test(next)) return;
    if (FUNCTION_BEFORE.test(out.slice(0, from - 1))) out = `${out.slice(0, to)} ${out.slice(to)}`;
    else if (/\d/.test(next) || /\p{L}/u.test(last)) out = `${out.slice(0, from)}(${out.slice(from, to)})${out.slice(to)}`;
  };
  /** A braced part as one thing when a power or index applies to all of it. */
  const whole = (value: string, simple = ONE) => (/^\s*[\^_]/.test(source.slice(i)) && value.trim() ? closed(value.trim(), simple) : value);
  while (i < source.length) {
    settle();
    const char = source[i]!;
    if (char === "\\") {
      const name = /^[a-zA-Z]+/.exec(source.slice(i + 1))?.[0];
      if (!name) {
        const next = source[i + 1] ?? "";
        if (!inMath) {
          out += /[%$#&_{}]/.test(next) ? next : char + next;
        } else if (next === "\\") out += "\n";
        else if (next === "|") out += "||";
        else out += /[,;:! ]/.test(next) ? (next === "!" ? "" : " ") : next;
        i += 2;
        continue;
      }
      if (!isKnown(name)) {
        i += name.length + 1;
        out += inMath ? `${gap(out)}${name}${/^[a-zA-Z\d\\]/.test(source.slice(i)) ? " " : ""}` : char + name;
        for (; inMath && source[i] === "{"; ) {
          const inside = argument(source, i);
          i = inside.end;
          out += `(${mathLine(inside.body)})`;
        }
        continue;
      }
      i += name.length + 1;
      if (FRACTIONS.has(name)) {
        const top = argument(source, i);
        const bottom = argument(source, top.end);
        i = bottom.end;
        const value = `${closed(tex(top.body, true).trim(), TOP)}/${closed(tex(bottom.body, true).trim(), BOTTOM)}`;
        const leads = /[\p{L}\p{M}\d)\]!/]$|÷ *$/u.test(out) || FUNCTION_BEFORE.test(out.trimEnd());
        out += leads || continues(source.slice(i), inMath) ? `(${value})` : value;
      } else if (name === "sqrt") {
        const root = source[i] === "[" ? group(source, i) : null;
        const inside = argument(source, root?.end ?? i);
        i = inside.end;
        const value = tex(inside.body, true).trim();
        const power = root ? `${closed(value, ONE)}^(1/${closed(tex(root.body, true).trim(), ONE)})` : "";
        if (!root) out += `${gap(out)}sqrt(${value})`;
        else out += gap(out) || /^\s*\^/.test(source.slice(i)) ? `(${power})` : power;
      } else if (name === "binom") {
        const top = argument(source, i);
        const bottom = argument(source, top.end);
        i = bottom.end;
        out += `(${tex(top.body, true).trim()} choose ${tex(bottom.body, true).trim()})`;
      } else if (name === "ce" || name === "pu") {
        const inside = argument(source, i);
        i = inside.end;
        out += name === "ce" ? chemistry(inside.body) : inside.body.replace(/\/\//g, "/").trim();
      } else if (Object.hasOwn(ARROWS, name)) {
        const under = source[i] === "[" ? group(source, i) : null;
        const over = argument(source, under?.end ?? i);
        i = over.end;
        const [start, end] = ARROWS[name]!;
        out += ` ${start}${[over.body, under?.body ?? ""].map(mathLine).filter(Boolean).join(", ")}${end} `;
      } else if (VECTORS.has(name)) {
        const inside = argument(source, i);
        i = inside.end;
        out += `${gap(out)}vector ${tex(inside.body, true).trim()}`;
      } else if (Object.hasOwn(ACCENTS, name)) {
        const inside = argument(source, i);
        i = inside.end;
        const value = mathLine(inside.body);
        const [mark, word] = ACCENTS[name]!;
        out += /^\p{L}$/u.test(value) ? `${value}${mark}`.normalize("NFC") : `${gap(out)}${word}(${value})`;
      } else if (STACKED.has(name)) {
        const note = argument(source, i);
        const base = argument(source, note.end);
        i = base.end;
        out += `${gap(out)}${mathLine(base.body)} (${mathLine(note.body)}) `;
      } else if (name === "color") {
        i = argument(source, i).end;
      } else if (name === "pmod") {
        const inside = argument(source, i);
        i = inside.end;
        out += `${gap(out)}(mod ${mathLine(inside.body)})`;
      } else if (WRAPPERS.has(name)) {
        if (name === "operatorname" && source[i] === "*") i += 1;
        const inside = argument(source, name === "textcolor" ? argument(source, i).end : i);
        i = inside.end;
        const value = tex(inside.body, true);
        out += (name === "operatorname" ? gap(out) : "") + whole(value, WORD);
        if (name === "operatorname" && /^\s*[a-zA-Z\d\\]/.test(source.slice(i))) out += " ";
      } else if (name === "begin") {
        const kind = argument(source, i);
        const endMark = `\\end{${kind.body}}`;
        const close = endOf(source, kind.body, kind.end);
        const stop = close < 0 ? source.length : close;
        out += environment(kind.body.replace(/\*$/, ""), source.slice(kind.end, stop), out);
        i = close < 0 ? stop : stop + endMark.length;
      } else if (name === "end") {
        i = argument(source, i).end;
      } else if (Object.hasOwn(OPERATORS, name)) {
        let low = "";
        let high = "";
        for (let mark = /^\s*(?:\\limits\s*)?([_^])/.exec(source.slice(i)); mark; mark = /^\s*([_^])/.exec(source.slice(i))) {
          const limit = argument(source, i + mark[0].length);
          i = limit.end;
          if (mark[1] === "_") low = tex(limit.body, true).trim();
          else high = tex(limit.body, true).trim();
        }
        const range = name === "lim" ? (low ? ` as ${low}` : "") : high ? ` from ${low} to ${high}` : low ? ` over ${low}` : "";
        while (source[i] === " ") i += 1;
        out += `${gap(out)}${OPERATORS[name]}${range} of `;
      } else if (IGNORED.has(name)) {
        if ((name === "left" || name === "right") && source[i] === ".") i += 1;
      } else {
        const equals = name === "not" ? /^\s*(?:=|\\in(?![a-zA-Z]))/.exec(source.slice(i)) : null;
        if (equals) {
          i += equals[0].length;
          out += equals[0].includes("=") ? " ≠ " : " ∉ ";
          continue;
        }
        const symbol = SYMBOLS[name];
        const inside = NAMES.has(name) && source[i] === "{" ? argument(source, i) : null;
        if (inside) {
          i = inside.end;
          const value = mathLine(inside.body);
          out += `${gap(out)}${name}${ONE.test(value) ? ` ${value}` : closed(value, ONE)}`;
        } else if (symbol === undefined) out += `${gap(out)}${name}${/^\\[a-zA-Z]/.test(source.slice(i)) ? " " : ""}`;
        else if (inMath && SPACED.test(symbol)) out += ` ${symbol} `;
        else out += symbol;
        // LaTeX needs the space in "\Delta G" to end the command; the student doesn't.
        if (inMath && /^[\p{L}∂¬]$/u.test(symbol ?? "")) while (/^ [a-zA-Z\\]/.test(source.slice(i))) i += 1;
      }
    } else if ((char === "^" || char === "_") && (source[i + 1] === "{" || (inMath && source[i + 1] === "\\"))) {
      const part = argument(source, i + 1);
      i = part.end;
      const value = tex(part.body, true).trim();
      if (value === "°" || value === "'") out += value;
      else {
        const mark = closed(value, char === "^" ? EXPONENT : SUBSCRIPT);
        out += char + mark;
        if (inMath) script = { from: out.length - mark.length, to: out.length };
      }
    } else if (inMath && char === "^" && /[a-zA-Z\d]/.test(source[i + 1] ?? "")) {
      const power = /^(?:\d+|[a-zA-Z])/.exec(source.slice(i + 1))![0];
      out += char + power;
      i += 1 + power.length;
      script = { from: out.length - power.length, to: out.length };
    } else if (inMath && char === "{") {
      const inside = argument(source, i);
      i = inside.end;
      out += whole(tex(inside.body, true));
    } else {
      if (!inMath || !/[{}&]/.test(char)) out += inMath && char === "~" ? " " : char;
      i += 1;
    }
  }
  settle();
  return out;
}

function mathLine(body: string): string {
  return tex(body, true)
    .replace(/[^\S\n]+/g, " ")
    .replace(/ *\n */g, "\n")
    .trim();
}

const MATH = /\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\]|(?<!\\)\$\$([\s\S]+?)\$\$|(?<!\\)\$(?=\S)((?:\\.|[^$\\\n])+)(?<=\S)\$(?!\d)/g;
/** `$...$` that is math, not two prices: it has math in it, or it's one unbroken piece that isn't an amount. */
function isInlineMath(body: string): boolean {
  return /[\\^_=]/.test(body) || (!/\s/.test(body) && !/^\d[\d,.]*[a-z]?$/i.test(body));
}
/** Kept exactly as written: code, links and Windows paths. */
const KEPT = /```[^\n]*\n([\s\S]*?)\n?```|`([^`\n]+)`|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|https?:\/\/[^\s]+|\b[A-Z]:\\[\w.\\-]+(?![\w.\\{^-])/g;

/** Pipes come off only in a real table, so "|x|" keeps its bars. */
function tables(text: string): string {
  const lines = text.split("\n");
  const isRule = (line: string | undefined) => line !== undefined && /^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*(?::?-{2,}:?)?\s*$/.test(line);
  const out: string[] = [];
  let inTable = false;
  lines.forEach((line, i) => {
    if (inTable && isRule(line)) return;
    inTable = line.includes("|") && (inTable || isRule(lines[i + 1]));
    out.push(inTable ? line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim()).join(" | ") : line);
  });
  return out.join("\n");
}

function prose(text: string): string {
  return tables(tex(text, false))
    .replace(/^\s*(?:-{3,}|\*{3,})\s*$/gm, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^(\s*)\*\s+/gm, "$1- ")
    .replace(/(?<![\w*)])\*\*(?=\S)([^\n]+?)(?<=\S)\*\*(?![\w*(])/g, "$1")
    .replace(/(?<![\w*)])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?![\w*(])/g, "$1");
}

/** Stand-ins for a line break and a space that a split must not fall on. */
const HELD_BREAK = "\uE002";
const HELD_SPACE = "\uE003";
const release = (text: string) => text.replaceAll(HELD_BREAK, "\n").replaceAll(HELD_SPACE, " ");

/** The reply as plain text, with the breaks inside formulas and code held. */
function render(reply: string): string {
  // Set aside first, so nothing below reads a formula's bars or a program's stars as Markdown.
  const pieces: string[] = [];
  const aside = (piece: string) => `\uE000${pieces.push(piece.replaceAll("\n", HELD_BREAK).replaceAll(" ", HELD_SPACE)) - 1}\uE001`;
  const text = reply
    .replace(/[\uE000-\uE003]/g, "")
    .replace(KEPT, (match, block?: string, code?: string, label?: string, url?: string) => (label ? `${label}: ${aside(url!)}` : aside(block ?? code ?? match)))
    .replace(MATH, (match, a?: string, b?: string, c?: string, d?: string) => (d !== undefined && !isInlineMath(d) ? match : aside(mathLine(a ?? b ?? c ?? d ?? ""))));
  let out = prose(text);
  // Code inside a formula was set aside before the formula was.
  while (/\uE000\d+\uE001/.test(out)) out = out.replace(/\uE000(\d+)\uE001/g, (_, at: string) => pieces[Number(at)] ?? "");
  return out.replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
}

/** A reply as plain text a phone can show, with nothing the student should read taken out. */
export function phoneText(reply: string): string {
  return release(render(reply)).trim();
}

/** About a phone screen of text. */
const BUBBLE_CHARS = 900;
/** More texts than this at once is a flood; past it each one gets longer instead. */
const MAX_BUBBLES = 4;
/** The space after a finished sentence: not after "e.g.", "3.", "n!" or an initial. */
const SENTENCE = /(?<=(?:\p{L}{2}|[\d)\]"”])[.?]|\p{L}{3}!)(?<!(?:^|\n)\s*\d+\.)(?<!\b(?:vs|Dr|Prof|Fig|Figs|Eq|Eqs|Ch|Sec|No|pp|approx|etc)\.) (?=["“(]?[\p{Lu}\uE000]|https?:)/u;

function pack(whole: string, limit: number, separators: readonly string[]): string[] {
  const [separator, ...finer] = separators;
  if (whole.length <= limit || separator === undefined) return [whole];
  const bubbles: string[] = [];
  let current = "";
  for (const piece of separator === " " ? whole.split(SENTENCE) : whole.split(separator)) {
    const joined = current ? `${current}${separator}${piece}` : piece;
    if (joined.length <= limit) {
      current = joined;
      continue;
    }
    if (current) bubbles.push(current);
    const parts = pack(piece, limit, finer);
    bubbles.push(...parts.slice(0, -1));
    current = parts.at(-1) ?? "";
  }
  if (current) bubbles.push(current);
  return bubbles;
}

/** A reply as a few texts in order, split between paragraphs, then lines, then sentences. */
export function textBubbles(reply: string): string[] {
  const text = render(reply);
  if (!text) return [];
  for (let limit = BUBBLE_CHARS; ; limit = Math.ceil(limit * 1.25)) {
    const bubbles = pack(text, limit, ["\n\n", "\n", " "]).map((bubble) => release(bubble).trim()).filter(Boolean);
    if (bubbles.length <= MAX_BUBBLES) return bubbles;
  }
}
