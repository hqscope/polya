import Link from "next/link";
import { ChevronRight, Globe2, GraduationCap, Puzzle } from "lucide-react";

import { getAuthenticatedAppUser } from "@/lib/auth/session";
import { redirectToLogin } from "@/lib/auth/login-redirect";
import CourseHandoff from "@/components/app/CourseHandoff";
import { courseHint } from "@/lib/course-handoff";
import CourseCard from "@/components/app/CourseCard";
import TextPolyaCard from "@/components/TextPolya";

const firstCourseOptions = [
  { method: "canvas", title: "Connect Canvas", Icon: GraduationCap,
    detail: "Use a saved school or a Canvas access token, then pick your classes." },
  { method: "extension", title: "Use the Scope extension", Icon: Puzzle,
    detail: "Bring in a course from a Canvas tab in your desktop browser." },
  { method: "website", title: "Add a course website", Icon: Globe2,
    detail: "Start with a public class page that links to readings or slides." },
];

const POLICY_LABELS: Record<string, string> = {
  open: "Open",
  guided: "Guided",
  practice: "Practice",
  review: "Review",
};

export default async function AppHomePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { user, supabase, outage } = await getAuthenticatedAppUser();
  if (outage) {
    throw new Error("auth-outage");
  }
  if (!user) {
    return redirectToLogin();
  }

  // Source counts come pre-aggregated, one row per course
  // (`polya_course_source_counts`, security_invoker), not every source row.
  const [{ data: courses, error: coursesError }, { data: policies }, { data: counts }] =
    await Promise.all([
      supabase
        .from("polya_courses")
        .select("id, name, code, term_name, canvas_course_id, connection_id")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false }),
      supabase.from("polya_course_policies").select("course_id, mode"),
      supabase.from("polya_course_source_counts").select("course_id, total, ready, in_progress"),
    ]);

  // A failed load isn't an empty library: show the retry notice
  // (`app/app/error.tsx`), not "Bring in your first course".
  if (coursesError) {
    throw new Error("courses-unavailable");
  }

  const hint = courseHint(await searchParams);
  const match = hint && courses?.find((course) => course.canvas_course_id === hint.canvasCourseId);
  const handoff = hint ? (
    <CourseHandoff
      key={`${hint.canvasHost}/${hint.canvasCourseId}/${match?.connection_id}`}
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
              Once your materials are ready, you can ask about a reading, trace an answer to its source or try a practice question.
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
            Have both Canvas and a class website? Start with Canvas, then add the site under Materials.
          </p>
        </div>
      </div>
    );
  }

  const policyByCourse = new Map(
    (policies ?? []).map((row) => [row.course_id as string, row.mode as string]),
  );
  const statsByCourse = new Map(
    (counts ?? []).map((row) => [
      row.course_id as string,
      {
        ready: Number(row.ready) || 0,
        total: Number(row.total) || 0,
        importing: Number(row.in_progress) > 0,
      },
    ]),
  );

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-[860px] flex-col gap-[22px] px-5 pt-9 pb-12 sm:px-9">
        <div className="flex flex-wrap items-end gap-3 border-b border-line pb-[18px]">
          <div className="flex flex-col gap-1">
            <h1 className="text-[21px]">Your courses</h1>
            <p className="m-0 text-[13px] text-ink2">
              Pick up where you left off.
            </p>
          </div>
          <Link
            href="/app/connect"
            className="button-primary ml-auto h-8 rounded-[7px] px-[13px] text-[12.5px]"
          >
            Add a course
          </Link>
        </div>

        {handoff}
        <div className="grid gap-3.5 sm:grid-cols-2">
          {courses.map((course) => {
            const stats = statsByCourse.get(course.id);
            const mode = policyByCourse.get(course.id) ?? "guided";
            const importing = stats?.importing ?? false;
            const meta =
              [course.code, course.term_name].filter(Boolean).join(" · ") ||
              "Course";

            return (
              <CourseCard
                key={course.id}
                course={{
                  id: course.id,
                  name: course.name,
                  meta,
                  importing,
                  modeLabel: POLICY_LABELS[mode] ?? "Guided",
                  readyCount: stats?.ready ?? 0,
                  totalCount: stats?.total ?? 0,
                }}
              />
            );
          })}

          <Link
            href="/app/connect"
            className="flex min-h-[120px] flex-col items-center justify-center gap-[5px] rounded-[10px] border border-dashed border-line p-5 text-ink3 hover:border-ink3 hover:text-ink"
          >
            <span className="text-[17px] leading-none font-medium">+</span>
            <span className="text-[12.5px] font-semibold">
              Add another course
            </span>
          </Link>
        </div>

        <TextPolyaCard />
      </div>
    </div>
  );
}
