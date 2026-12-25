import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { getAuthenticatedAppUser } from "@/lib/auth/session";
import { redirectToLogin } from "@/lib/auth/login-redirect";
import CourseHeader from "@/components/course/CourseHeader";
import UsageRecord from "@/components/record/UsageRecord";
import { allRows } from "@/lib/all-rows";
import { loadUsageRecord } from "@/lib/load-usage-record";
import { withoutReplies } from "@/lib/usage-record";
import { isRecordId } from "../../../../../../supabase/functions/_shared/material-focus.ts";

export const metadata: Metadata = { title: "How I used Polya" };

export default async function UsagePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { user, supabase, outage } = await getAuthenticatedAppUser();
  if (outage) throw new Error("auth-outage");
  if (!user) return redirectToLogin();
  const { id } = await params;
  const { c } = await searchParams;
  if (c !== undefined && !isRecordId(c)) redirect(`/app/courses/${id}/usage`);

  const [{ data: course, error }, record, files] = await Promise.all([
    supabase.from("polya_courses").select("name, code").eq("user_id", user.id).eq("id", id).maybeSingle(),
    loadUsageRecord(supabase, user.id, id, c),
    c ? null : allRows<{ id: string; title: string }>((from, to) => supabase.from("polya_sources").select("id, title")
      .eq("user_id", user.id).eq("course_id", id).order("id").range(from, to)),
  ]);
  if (error || files?.error) throw new Error("usage-unavailable");
  if (!course) redirect("/app");

  return (
    <div className="flex h-full min-h-0 flex-col print:block print:h-auto">
      <div className="print:hidden">
        <CourseHeader courseId={id} courseName={course.name} />
      </div>
      <UsageRecord
        key={`${user.id}:${id}:${c}`}
        userId={user.id}
        courseId={id}
        courseName={[course.code, course.name].filter(Boolean).join(" · ")}
        files={files?.data ?? []}
        conversationId={c}
        conversations={withoutReplies(record.conversations)}
        practice={record.practice}
      />
    </div>
  );
}
