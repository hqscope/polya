// Reads a number the way a student types it: thousands commas, percents,
// units, fractions, roots, "x = 5". Answer keys don't come through here; they
// keep the strict grammar in study-expr.ts. Anything that could be read two
// ways gets a short hint instead of a guess. What the question says decides
// percents, units and labels, never the key, so a hint gives nothing away.
// Pure module: no runtime globals.
import { evaluateExpr, evalExpression, parseExpr, MAX_EXPR_CHARS } from "./study-expr.ts";

export interface Question {
  stem: string;
  prompt: string;
}

export type AnswerRead =
  | {
    ok: true;
    /** The number typed; for "75%" this is 75. */
    value: number;
    /** A percent sign was typed. */
    sign: boolean;
    asksPercent: boolean;
    /** Values the same digits could also mean, with the hint that settles it. */
    others: { value: number; hint: string }[];
  }
  | { ok: false; message: string };

export const HINT = {
  oneNumber: "Type one number, with a point for decimals, like 2.5.",
  thousands: "If that's one number, type it without the comma or space, like 1500.",
  grouping: "Add parentheses to show what goes together, like 1/(2*pi).",
  power: "Write powers of ten like 2*10^-3.",
  badNumber: "One of the numbers doesn't look right.",
  percentPlace: "Put the % sign right after one number, like 25%.",
  dropPercent: "Type just the number, without the % sign.",
  asDecimal: "Type it as a decimal, like 0.25 instead of 25%.",
  asPercent: "This question asks for a percent, like 25%.",
  naturalLog: "Here log means ln. For base 10, type log(x)/log(10).",
};

const dropHint = (text: string) => `Type just the number, without “${text.length > 24 ? `${text.slice(0, 24)}…` : text}”.`;

type Read = { ok: true; value: number } | { ok: false; message: string };
const no = (message: string): { ok: false; message: string } => ({ ok: false, message });

// ---------------------------------------------------------------------------
// Characters

const FRACTIONS: Record<string, string> = {
  "½": "1/2", "⅓": "1/3", "⅔": "2/3", "¼": "1/4", "¾": "3/4", "⅕": "1/5", "⅖": "2/5", "⅗": "3/5", "⅘": "4/5",
  "⅙": "1/6", "⅚": "5/6", "⅐": "1/7", "⅛": "1/8", "⅜": "3/8", "⅝": "5/8", "⅞": "7/8", "⅑": "1/9", "⅒": "1/10",
};
const SUPERSCRIPTS = "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻";
const SUBSCRIPTS = "₀₁₂₃₄₅₆₇₈₉";
const plain = (text: string, from: string) => Array.from(text, (ch) => "0123456789+-"[from.indexOf(ch)]).join("");

/** Fraction characters come out in square brackets, so 3½ (a mixed number) stays apart from 3(1/2) (a product). */
function plainCharacters(text: string): string {
  return text
    .replace(/[\u200b-\u200d\u2060\ufeff]/g, "")
    .replace(/[\uff01-\uff5e]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[−‐‑‒–—﹣]/g, "-")
    .replace(/[∙•✕✖]/g, "*")
    .replace(/\s+/g, " ")
    .replace(/([⁰¹²³⁴-⁹]+)[⁄/]([₀-₉]+)/g, (_, top: string, bottom: string) => `[${plain(top, SUPERSCRIPTS)}/${plain(bottom, SUBSCRIPTS)}]`)
    .replace(/[⁄∕]/g, "/")
    .replace(/[⁰¹²³⁴-⁹⁺⁻]+/g, (run) => `^(${plain(run, SUPERSCRIPTS)})`)
    .replace(/[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅐⅛⅜⅝⅞⅑⅒]/g, (ch) => `[${FRACTIONS[ch]}]`)
    .replace(/μ/g, "µ")
    .trim();
}

// ---------------------------------------------------------------------------
// The number itself

