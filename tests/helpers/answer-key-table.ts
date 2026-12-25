// What happens to an answer key in each study mode. Every suite checks its own routes against this:
//   read      an assistant gets its text as evidence: web tutor, coach, study questions, texts, connector
//             (supabase/functions/answer-keys_test.ts, imessage/test/answer-keys.test.ts, tests/answer-keys.test.ts)
//   note      that text comes with "for checking only" right beside it
//   open      the student gets it: the file by text, a citation opened or previewed, the passage
//             in a reply's sources (live and saved), web search results
export const ANSWER_KEYS = {
  open: { read: true, note: false, open: true },
  guided: { read: true, note: true, open: false },
  practice: { read: false, note: false, open: false },
  review: { read: true, note: false, open: true },
} as const;

export const KEY_MODES = Object.keys(ANSWER_KEYS) as (keyof typeof ANSWER_KEYS)[];
export const KEY_TEXT = "Final answer: the slope is 41.7";
/** A key by its tag, and one only its name gives away. */
export const KEY_FILES = [
  { title: "PS4", module_name: null, folder_path: null, content_role: "solution_key" },
  { title: "ps4_solutions.pdf", module_name: null, folder_path: null, content_role: "material" },
];
