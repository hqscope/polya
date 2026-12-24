import { isRecordId } from "../../supabase/functions/_shared/material-focus.ts";
import { courseHint } from "./course-handoff.ts";
import { setupMethod } from "./course-setup.ts";
import { GRADESCOPE_CONNECT_PATH } from "./gradescope-connect.ts";
import { IMESSAGE_LINK_PATH, parseLinkCode } from "./imessage-link.ts";

// The sign-in pages have already sanitized the return path. It can still
// contain private codes and arbitrary query text. Only return fixed UI labels.
export function loginDestination(nextPath: string) {
  const query = nextPath.indexOf("?");
  const path = query < 0 ? nextPath : nextPath.slice(0, query);
  const params = new URLSearchParams(query < 0 ? "" : nextPath.slice(query));
  function single(name: string) {
    const values = params.getAll(name);
    return values.length === 1 ? values[0] : undefined;
  }

  if (path === "/app" || path === "/app/connect") {
    const hint = courseHint({ canvasHost: single("canvasHost"), canvasCourseId: single("canvasCourseId") });
    if (hint) return "handoff";
    if (path === "/app/connect") return setupMethod(single("method"), hint) ?? "setup";
  }
  if (path === "/app/feedback") return "feedback";
  if (path === "/app/authorize" && single("authorization_id")) return "authorize";
  if (path === IMESSAGE_LINK_PATH && parseLinkCode(single("code"))) return "imessage";
  if (path === GRADESCOPE_CONNECT_PATH) return "gradescope";

  if (path.startsWith("/app/courses/")) {
    const [id, ...rest] = path.slice("/app/courses/".length).split("/");
    if (!isRecordId(id)) return null;
    if (!rest.length) return "chat";
    if (rest.length === 1 && rest[0] === "materials") return "materials";
    if (rest[0] === "study") {
      if (rest.length === 1 || (rest.length === 2 && isRecordId(rest[1]))) return "study";
      if (rest.length === 4 && isRecordId(rest[1]) && rest[2] === "mock" && isRecordId(rest[3])) return "mock";
    }
  }
  return null;
}

// Preview only the next screen. A school and course in the URL do not
// establish that the course is in this account, or even that it exists.
export function loginPageContext(nextPath: string) {
  const destination = loginDestination(nextPath);
  function guide() {
    if (destination === "handoff") return nextPath.startsWith("/app/connect?") ? "picker" : "handoff";
    if (destination === "canvas" || destination === "website" || destination === "extension") return destination;
    if (nextPath === "/app" || destination === "setup") return "canvas";
    return null;
  }
  return { destination, guide: guide() } as const;
}

export function loginProblem(error: string | string[] | undefined) {
  if (!error) return null;
  if (error === "oauth_start_failed") return "Google sign-in couldn’t start. Try again in a moment.";
  if (error === "missing_code") return "Google sign-in stopped early. Try again and finish in this tab.";
  if (error === "auth_callback_failed") return "Polya couldn’t finish signing you in. Try again in this tab.";
  return "Sign-in didn’t go through. Please try again.";
}
