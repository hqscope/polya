import Link from "next/link";
import { redirect } from "next/navigation";

import { getAuthenticatedAppUser } from "@/lib/auth/session";
import { redirectToLogin } from "@/lib/auth/login-redirect";
import { courseMaterials } from "@/lib/material-data";
import { initialMaterialStatus } from "@/lib/course-readiness";
import { isCanvasCourse } from "@/lib/course-setup";
import { canReadMaterial, waitTime } from "@/lib/materials";
import { unreadAdvice } from "@/lib/unread-advice";
import { isRecordId } from "../../../../../../supabase/functions/_shared/material-focus.ts";
import { replacedId } from "../../../../../../supabase/functions/_shared/file-replacement.ts";
import MaterialLibrary from "@/components/materials/MaterialLibrary";
import UnreadFiles from "@/components/materials/UnreadFiles";
import PolicyPanel from "@/components/policy/PolicyPanel";
import RefreshMaterials from "@/components/import/RefreshMaterials";
import MaterialUpload from "@/components/import/MaterialUpload";
import CourseSiteImport from "@/components/import/CourseSiteImport";
import CourseHeader from "@/components/course/CourseHeader";

export const metadata = { title: "Materials" };

export default async function MaterialsPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { user, supabase, outage } = await getAuthenticatedAppUser();
  if (outage) {
    throw new Error("auth-outage");
  }
  if (!user) {
    return redirectToLogin();
  }
  const { id } = await params;

  const [
    { data: course, error: courseError },
    rows,
    { data: policy, error: policyError },
    { data: checks },
  ] = await Promise.all([
    supabase
      .from("polya_courses")
      .select("name, canvas_course_id, connection_id, site_url")
      .eq("user_id", user.id)
      .eq("id", id)
      .maybeSingle(),
    courseMaterials(supabase, user.id, id),
    supabase
      .from("polya_course_policies")
      .select("mode, instructor_note")
      .eq("course_id", id)
      .maybeSingle(),
    supabase
      .from("polya_mastery_checks")
      .select("id, concept, verdict, status, created_at")
      .eq("course_id", id)
      .order("created_at", { ascending: false })
      .limit(20),
  ]);

  // A failed load shows the retry notice, not an empty or missing course.
  // An unread study mode would show as Guided, and saving would then replace
  // the student's real mode and note.
  if (courseError || policyError) throw new Error("materials-unavailable");
  if (!course) redirect("/app");

  const sources = rows.map(({ error, canvas_id, next_attempt_at, ...source }) => ({
    ...source, wait: waitTime({ status: source.status, next_attempt_at }), replaces: replacedId({ origin: source.origin, canvas_id }), unread: unreadAdvice({ ...source, error }),
  }));
  const canvasCourseId = String(course.canvas_course_id ?? "");
  const fromCanvas = isCanvasCourse(canvasCourseId);
  const ownFiles = canvasCourseId.startsWith("files:");

  const total = sources.length;
  const ready = sources.filter((s) => s.status === "ready").length;
  const mode = policy?.mode ?? "guided";
  const askable = sources.filter((s) => canReadMaterial(s, mode)).map((s) => s.id);
  const { status, open, unit } = await searchParams;
  const initialOpen = isRecordId(open) ? { sourceId: open, unitId: isRecordId(unit) ? unit : undefined } : undefined;
  const initialStatus = initialMaterialStatus(status);
  const completedChecks = (checks ?? []).filter((c) => c.status === "completed");
  const passedChecks = completedChecks.filter((c) => c.verdict === "pass").length;
  const verdictLabel: Record<string, string> = {
    pass: "Got it",
    partial: "Close",
    fail: "Not yet",
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <CourseHeader courseId={id} courseName={course.name} policyMode={mode} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-[720px] flex-col gap-6 px-4 pt-7 pb-14 sm:px-8 sm:pt-9">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-col gap-1.5">
              <h2 className="text-[22px]">Materials</h2>
              {total > 0 ? (
                <p className="m-0 text-[13px] text-ink2">
                  {ready < total ? `${ready} of ` : ""}{total} file{total === 1 ? "" : "s"}{ready < total ? " ready" : ""}
                </p>
              ) : null}
            </div>
            {ownFiles ? null : <a href="#add-materials" className="button-secondary">Add materials</a>}
          </div>

          {ownFiles ? (
            <section id="add-materials" className="flex scroll-mt-5 flex-col gap-3">
              <MaterialUpload courseId={id} files={sources} askable={askable} />
              {total === 0 ? (
                <p className="m-0 text-[13px] leading-[1.65] text-ink2">
                  Stuck on one problem?{" "}
                  <Link href={`/app/courses/${id}`} className="font-semibold text-accent-ink underline">Send a photo of it in Chat</Link>
                  {" "}and add your files later.
                </p>
              ) : null}
            </section>
          ) : null}

          {ownFiles && total === 0 ? null : <MaterialLibrary key={[user.id, id, initialStatus, initialOpen?.sourceId, initialOpen?.unitId].join(":")} userId={user.id} courseId={id} canvasCourseId={canvasCourseId}
            sources={sources} mode={mode} initialStatus={initialStatus} initialOpen={initialOpen} />}

          {fromCanvas && course.connection_id ? <UnreadFiles courseId={id} /> : null}

          <section id={ownFiles ? undefined : "add-materials"} className="flex scroll-mt-5 flex-col gap-5 border-t border-line pt-6">
            {ownFiles ? null : (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-[17px]">Add materials</h2>
                {fromCanvas ? (
                  <RefreshMaterials
                    canvasCourseId={canvasCourseId}
                    connectionId={(course.connection_id as string | null) ?? null}
                  />
                ) : null}
              </div>
            )}
            {ownFiles ? null : <MaterialUpload courseId={id} files={sources} askable={askable} />}
            <CourseSiteImport courseId={id} siteUrl={(course.site_url as string | null) ?? null} />
          </section>

          <PolicyPanel courseId={id} initialMode={mode} initialNote={policy?.instructor_note ?? null} />

          {completedChecks.length > 0 ? (
            <section className="flex flex-col gap-2.5 border-t border-line pt-6">
              <div className="flex items-baseline gap-2.5">
                <span className="text-[10.5px] font-bold uppercase tracking-[0.1em] text-ink3">
                  Check-yourself record
                </span>
                <span className="text-[11.5px] text-ink3">
                  {passedChecks} of {completedChecks.length} solved on your own
                </span>
              </div>
              <div className="flex flex-col rounded-[9px] border border-line-soft bg-rail px-3.5 py-0.5">
                {completedChecks.map((check) => (
                  <div
                    key={check.id}
                    className="flex items-center justify-between gap-3.5 border-b border-line-soft py-[9px] last:border-b-0"
                  >
                    <span className="truncate text-[13px]">{check.concept}</span>
                    <span
                      className={`shrink-0 text-[11px] font-semibold ${
                        check.verdict === "pass" ? "text-accent-ink" : "text-amber"
                      }`}
                    >
                      {verdictLabel[check.verdict ?? ""] ?? "—"}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}
