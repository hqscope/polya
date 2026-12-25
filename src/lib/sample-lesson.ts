import type { ChatMessage } from "@/components/chat/MessageBubble";
import type { TutorSource } from "@/lib/sse";

// The one problem on /try. Every reply is written here ahead of time and
// labelled as a sample; nothing is sent anywhere. Quotes must match
// fixtures/demo-course exactly, so a citation opens on the right line.

export const SAMPLE_COURSE = "Bio 1A";
export const SAMPLE_PROBLEM =
  "In a population at Hardy–Weinberg equilibrium, 9% of people show the recessive phenotype aa. What percent are carriers (Aa)?";

const LECTURE = "Lecture 15 - Hardy–Weinberg Equilibrium";

const PASSAGES = {
  alleles: "For a gene with two alleles A and a at frequencies p and q, p + q = 1.",
  genotypes:
    "In a population at Hardy–Weinberg equilibrium, genotype frequencies are p² for AA, 2pq for Aa and q² for aa, and p² + 2pq + q² = 1.",
  example:
    "Example: if 16% of a population shows the recessive phenotype aa, then q² = 0.16, so q = 0.4 and p = 0.6. The carrier frequency 2pq = 2 × 0.6 × 0.4 = 0.48.",
  largest: "Heterozygote frequency 2pq is largest when p = q = 0.5, where half the population is heterozygous.",
};
type Passage = keyof typeof PASSAGES;

/** A reply whose [1], [2]… point at `cites` in order. */
function reply(content: string, ...cites: Passage[]): ChatMessage {
  const sources: TutorSource[] = cites.map((passage, i) => ({
    n: i + 1,
    unit_id: passage,
    source_id: "sample-lecture-15",
    title: LECTURE,
    unit_type: "chunk",
    page_start: null,
    page_end: null,
    t_start_ms: null,
    t_end_ms: null,
    snippet: PASSAGES[passage],
  }));
  return { role: "assistant", content, sources };
}

/** The help ladder: a hint, the next step, a worked example, then the student's turn. */
export const SAMPLE_LADDER: readonly ChatMessage[] = [
  reply(
    "I won't hand you this one, but your lecture has the way in. It gives each of the three genotypes its own share of the population [1].\n\n**Hint:** open [1]. Which share is the 9%, and which one are you looking for?",
    "genotypes",
  ),
  reply(
    "**Next step:** the 9% is the aa group, and the lecture calls that share \\(q^2\\) [1]. So \\(q^2 = 0.09\\).\n\nTake the square root. What do you get for \\(q\\)?",
    "genotypes",
  ),
  reply(
    "**Worked example:** here's the same kind of problem from your lecture, with 16% instead of 9% [1].\n\n1. \\(q^2 = 0.16\\), so \\(q = 0.4\\)\n2. \\(p = 1 - 0.4 = 0.6\\)\n3. Carriers are \\(2pq = 2 \\times 0.6 \\times 0.4 = 0.48\\), or 48%\n\nNow run those three steps on 9%. What do you get?",
    "example",
  ),
  reply(
    "You've seen every step now, so the next move is yours. Start from \\(q^2 = 0.09\\) and type whatever number you reach. If it isn't the carriers yet, I'll tell you what it is.",
  ),
];

const NOT_A_NUMBER = reply(
  "I can't read that here. This sample only knows the one problem, and it only reads a number, like 25% or 0.25.\n\nIn your own course you can ask in your own words.",
);

const OTHER_NUMBER = reply(
  "That isn't the share of carriers. This sample has replies for a few common slips, and that number isn't one of them.\n\nLook again at which genotype the 9% stands for, then work from there [1].",
  "genotypes",
);

const SOLVED = reply(
  "**Yes, 42%.** Check your steps against these: \\(q^2 = 0.09\\), so \\(q = 0.3\\) and \\(p = 0.7\\). Carriers are \\(2pq = 2 \\times 0.7 \\times 0.3 = 0.42\\) [1].\n\nOne way to catch a slip next time: \\(2pq\\) is never more than a half [2], so a carrier share above 50% can't be right.",
  "genotypes",
  "largest",
);

