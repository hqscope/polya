// A calendar download is a snapshot. Use calendar dates throughout: a student
// in another time zone should still see the study day the coach chose.
import type { ExamRow } from "./study.ts";

export type CalendarExam = Pick<ExamRow, "id" | "title" | "exam_date" | "plan">;

interface StudyEvent {
  examId: string;
  date: string;
  summary: string;
  tasks: string[];
}

function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function studyEvents(exams: readonly CalendarExam[], today: string): StudyEvent[] {
  const events: StudyEvent[] = [];
  for (const exam of exams) {
    if (exam.exam_date && exam.exam_date >= today && validDate(exam.exam_date)) {
      events.push({ examId: exam.id, date: exam.exam_date, summary: exam.title, tasks: [] });
    }
    for (const day of exam.plan?.days ?? []) {
      if (day.date < today || !validDate(day.date)) continue;
      const tasks = day.items.filter((item) => !item.done).map((item) => item.text);
      if (tasks.length) events.push({ examId: exam.id, date: day.date, summary: `Study for ${exam.title}`, tasks });
    }
  }
  return events.sort((a, b) => a.date.localeCompare(b.date));
}

// Keep all student- and coach-written text inside its original property.
// Backslashes must be escaped before folding newlines to the literal "\n".
function calendarText(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/\r\n?|\n|\u2028|\u2029/g, "\\n")
    .replace(/[,;]/g, "\\$&")
    .replace(/\p{Cc}/gu, " ");
}

// Each line may use 75 bytes, including the space on a continuation line.
// Iterate over code points so a fold never cuts a UTF-8 sequence in two.
const encoder = new TextEncoder();
function foldLine(line: string): string {
  if (encoder.encode(line).length <= 75) return line;
  let output = "";
  let bytes = 0;
  for (const char of line) {
    const width = encoder.encode(char).length;
    if (bytes + width > 75) {
      output += "\r\n ";
      bytes = 1;
    }
    output += char;
    bytes += width;
  }
  return output;
}

export function studyCalendar(input: {
  events: readonly StudyEvent[];
  includeTasks: boolean;
  courseId: string;
  origin: string;
  now: Date;
}): string {
  const stamp = input.now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Scope//Polya//EN", "CALSCALE:GREGORIAN"];
  for (const event of input.events) {
    const date = event.date.replaceAll("-", "");
    const id = encodeURIComponent(event.examId);
    const key = event.tasks.length ? `study-${date}` : "exam";
    const url = new URL(`/app/courses/${encodeURIComponent(input.courseId)}/study/${id}`, input.origin);
    lines.push(
      "BEGIN:VEVENT",
      `UID:${id}-${key}@askpolya.com`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${date}`,
      "DURATION:P1D",
      "CLASS:PRIVATE",
      "TRANSP:TRANSPARENT",
      `SUMMARY:${calendarText(event.summary)}`,
      `URL:${url.href}`,
    );
    if (input.includeTasks && event.tasks.length) {
      lines.push(`DESCRIPTION:${calendarText(event.tasks.map((task) => "• " + task).join("\n"))}`);
    }
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}
