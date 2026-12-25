// The landing FAQ. One array drives both the visible section on `/` and the
// FAQPage JSON-LD in structured-data.ts, so the two can never drift apart.
// Questions are phrased the way students actually search.

import { ownerName } from "@/lib/seo";

export interface FaqItem {
  question: string;
  answer: string;
}

export const FAQ_ITEMS: FaqItem[] = [
  {
    question: "What is Polya?",
    answer:
      "Polya is an AI tutor that works from your actual course. Connect a class on Canvas or upload your own files, and Polya helps the way a good tutor would: hints and steps first, with citations to the course materials it uses. If your course doesn’t cover something, Polya says so.",
  },
  {
    question: "Does Polya work with my school’s Canvas?",
    answer:
      "Yes. Polya connects to the Canvas account you already use at your school and brings in the materials for the courses you choose. It reads PDFs, pages, and lecture recordings there. It can’t read Word or PowerPoint files inside Canvas yet, so it lists them for you to download and upload yourself. You pick which courses Polya can see, and nothing is ever posted back to Canvas.",
  },
  {
    question: "Can I use Polya without Canvas?",
    answer:
      "Yes. Name your course and upload your own files: PDFs, Word and PowerPoint files, photos of notes, or lecture transcripts. From Word and PowerPoint, Polya reads the text but not the pictures or equations. You can also paste the link to a public class website. Polya answers from what you add, with the same citations.",
  },
  {
    question: "Can I try Polya before signing in?",
    answer:
      "Yes. The sample at askpolya.com/try walks you through one biology problem with a hint, the next step, and a worked example. Its replies were written ahead of time, so it only knows that problem.",
  },
  {
    question: "Will Polya just give me the answer?",
    answer:
      "Not by default. Ask “solve this” and Polya starts with a hint, then a step, then a worked example. The full solution comes when that’s what actually helps you learn. You stay in control of how far up the ladder you go.",
  },
  {
    question: "Is using Polya cheating?",
    answer:
      "Polya is built for learning, not shortcuts. It teaches through problems instead of finishing them, cites the course materials it uses so you can check them, and follows the study mode you choose for each course. What counts as permitted help is always your instructor’s call, so check your syllabus.",
  },
  {
    question: "Where do Polya’s answers come from?",
    answer:
      "From your course. When Polya uses your materials, numbered citations open the PDF page, slide, or lecture moment, so you can check the source yourself in one click. If your course doesn’t cover something, Polya says so.",
  },
  {
    question: "Can my instructor control how much help Polya gives?",
    answer:
      "Not yet. Today you choose the study mode for each course yourself (Open, Guided, Practice, or Review), and Polya visibly follows it, with the active mode shown in every course chat. If you teach a course and want to set it for your students, get in touch.",
  },
  {
    question: "Can I text Polya?",
    answer:
      "Yes, from an iPhone. Text (415) 579-6445 and your first text sends you a link to connect your Polya account. After that you can ask about your courses by text, hear from Polya before something’s due, and break a big assignment into a few small steps it checks in on. The same study rules apply as on the website.",
  },
  {
    question: "Is Polya free?",
    answer:
      "Yes. Polya is free for students. Sign in with Google, then connect your school’s Canvas or upload your own files.",
  },
  {
    question: "Who made Polya?",
    answer:
      `Polya is built and run by ${ownerName}, the founder of Scope. It's named for George Pólya, the mathematician whose book How to Solve It taught generations how to work through problems step by step.`,
  },
];
