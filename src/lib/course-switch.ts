import { courseTab, isCoursePath, type CourseTab, type NavCourse } from "./app-nav.ts";
import { courseMatches, courseWords } from "./course-search.ts";

export function courseContext(courses: NavCourse[], pathname: string) {
  const current = courses.find((course) => isCoursePath(pathname, course.id));
  const tab = current && courseTab(pathname, current.id);
  return { current, tab: tab ?? "chat" };
}

/** Keep sidebar order for ties. A typed code or full name beats a partial match. */
export function switchResults(courses: NavCourse[], text: string, currentId?: string) {
  const words = courseWords(text);
  if (!words.length) {
    const current = courses.find((course) => course.id === currentId);
    return current ? [current, ...courses.filter((course) => course.id !== current.id)] : courses;
  }

  const key = words.join(" ");
  const exact: NavCourse[] = [];
  const partial: NavCourse[] = [];
  for (const course of courses) {
    if (!courseMatches(words, course.code, course.name)) continue;
    const full = courseWords(course.code ?? "").join(" ") === key || courseWords(course.name).join(" ") === key;
    (full ? exact : partial).push(course);
  }
  return [...exact, ...partial];
}

export function switchHref(course: NavCourse, tab: CourseTab) {
  const base = `/app/courses/${encodeURIComponent(course.id)}`;
  return tab === "chat" ? base : `${base}/${tab}`;
}