// Phones capitalize the first letter.
const NAMES = new Set(["sqrt", "ln", "log", "exp", "sin", "cos", "tan", "abs", "choose", "binom", "perm", "fact", "sum", "pi"]);

/** Takes thousands commas out, leaving the commas inside C(10, 300) alone. */
function withoutThousands(text: string): string | null {
  const calls: boolean[] = [];
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === "(" || ch === "[") calls.push(/[A-Za-z]\s?$/.test(text.slice(0, i)));
    if (ch === ")" || ch === "]") calls.pop();
    if (ch !== "," || calls.includes(true)) {
      out += ch;
      continue;
    }
    const before = /(?<![\d.,])[1-9]\d{0,2}(?:,\d{3})*$/.test(text.slice(0, i));
    if (!before || !/^,\d{3}(?!\d)/.test(text.slice(i))) return null;
  }
  return out;
}

function readNumber(text: string, list: boolean): Read {
  const spaced = /^[-+]? ?[1-9]\d{0,2}(?: \d{3})+(?:\.\d+)?$/.test(text);
  if (list && (spaced || /\d,\d{3}(?!\d)/.test(text)) && !/[A-Za-z]/.test(text)) return no(HINT.thousands);
  const joined = withoutThousands(spaced ? text.replace(/(\d) (?=\d)/g, "$1") : text);
  if (joined === null) return no(HINT.oneNumber);
  if (/\d ?[eE] [-+]? ?\d|\d [eE] ?[-+]? ?\d|\d[eE][-+] \d/.test(joined)) return no(HINT.power);

  let expr = joined
    .replace(/[A-Za-z]+/g, (name) => (NAMES.has(name.toLowerCase()) ? name.toLowerCase() : name))
    .replace(/sqrt ?(?=[\d.])/g, "√")
    .replace(/([\d)\]!]) ?[xX] ?(?=[\d([.])/g, "$1*");
  if (/\d\. ?[([]/.test(expr)) return no(HINT.badNumber);

  // Mixed numbers: 3 1/2 and 3½. A top-heavy fraction there is a slip, not a number.
  expr = expr.replace(/(?<![\d.])(\d+) ([1-9]\d?) ?\/ ?(\d+)(?![\d.])/g, (whole, n: string, top: string, bottom: string) =>
    Number(top) < Number(bottom) ? `(${n}+${top}/${bottom})` : whole);
  if (/\.\d+ ?\[\d+\/\d+\]/.test(expr)) return no(HINT.badNumber);
  if (/(?<![\d.])\d+ \(\d+\/\d+\)/.test(expr)) return no(HINT.grouping);
  expr = expr.replace(/(?<![\d.])(\d+) ?(\[\d+\/\d+\])/g, "($1+$2)");
  if (/[/^] ?\(\d+\+\[?\d+\/\d+[)\]]/.test(expr)) return no(HINT.grouping);

  if (/\^\(\d+\) ?√/.test(expr)) return no(HINT.grouping);
  if (/√ ?(?:\d+\.?\d*|\.\d+|π|pi) ?[A-Za-zπ([]/.test(expr)) return no(HINT.grouping);
  expr = expr.replace(/√ ?(\d+\.?\d*|\.\d+|π|pi)/g, "sqrt($1)").replace(/√ ?(?=[([])/g, "sqrt");

  const parsed = parseExpr(expr, [], true);
  if (!parsed.ok) return no(parsed.error);
  const result = evaluateExpr(parsed.expr);
  return result.ok ? result : no(result.error);
}

// ---------------------------------------------------------------------------
// Units

const UNITS = new Map<string, string>();
for (const names of [
  "m meter metre", "km kilometer kilometre", "cm centimeter centimetre", "mm millimeter millimetre", "µm um micrometer micron",
  "nm nanometer", "ft foot feet", "in inch inches", "mi mile", "yd yard", "s sec second", "ms millisecond", "min minute", "h hr hour",
  "day", "week", "month", "yr year", "g gram", "kg kilogram", "mg milligram", "µg ug microgram", "lb lbs pound", "oz ounce",
  "L l liter litre", "mL ml milliliter millilitre", "mol mole", "mmol millimole", "M molar", "mM millimolar", "K kelvin", "°C", "°F",
  "° deg degree", "rad radian", "J joule", "kJ kilojoule", "eV", "cal calorie", "kcal", "N newton", "kN", "W watt", "kW kilowatt",
  "Pa pascal", "kPa kilopascal", "atm atmosphere", "bar", "mmHg", "torr", "V volt", "mV millivolt", "A amp ampere", "mA milliamp",
  "Ω ohm", "kΩ", "Hz hertz", "kHz kilohertz", "MHz megahertz", "GHz gigahertz", "T tesla", "C coulomb", "µC", "F farad", "µF",
  "Wb weber", "bit", "B byte", "kB KB kilobyte", "MB megabyte", "GB gigabyte", "$ dollar USD", "¢ cent",
]) {
  const [unit, ...aliases] = names.split(" ");
  for (const name of [unit!, ...aliases]) {
    UNITS.set(name, unit!);
    if (name.length > 2 && /^[a-z]+$/.test(name)) UNITS.set(`${name}s`, unit!);
  }
}

const unitWords = (text: string) =>
  text
    .replace(/(?:degrees?|°) ?(?:celsius|c)\b/gi, "°C")
    .replace(/(?:degrees?|°) ?(?:fahrenheit|f)\b/gi, "°F")
    .replace(/\bsquared? ([a-z]+)/gi, "$1^2")
    .replace(/\bcubic ([a-z]+)/gi, "$1^3")
    .replace(/ squared\b/gi, "^2")
    .replace(/ cubed\b/gi, "^3")
    .replace(/ per /gi, "/");

const standard = (powers: Map<string, number>) => [...powers].map(([unit, power]) => `${unit}^${power}`).sort().join(" ");

/** The unit at the start of `text` in one standard form, and how much of the text it used. */
function unitPrefix(text: string): { unit: string; length: number } | null {
  const token = /( ?[/*·⋅] ?| )?(\()?([A-Za-zµ]+|°[CF]?|Ω|\$|¢)(?:\^\(?([-+]?\d+)\)?)?(\))?/y;
  const powers = new Map<string, number>();
  let length = 0;
  let below = false;
  for (;;) {
    token.lastIndex = length;
    const match = token.exec(text);
    if (!match) break;
    const [whole, joiner = "", open, name = "", power = "1", close = ""] = match;
    const unit = UNITS.get(name) ?? (name.length > 3 ? UNITS.get(name.toLowerCase()) : undefined);
    if (!unit || (length > 0 && (!joiner || name === "in"))) break;
    const divides = joiner.includes("/");
    const sign = divides || below ? -1 : 1;
    if (open) below = divides;
    powers.set(unit, (powers.get(unit) ?? 0) + sign * Number(power));
    length += whole.length;
    if (!close) continue;
    if (!below) return { unit: standard(powers), length: length - 1 };
    below = false;
  }
  if (length === 0) return null;
  return { unit: standard(powers), length };
}

function plainQuestion(text: string): string {
  return unitWords(
    plainCharacters(
      text
        .replace(/\\(?:text|mathrm|operatorname|mathit)\s*\{([^{}]*)\}/g, "$1")
        .replace(/\^\s*\{?\s*\\circ\s*\}?|\\degree\b/g, "°")
        .replace(/\\(?:cdot|times)\b/g, "*")
        .replace(/\\Omega\b/g, "Ω")
        .replace(/\\mu\b\s*/g, "µ")
        .replace(/\\%/g, "%")
        .replace(/\\\$/g, "$")
        .replace(/\\[()[\],;! ]/g, " ")
        .replace(/[{}]/g, "")
        .replace(/~/g, " "),
    ),
  );
}

/** Every unit the text asks for: "in m/s", "(kg)", "how many grams". */
function askedUnits(text: string): Map<string, string> {
  const asked = new Map<string, string>();
  for (const cue of text.matchAll(/(?<=^| )(?:in(?: units of)? |how many |number of |\((?:in )?)/gi)) {
    const rest = text.slice(cue.index + cue[0].length, cue.index + cue[0].length + 80);
    const found = unitPrefix(rest);
    if (!found || /^[A-Za-z]/.test(rest.slice(found.length))) continue;
    if (cue[0].startsWith("(") && !/^ ?\)/.test(rest.slice(found.length))) continue;
    asked.set(found.unit, rest.slice(0, found.length).trim());
  }
  return asked;
}

const singular = (word: string) => word.toLowerCase().replace(/s$/, "");

/** Null when the typed unit is the one asked for; otherwise what to say. */
function unitProblem(typed: string, question: Question): string | null {
  const read = unitPrefix(unitWords(typed));
  const unit = read && read.length === unitWords(typed).length ? read.unit : null;
  const prompt = plainQuestion(question.prompt);
  const stem = plainQuestion(question.stem);
  const inPrompt = askedUnits(prompt);
  const asked = inPrompt.size > 0 ? inPrompt : askedUnits(stem);
  if (asked.size === 1) {
    const [[wanted, words]] = [...asked] as [[string, string]];
    return unit === wanted ? null : `This question asks for the answer in ${words}.`;
  }
  if (asked.size === 0) {
    const money = `${stem} ${prompt}`;
    if (unit === "$^1" && /\$|\bdollars?\b/i.test(money) && !/\b(?:cents?|thousands?|millions?|billions?)\b|¢/i.test(money)) return null;
    const counted = [...prompt.matchAll(/\b(?:how many|number of) ((?:[a-z]+ ?){1,4})/gi)].flatMap((m) => m[1]!.trim().split(" "));
    if (counted.map(singular).includes(singular(typed))) return null;
  }
  return dropHint(typed);
}

// ---------------------------------------------------------------------------
// Percents, lists and labels

function asksPercent({ stem, prompt }: Question): boolean {
  const form = (raw: string): "percent" | "decimal" | null => {
    const text = raw.replace(/\bnot (?:as |in )?(?:an? )?(?:percent(?:age)?s?\b|%)/gi, " ");
    const percent = /\b(?:as|in|to|into) (?:an? )?(?:percent(?:age)?s?\b|%)|\((?:in )?(?:percent(?:age)?|%) ?\)/i.test(text);
    const decimal = /\b(?:as|in|to|into) (?:an? )?(?:[a-z]+ )?(?:decimal|fraction)s?\b/i.test(text);
    return percent === decimal ? null : percent ? "percent" : "decimal";
  };
  const text = plainQuestion(prompt);
  const named = form(text);
  if (named) return named === "percent";
  if (/(?<!\d ?)(?<!\bnot (?:as )?an? )\bpercent(?:age)?\b/i.test(text)) return true;
  return form(plainQuestion(stem)) === "percent";
}

const asksForList = ({ stem, prompt }: Question) =>
  /\b(?:list|commas?|ordered pair|coordinates|roots|solutions|interval|vector)\b/i.test(`${stem} ${prompt}`);

/** Whether `label` names the one thing the question asks for. */
function labelFits(label: string, { stem, prompt }: Question): boolean {
  const compact = (text: string) => text.replace(/\\[()[\]]|\\(?=[A-Za-z])|[\s{}]/g, "");
  const letters = (text: string) => {
    const words = text.replace(/\\[A-Za-z]+/g, " ");
    return new Set([...words.matchAll(/(?<![A-Za-z_])[A-Za-z](?![A-Za-z_'’])/g)].map((m) => m[0]).filter((ch) => !/[aAI]/.test(ch)));
  };
  const name = compact(label);
  if (name.length > 1) return compact(prompt).includes(name);
  const asked = letters(prompt).size > 0 ? letters(prompt) : letters(stem);
  return asked.size === 1 && asked.has(name);
}

const MAX_EQUALS = 4;

function readBody(text: string, question: Question): Read & { sign?: boolean } {
  const equals = text.lastIndexOf("=");
  if (equals >= 0) {
    const label = text.slice(0, equals).trim();
    const value = readBody(text.slice(equals + 1).trim(), question);
    if (!label || !value.ok) return value;
    if (text.split("=").length > MAX_EQUALS + 1) return no(HINT.oneNumber);
    if (labelFits(label, question)) return value;
    const left = readBody(label, question);
    if (!left.ok) return no(/\d[,;]|^[^A-Za-z]*$/.test(label) ? HINT.oneNumber : dropHint(`${label} =`));
    const same = Math.abs(left.value - value.value) <= 0.01 * Math.abs(left.value);
    return same && left.sign === value.sign ? left : no(HINT.oneNumber);
  }

  const list = asksForList(question);
  const percent = /^(.*?) ?(?:%|percent|per cent)$/i.exec(text);
  if (percent) {
    if (!/^[-+]? ?(?:[\d.,]+|[\d ]+(?:\.\d+)?|(?:\d+ )?\d+\/\d+|\d* ?\[\d+\/\d+\])$/.test(percent[1]!)) return no(HINT.percentPlace);
    if (/^[-+]? ?\d+\/\d+$/.test(percent[1]!)) return no(HINT.percentPlace);
    return { ...readNumber(percent[1]!, list), sign: true };
  }
  if (text.includes("%")) return no(HINT.percentPlace);

  const money = /^([-+]?) ?\$ ?([-+]?[\d.].*)$/.exec(text);
  if (money) {
    const problem = unitProblem("$", question);
    return problem ? no(problem) : readNumber(`${money[1]}${money[2]}`, list);
  }

  const whole = readNumber(text, list);
  if (whole.ok || whole.message === HINT.power) return whole;
  const withUnit = /^(.*?(?:[\d.)\]!π]|pi)) ?((?!pi\b|π|.* \d)[A-Za-z°µΩ$¢][A-Za-z°µΩ$¢\d/^*·⋅() -]*)$/i.exec(text);
  if (!withUnit) return whole;
  const number = readNumber(withUnit[1]!, list);
  if (!number.ok) return whole;
  const problem = unitProblem(withUnit[2]!.trim(), question);
  return problem ? no(problem) : number;
}

/** Reads a typed answer against what its question asked. */
export function readAnswer(typed: string, question: Question): AnswerRead {
  if (typed.length > MAX_EXPR_CHARS || !typed.trim()) {
    const refused = evalExpression(typed);
    return no(refused.ok ? HINT.oneNumber : refused.error);
  }
  const text = plainCharacters(typed)
    .replace(/≈/g, "=")
    .replace(/^[=~ ]+(?=.)/, "")
    .replace(/(\d)(?:\.{3}|…)$/, "$1");
  const read = readBody(text, question);
  if (!read.ok) return read;

  const others: { value: number; hint: string }[] = [];
  if (/^[^,]*\d,\d{3}(?!\d)[^,]*$/.test(text)) {
    const decimal = readBody(text.replace(",", "."), question);
    if (decimal.ok) others.push({ value: decimal.value, hint: HINT.oneNumber });
  }
  if (/\blog ?\(/i.test(text)) {
    const base10 = readBody(text.replace(/\blog ?\(/gi, "(1/ln(10))*ln("), question);
    if (base10.ok) others.push({ value: base10.value, hint: HINT.naturalLog });
  }
  return { ok: true, value: read.value, sign: read.sign ?? false, asksPercent: asksPercent(question), others };
}
