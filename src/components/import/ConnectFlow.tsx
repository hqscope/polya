"use client";

import Link from "next/link";
import type { CourseHint } from "@/lib/course-handoff";
import {
  COURSE_BATCH_SIZE,
  importOutcome,
  savedSchools,
  schoolName,
  uniqueCourses,
  type LibraryCourse,
  type SetupMethod,
} from "@/lib/course-setup";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { FunctionError, invokeFunction } from "@/lib/functions";
import type { StorageFull } from "@/lib/storage-full";
import { detectStorageFull } from "@/lib/storage-full-client";
import { AI_BUSY_POLYA_IMPORT_DETAIL } from "@/lib/ai-busy";
import { openDatabase } from "@/lib/supabase/lazy";
import { track } from "@/lib/track";
import { useMediaQuery } from "@/lib/use-media-query";
import { userMessage } from "@/lib/user-message";
import { announceImportStarted } from "@/lib/import-events";
import {
  chooseConnection,
  pickConnection,
  readConnectionChoice,
  setConnectionAside,
  writeConnectionChoice,
} from "@/lib/canvas-connection";
import type { CanvasConnection, CanvasCourseOption, StartedCourse } from "@/lib/types";
import ExtensionWait from "@/components/import/ExtensionWait";
import TokenForm from "@/components/import/TokenForm";
import CoursePicker from "@/components/import/CoursePicker";
import StorageFullNotice from "@/components/import/StorageFullNotice";

type Stage = "checking" | "choose" | "extension" | "token" | "pick";

const STEPS = [
  { n: 1, label: "Connect" },
  { n: 2, label: "Choose courses" },
  { n: 3, label: "Study" },
];

// A phone can't run the extension, so there the token comes first.
const CANVAS_WAYS = [
  { way: "extension", title: "Use the Scope extension",
    detail: "Bring in a course from a Canvas tab in your desktop browser." },
  { way: "token", title: "Paste a Canvas access token",
    detail: "Connect your school directly. We’ll show you where to find the Canvas access token." },
] as const;

