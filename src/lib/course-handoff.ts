/** A course hint from a Scope app. Neither field is a destination or a credential. */
export interface CourseHint {
  canvasCourseId: string;
  canvasHost: string;
}

type Params = Record<string, string | string[] | undefined>;

export function courseHint({ canvasCourseId, canvasHost }: Params): CourseHint | null {
  if (typeof canvasCourseId !== "string" || !/^[1-9]\d{0,19}$/.test(canvasCourseId)) return null;
  if (typeof canvasHost !== "string" || canvasHost.length > 253) return null;
  const labels = canvasHost.split(".");
  if (labels.length < 2 || !/^[a-z]{2,63}$/i.test(labels.at(-1)!)) return null;
  if (!labels.every((label) => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(label))) return null;
  return { canvasCourseId, canvasHost: canvasHost.toLowerCase() };
}

export function matchesSchool(baseUrl: string, hint: CourseHint): boolean {
  try {
    const url = new URL(baseUrl);
    return url.protocol === "https:" && url.host === hint.canvasHost && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function coursePickerPath(hint: CourseHint): string {
  return "/app/connect?" + new URLSearchParams({ ...hint }).toString();
}