// Numbers students reach on the way, or by a common slip. `rung` is how far up
// the ladder the number shows they already are.
const ATTEMPTS: readonly { value: number; rung?: number; message: ChatMessage }[] = [
  {
    value: 0.09,
    message: reply(
      "0.09 is the people who show the phenotype, the aa group. That's where you start, not the carriers [1].\n\nThe lecture writes that share as \\(q^2\\). How would you get back to \\(q\\)?",
      "genotypes",
    ),
  },
  {
    value: 0.3,
    rung: 2,
    message: reply(
      "Good, 0.3 is \\(q\\). That's how common the a allele is, not how many people carry it, so you're partway there.\n\nThe lecture gets \\(p\\) from \\(q\\) in one line [1]. Then find the share it gives to Aa [2].",
      "alleles",
      "genotypes",
    ),
  },
  {
    value: 0.7,
    rung: 2,
    message: reply(
      "0.7 is \\(p\\), how common the A allele is. So you have both allele frequencies.\n\nWhich share in the lecture belongs to Aa [1]? Put your two numbers into it.",
      "genotypes",
    ),
  },
  {
    value: 0.21,
    rung: 2,
    message: reply(
      "So close. 0.21 is \\(p \\times q\\), and both of those are right.\n\nA carrier can get the a allele from either parent, so there are two ways to be Aa. Look at the Aa share again [1]. What's in front of the \\(pq\\)?",
      "genotypes",
    ),
  },
  {
    value: 0.49,
    rung: 2,
    message: reply(
      "0.49 is \\(p^2\\), the people with two copies of A. Your \\(p\\) is right, but it's in the wrong share.\n\nWhich one is for people with one A and one a [1]?",
      "genotypes",
    ),
  },
  {
    value: 0.51,
    rung: 2,
    message: reply(
      "0.51 is everyone with at least one copy of the a allele. That still includes the aa group, and they show the phenotype, so they aren't carriers.\n\nWhich share is for Aa only [1]?",
      "genotypes",
    ),
  },
  {
    value: 0.91,
    message: reply(
      "0.91 is everyone who doesn't show the phenotype. Some of them are carriers, and some have two copies of A.\n\nThe lecture splits those two groups apart [1]. What would you need to know to find each one?",
      "genotypes",
    ),
  },
  {
    value: 0.48,
    message: reply(
      "0.48 is the lecture's answer for 16% [1]. Your problem starts from 9%, so run the same steps with \\(q^2 = 0.09\\).",
      "example",
    ),
  },
  {
    value: 0.03,
    message: reply(
      "Check the decimal place. \\(0.03^2\\) is 0.0009, and you need a number that gives 0.09 when you square it.",
    ),
  },
  {
    value: 0.045,
    message: reply(
      "0.045 is half of 0.09. To undo a square you need the square root. What number times itself gives 0.09?",
    ),
  },
];

/** "42%", "42" and "0.42" all mean 0.42. Null for anything that isn't one plain number. */
export function sampleNumber(text: string): number | null {
  const match = /^(\d{1,3}(?:[.,]\d{1,6})?|[.,]\d{1,6})\s*(%?)$/.exec(text.trim());
  if (!match) return null;
  const value = Number(match[1]!.replace(",", "."));
  return match[2] || value > 1 ? value / 100 : value;
}

const STUCK = /\b(?:idk|stuck|help|hint|no idea|don['’]?t know)\b/i;

/** `rung` is how many steps of the ladder the student has seen. */
export function answerSample(text: string, rung = 0): { message: ChatMessage; solved: boolean; rung: number } {
  const next = SAMPLE_LADDER[rung];
  if (next && STUCK.test(text)) return { message: next, solved: false, rung: rung + 1 };
  const value = sampleNumber(text);
  if (value === null) return { message: NOT_A_NUMBER, solved: false, rung: 0 };
  const is = (target: number) => Math.abs(value - target) < 0.0005;
  if (is(0.42)) return { message: SOLVED, solved: true, rung: 0 };
  const attempt = ATTEMPTS.find((item) => is(item.value));
  return { message: attempt?.message ?? OTHER_NUMBER, solved: false, rung: attempt?.rung ?? 0 };
}

export const SAMPLE_REPLIES: readonly ChatMessage[] = [
  ...SAMPLE_LADDER, NOT_A_NUMBER, OTHER_NUMBER, SOLVED, ...ATTEMPTS.map((attempt) => attempt.message),
];