function StepIndicator({ current }: { current: number }) {
  return (
    <div className="flex items-center gap-2.5">
      {STEPS.map((step, i) => {
        const done = step.n < current;
        const active = step.n === current;
        return (
          // The named step keeps room for its label; the others give way.
          <div
            key={step.n}
            aria-current={active ? "step" : undefined}
            className={`flex items-center gap-[9px] ${i < STEPS.length - 1 ? "flex-1" : ""} ${active ? "min-w-fit" : "min-w-0"}`}
          >
            <span
              className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border text-[11px] font-bold ${
                done || active
                  ? "border-btn bg-btn text-btn-text"
                  : "border-line bg-transparent text-ink3"
              }`}
            >
              {done ? "✓" : step.n}
            </span>
            {/* On a phone only the current step is named; three labels don't fit. */}
            <span
              className={`text-[12px] font-semibold whitespace-nowrap ${
                active ? "text-ink" : done ? "hidden text-ink2 sm:inline" : "hidden text-ink3 sm:inline"
              }`}
            >
              {step.label}
            </span>
            {i < STEPS.length - 1 ? (
              <span className="h-px flex-1 bg-line-soft" />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

interface Props {
  userId: string;
  method: SetupMethod;
  hint: CourseHint | null;
  library: LibraryCourse[];
}

async function fetchSchools() {
  const result = await invokeFunction<{ connections: CanvasConnection[] }>("polya-canvas", { action: "status" });
  return result.connections;
}

// A request started in the form can finish after switching to another
// method. Ignore its result instead of replacing the newly selected method.
function TokenEntry({ onConnected }: { onConnected: (id: string, list: CanvasCourseOption[]) => void }) {
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  return <TokenForm onConnected={(id, list) => { if (active.current) onConnected(id, list); }} />;
}

export default function ConnectFlow({ hint, method, library, userId }: Props) {
  const router = useRouter();
  const phone = useMediaQuery("(max-width: 47.99rem)", false);
  const [stage, setStage] = useState<Stage>(method === "extension" ? "extension" : "checking");
  const [schools, setSchools] = useState<CanvasConnection[]>([]);
  const [connection, setConnection] = useState<CanvasConnection | null>(null);
  const [courses, setCourses] = useState<CanvasCourseOption[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [storageFull, setStorageFull] = useState<StorageFull | null>(null);
  const [starting, setStarting] = useState(false);
  const [addedCourses, setAddedCourses] = useState(new Map<string, LibraryCourse>());
  const imported = new Map(addedCourses);
  for (const row of library) imported.set(row.canvas_course_id, row);
  const request = useRef(0);
  const importing = useRef(false);
  const cancelPending = useCallback(() => { request.current++; }, []);
  const canvasHost = hint?.canvasHost;
  const canvasCourseId = hint?.canvasCourseId;

  const loadCourses = useCallback(async (school: CanvasConnection, attempt: number, remember: boolean) => {
    try {
      const list = await invokeFunction<{ courses: CanvasCourseOption[] }>("polya-canvas", {
        action: "list_courses", connection_id: school.id,
      });
      if (request.current !== attempt) return;
      if (remember) writeConnectionChoice(chooseConnection(readConnectionChoice(), school.id));
      setConnection(school);
      setCourses(uniqueCourses(list.courses));
      setStage("pick");
    } catch (err) {
      if (request.current !== attempt) return;
      if (err instanceof FunctionError && err.code === "canvas_auth") {
        setSchools((current) => current.filter((entry) => entry.id !== school.id));
        setError("Your Canvas connection expired. Connect again to see your courses.");
      } else {
        setError("We couldn’t load courses from that school. Try it again or choose another way to connect.");
      }
      setStage("choose");
    }
  }, []);

  // A deliberate school switch lists all saved options, including ones the
  // student set aside. Only an explicit choice can make such a school active.
  const checkSaved = useCallback((auto: boolean) => {
    const attempt = ++request.current;
    return fetchSchools().then((all) => {
      if (request.current !== attempt) return;
      const available = savedSchools(all, canvasHost && canvasCourseId ? { canvasHost, canvasCourseId } : null);
      setSchools(available);
      const saved = auto && pickConnection(available, readConnectionChoice());
      if (saved) {
        return loadCourses(saved, attempt, false);
      } else if (auto && method === "canvas" && available.length === 0) {
        setStage("token");
      } else {
        setStage("choose");
      }
    }).catch(() => {
      if (request.current !== attempt) return;
      setError("Couldn’t check your saved schools. You can try again or connect another way.");
      setStage("choose");
    });
  }, [canvasHost, canvasCourseId, method, loadCourses]);

  useEffect(() => {
    if (method !== "extension") void checkSaved(true);
    return cancelPending;
  }, [cancelPending, checkSaved, method]);

  function chooseMethod(next: "choose" | "extension" | "token") {
    cancelPending();
    setError(null);
    setStorageFull(null);
    setConnection(null);
    setCourses([]);
    if (next === "choose") {
      setStage("checking");
      void checkSaved(false);
    } else {
      setStage(next);
    }
  }

  async function handleConnected(id: string, courseList: CanvasCourseOption[]) {
    const attempt = ++request.current;
    setStage("checking");
    try {
      // The form may be used with an entirely different school. Resolve the
      // saved connection first, before applying the incoming course number.
      const all = await fetchSchools();
      if (request.current !== attempt) return;
      const available = savedSchools(all, hint);
      setSchools(available);
      const school = available.find((entry) => entry.id === id);
      if (!school) {
        setError(hint ? "This connection doesn’t match the school in your Canvas link. You can still use it from all options."
          : "We couldn’t confirm that school. Try checking your saved connections again.");
        setStage("choose");
        return;
      }
      writeConnectionChoice(chooseConnection(readConnectionChoice(), id));
      setConnection(school);
      setCourses(uniqueCourses(courseList));
      setStage("pick");
    } catch {
      if (request.current !== attempt) return;
      setError("Canvas connected, but we couldn’t check the school. Try again without reentering your token.");
      setStage("choose");
    }
  }

  function includeImported(rows: LibraryCourse[]) {
    setAddedCourses((previous) => {
      const next = new Map(previous);
      for (const row of rows) next.set(row.canvas_course_id, row);
      return next;
    });
  }

  async function handleImport(selected: string[]) {
    if (importing.current || !connection || !selected.length || selected.length > COURSE_BATCH_SIZE) return;
    importing.current = true;
    const attempt = ++request.current;
    setError(null);
    setStorageFull(null);
    setStarting(true);
    try {
      // Another tab, the extension, or a lost response may already have
      // started this request. Recheck the exact selected IDs before sending.
      const { data, error } = await (await openDatabase())
        .from("polya_courses").select("id, canvas_course_id, connection_id, import_status")
        .eq("user_id", userId).in("canvas_course_id", selected);
      if (request.current !== attempt) return;
      if (error || !data) {
        setError("We couldn’t check which courses you already have. Your choices are still here. Try again.");
        return;
      }
      if (data.length) {
        includeImported(data);
        setError("Your library changed. Check the updated selection before continuing.");
        return;
      }
      const result = await invokeFunction<{ courses: StartedCourse[] }>("polya-import", {
        action: "start", connection_id: connection.id, canvas_course_ids: selected,
      });
      if (request.current !== attempt) return;
      const { added, remaining } = importOutcome(selected, result.courses ?? [], connection.id);
      includeImported(added);
      for (const row of added) {
        track("course_connected", row.id);
        track("import_started", row.id);
      }
      if (added.length) announceImportStarted();
      if (remaining.length) {
        setError(added.length
          ? `Started ${added.length} of ${selected.length} courses. The rest are still selected. Try those again.`
          : "We couldn’t start the import. Your courses are still selected. Try again.");
        return;
      }
      router.push(added.length === 1 ? `/app/courses/${added[0].id}` : "/app");
    } catch (err) {
      const full = await detectStorageFull(err);
      if (full) setStorageFull(full);
      else if (err instanceof FunctionError && err.code === "busy") setError(AI_BUSY_POLYA_IMPORT_DETAIL);
      else setError(userMessage(err));
    } finally {
      importing.current = false;
      setStarting(false);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <StepIndicator current={stage === "pick" ? 2 : 1} />

      {hint ? (
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-lg bg-accent-soft px-3 py-2.5 text-[12.5px] text-accent-ink">
          <span className="min-w-0 wrap-anywhere">Canvas link · <strong>
            {stage === "pick" ? `Course ${hint.canvasCourseId}` : hint.canvasHost}
          </strong></span>
          <Link className="ml-auto shrink-0 font-semibold underline" href="/app/connect" replace>See all options</Link>
          {stage === "choose" && schools.length === 0 && !error ? (
            <span>Connect this school to find the course from your link.</span>
          ) : null}
        </div>
      ) : null}

      {stage === "checking" ? (
        // As tall as the choices that usually follow, so what's below doesn't move.
        <div role="status" className="flex min-h-[270px] items-start gap-2.5 py-2 text-[12.5px] text-ink2 sm:min-h-[225px]">
          <span className="size-4 shrink-0 rounded-full border-2 border-accent-soft border-t-accent motion-safe:animate-spin" />
          Checking your Canvas connection…
        </div>
      ) : null}

      {stage === "choose" ? (
        <div className="flex flex-col gap-3 motion-safe:animate-fade-up">
          {error ? (
            <p role="status" className="m-0 rounded-lg bg-amber-soft px-3 py-2.5 text-[12.5px] text-amber">
              {error}{" "}
              <button type="button" className="font-semibold underline" onClick={() => chooseMethod("choose")}>Check again</button>
            </p>
          ) : null}
          {schools.length ? (
            <div className="flex flex-col gap-2">
              <h2 className="text-[15.5px]">Use a saved school</h2>
              {schools.map((school) => (
                <button type="button" key={school.id}
                  className="card flex min-w-0 flex-col gap-0.5 px-4 py-3 text-left wrap-anywhere hover:border-accent"
                  onClick={() => {
                    setError(null);
                    setStage("checking");
                    void loadCourses(school, ++request.current, true);
                  }}>
                  <span className="text-[13.5px] font-[650]">{schoolName(school)}</span>
                  {school.canvas_user_name ? <span className="text-[12.5px] text-ink2">{school.canvas_user_name}</span> : null}
                </button>
              ))}
              <h2 className="mt-2 text-[15.5px]">Other ways to connect</h2>
            </div>
          ) : null}
          {(phone ? [...CANVAS_WAYS].reverse() : CANVAS_WAYS).map(({ way, title, detail }) => (
            <button type="button" key={way} onClick={() => chooseMethod(way)}
              className="card flex flex-col gap-1 px-4 py-3.5 text-left hover:border-accent">
              <span className="text-[13.5px] font-[650]">{title}</span>
              <span className="text-[12.5px] leading-[1.6] text-ink2">{detail}</span>
            </button>
          ))}
        </div>
      ) : null}

      {stage === "extension" ? (
        <ExtensionWait userId={userId} baseline={[...imported.values()]} hint={hint}
          onToken={() => chooseMethod("token")} onBack={() => chooseMethod("choose")} />
      ) : null}

      {stage === "token" ? (
        <div className="flex flex-col gap-3 motion-safe:animate-fade-up">
          <TokenEntry onConnected={handleConnected} />
          <button type="button" onClick={() => chooseMethod("choose")} className="min-h-9 self-start text-[12.5px] text-ink2 underline">
            Other ways to connect
          </button>
        </div>
      ) : null}

      {stage === "pick" && connection ? (
        <div className="flex flex-col gap-4 motion-safe:animate-fade-up">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-rail px-3 py-2 text-[12.5px]">
            <div className="flex min-w-0 flex-1 flex-col wrap-anywhere">
              <span className="font-semibold">{schoolName(connection)}</span>
              {connection.canvas_user_name ? <span className="text-ink2">{connection.canvas_user_name}</span> : null}
            </div>
            <button type="button" disabled={starting} className="min-h-9 font-medium text-accent-ink underline disabled:opacity-60"
              onClick={() => {
                writeConnectionChoice(setConnectionAside(readConnectionChoice(), connection.id));
                chooseMethod("choose");
              }}>
              Use a different Canvas
            </button>
          </div>
          <CoursePicker key={connection.id} connection={connection} linkedCourse={hint?.canvasCourseId}
            courses={courses} onImport={handleImport} busy={starting} imported={imported}
            onSelectionChange={() => setError(null)}
            onReload={() => {
              setStage("checking");
              void loadCourses(connection, ++request.current, false);
            }}
            notice={storageFull ? <StorageFullNotice state={storageFull} /> : error} />
        </div>
      ) : null}
    </div>
  );
}
