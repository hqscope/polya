// Content-role heuristics: what a file is, going by its name and where it sits.
// Pure module: no runtime globals. The iMessage agent carries this file and
// material-access.ts byte for byte (imessage/agent/lib); its tests fail when they differ.

export interface RoleSignals {
  title?: string | null;
  folderPath?: string | null;
  moduleName?: string | null;
}

/** Work a student hands in or sits. Next to "solutions" or "key", it's the answers to that work. */
const WORK_WORDS =
  "hws?|homeworks?|ps|psets?|problems?|midterms?|mts?|exams?|quiz(?:zes)?|finals?|tests?|labs?|worksheets?|ws|practice|assignments?|discussions?|disc|recitations?|exercises?|questions?|projects?|worked|manual|reviews?|tutorials?";
const WORK = new RegExp(`\\b(?:${WORK_WORDS})\\b`);
const ANSWERS = "answers?|ans|solutions?|sols?|solns?|mark(?:ing)? scheme";
/** "Key" counts at the end of a name or beside a piece of work, so "the key role of enzymes" doesn't. */
const KEY_WORD = new RegExp(
  `\\b(?:${ANSWERS}|(?:${WORK_WORDS})(?: \\d+)?(?: \\p{L})? keys?)\\b|\\bkey$|^keys$|^keys? (?:(?:for|to) )?(?:the )?(?:${WORK_WORDS})\\b`,
  "u",
);
/** Phrases that hold one of those words and mean something else. */
const OTHER_MEANING =
  /\b(?:short answers?(?: questions?)?|sol gel|(?:public|private|secret|primary|foreign|shared|symmetric) keys?|keys? (?:concept|term|idea|point|equation|formula|topic|takeaway|skill|fact|word|vocabulary|theme|figure|result|definition|principle|theorem|date|event|reaction|step|exchange|encryption|distribution|value|signature)(?:s|e|es)?)\b/g;
/** "Solutions" as the subject itself: mixtures in chemistry, or what an equation has in math. */
const SUBJECT = new RegExp(
  "\\b(?:" +
    [
      "solutions? (?:and|&) (?:their )?(?:physical )?(?:colligative|properties|solubility|mixtures?|concentrations?|molarity|dilutions?|suspensions|colloids|electrolytes)(?: \\w+)?",
      "(?:properties|types|concentrations?|thermodynamics|stoichiometry|chemistry|nature|physical properties) (?:of|in) (?:\\w+ )?solutions?",
      "(?:aqueous|buffer|buffered|electrolyte|saturated|supersaturated|dilute|solid|ideal|nonideal|non ideal) solutions?",
      "in (?:\\w+ )?solution",
      "solution (?:chemistry|stoichiometry|concentrations?|formation|equilibri(?:a|um))",
      "(?:general|particular|numerical|approximate|fundamental|homogeneous|steady state) solutions?",
      "(?:existence|uniqueness) (?:and uniqueness )?of solutions?",
      "(?:series )?solutions? (?:of|near) (?:\\w+ ){0,3}(?:equations?|odes?|pdes?|systems|inequalities|points?)",
    ].join("|") +
    ")\\b",
  "g",
);
/** A chapter whose whole title is "Solutions". Without the colon it reads as the answers to that chapter. */
const CHAPTER_TITLE = /^(?:chapter|chap|ch) \d+ ?: solutions(?: (?:notes|slides|lecture|reading|part \d+))*$/;

/** A name as plain words: "PS4Solutions_v2.pdf" is "ps 4 solutions v 2". */
function plainWords(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFKD")
    .replace(/\.(?:pdf|docx?|pptx?|xlsx?|key|pages|txt|md|html?|ipynb|tex|csv|png|jpe?g|heic)$/i, "")
    // A download saves "Chapter 12: Solutions" as "Chapter 12_ Solutions".
    .replace(/_ /g, ": ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/([a-z])(?=\d)|(\d)(?=[a-z])/g, "$1$2 ")
    .replace(/[^\p{L}\p{N}:&]+/gu, " ")
    .replace(/\b(?!re|dis|ab)(\p{L}{2,})(?=(?:solutions?|solns?)\b)/gu, "$1 ")
    .replace(/\b(hw|homework|ps|pset|midterm|mt|exam|final|quiz|lab|test|practice|worksheet|disc|answer|soln?|ans)(?=(?:sols?|answers?|ans|keys?)\b)/g, "$1 ")
    .trim();
}

/**
 * True when a file is named, or filed, like the answers to something. A name that could be read
 * either way counts as an answer key.
 */
export function isAnswerKeyLike(signals: RoleSignals): boolean {
  const title = plainWords(signals.title);
  const places = [...(signals.folderPath ?? "").split(/[/>\\]/), signals.moduleName].map(plainWords);
  const nearWork = WORK.test([title, ...places].join(" "));
  return [title, ...places].some((name, i) => {
    const text = name.replace(OTHER_MEANING, " ");
    if (!KEY_WORD.test(text)) return false;
    // A folder can hold homework and still be named for its chapter; a file's own name can't.
    if (i === 0 ? nearWork : WORK.test(text)) return true;
    const rest = text.replace(SUBJECT, " ");
    return KEY_WORD.test(nearWork ? rest : rest.replace(CHAPTER_TITLE, " "));
  });
}

export type ContentRole = "material" | "syllabus" | "assignment" | "solution_key";

export function classifyContentRole(signals: RoleSignals & { origin?: string }): ContentRole {
  if (signals.origin === "canvas_syllabus") return "syllabus";
  if (signals.origin === "canvas_assignment") return "assignment";
  if (isAnswerKeyLike(signals)) return "solution_key";
  return "material";
}
