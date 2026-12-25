import Link from "next/link";
import { ChevronRight, FileUp, Globe2, GraduationCap, Puzzle } from "lucide-react";

import { getAppSupabase, getAuthenticatedAppUser } from "@/lib/auth/session";
import { redirectToLogin } from "@/lib/auth/login-redirect";
import CourseHandoff from "@/components/app/CourseHandoff";
import { courseHint } from "@/lib/course-handoff";
import { courseReadiness } from "@/lib/course-readiness";
import { loadDueToday } from "@/lib/load-due-today";
import { loadRecentWork } from "@/lib/load-recent-work";
import CourseGrid from "@/components/app/CourseGrid";
import DueToday from "@/components/app/DueToday";
import ResumeDraft from "@/components/app/ResumeDraft";
import TextPolyaCard from "@/components/TextPolya";
import { normalizeMode, studyRulesFor } from "../../../supabase/functions/_shared/study-rules.ts";

const firstCourseOptions = [
  { method: "files", title: "Upload your own files", Icon: FileUp,
    detail: "Name a course and add PDFs, Word or PowerPoint files, or photos of your notes." },
  { method: "canvas", title: "Connect Canvas", Icon: GraduationCap,
    detail: "Bring in whole classes with a Canvas access token. We’ll show you where to find it." },
  { method: "website", title: "Add a course website", Icon: Globe2,
    detail: "Start with a public class page that links to readings or slides." },
  { method: "extension", title: "Use the Scope extension", Icon: Puzzle,
    detail: "On a computer, bring in a course from an open Canvas tab." },
];

export default async function AppHomePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Reads start alongside the session check. Row access rules, not a filter
  // here, keep every one of them to the signed-in student's own rows.
  const supabase = await getAppSupabase();
  // Source counts come pre-aggregated, one row per course
  // (`polya_course_source_counts`, security_invoker), not every source row.
  const reading = Promise.all([
    supabase
      .from("polya_courses")
      .select("id, name, code, term_name, canvas_course_id, connection_id")
      .order("created_at", { ascending: false }),
    supabase.from("polya_course_policies").select("course_id, mode"),
    supabase.from("polya_course_source_counts").select("course_id, total, ready, in_progress", { count: "exact" }),
    loadDueToday(supabase),
    loadRecentWork(supabase),
  ]);

  const { user, outage } = await getAuthenticatedAppUser();
  if (outage) {
    throw new Error("auth-outage");
  }
  if (!user) {
    return redirectToLogin();
  }

  const [{ data: courses, error: coursesError }, { data: policies, error: policiesError }, counts, { steps, ...due }, activity] = await reading;

  // A failed load isn't an empty library: show the retry notice
  // (`app/app/error.tsx`), not "Bring in your first course".
  if (coursesError) {
    throw new Error("courses-unavailable");
  }

  const params = await searchParams;
  const hint = courseHint(params);
  const account = user.email ? user.id : null;
  const match = hint && courses?.find((course) => course.canvas_course_id === hint.canvasCourseId);
  const handoff = hint ? (
    <CourseHandoff
      key={`${user.id}/${hint.canvasHost}/${hint.canvasCourseId}/${match?.id}/${match?.connection_id}`}
      userId={account}
      hint={hint}
      candidate={match ? { id: match.id, name: match.name, connectionId: match.connection_id } : null}
    />
  ) : null;

  if (!courses || courses.length === 0) {
    return (
      <div className="flex h-full flex-col overflow-y-auto">
        <div className="mx-auto my-auto flex w-full max-w-[530px] flex-col gap-5 px-5 py-9 sm:px-8">
          <div>
            <p className="eyebrow">Welcome to Polya</p>
            <h1 className="mt-2 text-[23px]">Bring in your first course</h1>
            <p className="mt-2 max-w-md text-[13.5px] leading-[1.65] text-ink2">
              Got something due tonight? Start with your own files. You can connect Canvas later.
            </p>
          </div>
          {handoff}
          <nav aria-label="Ways to add your first course" className="flex flex-col gap-2.5">
            {firstCourseOptions.map(({ method, title, Icon, detail }) => (
              <Link key={method} href={`/app/connect?method=${method}`}
                className="card flex items-center gap-3 p-4 text-ink transition-colors hover:border-accent hover:text-ink focus-visible:border-accent">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent-ink">
                  <Icon size={19} aria-hidden />
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-[14px] font-[650]">{title}</span>
                  <span className="text-[12.5px] leading-[1.55] text-ink2">{detail}</span>
                </span>
                <ChevronRight className="shrink-0 text-ink2" size={16} aria-hidden />
              </Link>
            ))}
          </nav>
          <p className="m-0 text-[12.5px] leading-[1.55] text-ink2">
            Have both Canvas and a class website? Start with Canvas, then add the site under Materials. You can add your own files to any course.
          </p>
        </div>
      </div>
    );
  }

  const policyByCourse = new Map(
    (policies ?? []).map((row) => [row.course_id as string, row.mode as string]),
  );
  const readiness = courseReadiness(counts);

  const cards = courses.map((course) => {
    return {
      id: course.id,
      name: course.name,
      meta: [course.code, course.term_name].filter(Boolean).join(" · "),
      readiness: readiness(course.id),
      // Unread modes show no label, not a wrong "Guided".
      modeLabel: policiesError ? null : studyRulesFor(normalizeMode(policyByCourse.get(course.id))).label,
    };
  });

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-[860px] flex-col gap-4 px-5 pt-5 pb-12 sm:gap-[22px] sm:px-9 sm:pt-9">
        <div className="flex flex-wrap items-center gap-3 border-b border-line pb-3 sm:pb-[18px]">
          <h1 className="text-[21px]">My courses</h1>
          <Link
            href="/app/connect"
            className="button-primary ml-auto h-8 rounded-[7px] px-[13px] text-[12.5px]"
          >
            Add a course
          </Link>
        </div>

        {handoff}
        {account && params.canvasHost === undefined && params.canvasCourseId === undefined && (
          <ResumeDraft key={`draft/${account}`} userId={account} courses={cards} />
        )}
        <DueToday {...due} courses={cards} />
        <CourseGrid key={`courses/${user.id}`} courses={cards} userId={account} steps={steps} handoff={Boolean(hint)}
          activity={activity} loadedAt={due.loadedAt} likelyDate={due.likelyDate} />

        <TextPolyaCard />
      </div>
    </div>
  );
}
