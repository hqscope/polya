import Link from "next/link";
import { setupMethod } from "@/lib/course-setup";
import { getAuthenticatedAppUser } from "@/lib/auth/session";
import { redirectToLogin } from "@/lib/auth/login-redirect";
import { courseHint } from "@/lib/course-handoff";
import ConnectFlow from "@/components/import/ConnectFlow";
import FilesCourseStart from "@/components/import/FilesCourseStart";
import CourseSiteImport from "@/components/import/CourseSiteImport";
import type { SiteCourseOption } from "@/lib/course-site-match";

export const metadata = { title: "Add a course" };

export default async function ConnectPage({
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

  const params = await searchParams;
  const hint = courseHint(params);
  const method = setupMethod(params.method, hint);
  const canvasOnly = Boolean(hint) || method === "canvas" || method === "extension";

  // Offered in the website form so a class's website joins its Canvas course.
  const { data: courseRows, error } = await supabase
    .from("polya_courses")
    .select("id, name, code, canvas_course_id, connection_id, import_status")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false });
  if (error) throw new Error("courses-unavailable");
  const library = (courseRows ?? []).map(({ id, canvas_course_id, connection_id, import_status }) => ({
    id, canvas_course_id, connection_id, import_status,
  }));
  const courses: SiteCourseOption[] = (courseRows ?? []).map((row) => ({
    id: row.id as string,
    name: row.name as string,
    code: (row.code as string | null) ?? null,
  }));

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-[560px] flex-col gap-6 px-5 pt-10 pb-14 sm:px-8">
        <div className="flex flex-col gap-1.5 border-b border-line pb-[18px]">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h1 className="text-[21px]">Add a course</h1>
            <Link href="/app" className="text-[12.5px] font-medium text-ink2 underline-offset-2 hover:underline">
              {courses.length ? "My courses" : "Back to welcome"}
            </Link>
          </div>
          {method === "website" || method === "files" ? (
            <p className="m-0 text-[13px] leading-[1.65] text-ink2">
              Already using Canvas? <Link href="/app/connect?method=canvas" className="font-semibold text-accent-ink underline">Connect Canvas instead</Link>
            </p>
          ) : canvasOnly ? (
            <p className="m-0 text-[13px] leading-[1.65] text-ink2">
              Not on Canvas?{" "}
              <Link href="/app/connect?method=website" className="font-semibold text-accent-ink underline">Add a course website</Link>
              {" "}or <Link href="/app/connect?method=files" className="font-semibold text-accent-ink underline">upload your own files</Link>.
            </p>
          ) : (
            <p className="m-0 text-[13px] leading-[1.65] text-ink2">
              Bring in readings, slides and assignments from Canvas or{" "}
              <Link href="/app/connect?method=website" className="font-semibold text-accent-ink underline">add a course website</Link>.
              No Canvas? <Link href="/app/connect?method=files" className="font-semibold text-accent-ink underline">Upload your own files</Link>.
            </p>
          )}
        </div>

        {method === "files" ? <FilesCourseStart hasCourses={courses.length > 0} /> : null}

        {method !== "website" && method !== "files" ? (
          <ConnectFlow
            key={hint ? `${hint.canvasHost}/${hint.canvasCourseId}` : method ?? "new"}
            hint={hint}
            method={method}
            library={library}
            userId={user.id}
          />
        ) : null}

        {method !== "files" && !canvasOnly ? (
          <div id="course-website" className={method === "website" ? "" : "scroll-mt-6 border-t border-line pt-6"}>
            <CourseSiteImport courses={courses} />
          </div>
        ) : null}
      </div>
    </div>
  );
}
