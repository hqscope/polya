import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { getAppSupabase, getAuthenticatedAppUser } from "@/lib/auth/session";
import { redirectToLogin } from "@/lib/auth/login-redirect";
import ChatView from "@/components/chat/ChatView";
import { allRows } from "@/lib/all-rows";
import { courseReadiness } from "@/lib/course-readiness";
import { materialStarters, starterQuestion, type StarterFile } from "@/lib/material-starters";
import type { ChatMessage } from "@/components/chat/MessageBubble";
import { isRecordId, materialRoles, FOCUS_TYPES, type MaterialSelection } from "../../../../../supabase/functions/_shared/material-focus.ts";
import { materialNoun } from "@/lib/materials";
import { closeKeySources } from "../../../../../supabase/functions/_shared/closed-sources.ts";
import { canReadMaterial } from "../../../../../supabase/functions/_shared/material-access.ts";
import { imagesFromMeta } from "../../../../../supabase/functions/_shared/chat-images.ts";
import { storedVisuals } from "../../../../../supabase/functions/_shared/visual-turn.ts";
import { buildPracticeSeed } from "../../../../../supabase/functions/_shared/study-seed.ts";
import type { PartResponse, PartResult } from "../../../../../supabase/functions/_shared/study-grade.ts";
import type { PublicPart } from "../../../../../supabase/functions/_shared/study-questions.ts";
import {
  RECENT_CONVERSATION_LIMIT,
  toRecentConversations,
  type ConversationRow,
} from "@/lib/conversations";

// The tab title names the course, not the bare word "Study" — with several
// course tabs open, they'd otherwise be indistinguishable.
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  // Row access rules keep this to the student's own course, and every prefetched link runs it.
  const { data: course } = await (await getAppSupabase())
    .from("polya_courses")
    .select("name")
    .eq("id", id)
    .maybeSingle();
  return { title: course?.name ?? "Study" };
}

export default async function CoursePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const { c, practice, source, unit, answer, start } = await searchParams;
  if (c !== undefined && !isRecordId(c)) redirect(`/app/courses/${id}`);
  const conversationId = isRecordId(c) ? c : undefined;
  const answerId = conversationId && isRecordId(answer) ? answer : undefined;
  const practiceId = isRecordId(practice) ? practice : undefined;
  // Only the blank chat needs a starting point.
  const blank = !conversationId && !practiceId && source === undefined;

  // Reads start alongside the session check. Row access rules, not a filter
  // here, keep every one of them to the signed-in student's own rows.
  const supabase = await getAppSupabase();
  const reading = Promise.all([
    supabase
      .from("polya_courses")
      .select("name, code, term_name")
      .eq("id", id)
      .maybeSingle(),
    supabase
      .from("polya_course_policies")
      .select("mode")
      .eq("course_id", id)
      .maybeSingle(),
    // A fresh visit lists the latest conversations to pick back up. Only ones
    // that got an answer have `last_message_at`.
    conversationId
      ? Promise.resolve({ data: null })
      : supabase
          .from("polya_conversations")
          .select("id, title, last_message_at")
          .eq("course_id", id)
          // Exam coach threads live on their exam's page.
          .is("exam_id", null)
          .not("last_message_at", "is", null)
          .order("last_message_at", { ascending: false })
          .limit(RECENT_CONVERSATION_LIMIT),
    blank
      ? supabase.from("polya_course_source_counts")
          .select("course_id, total, ready, in_progress").eq("course_id", id)
      : null,
    blank
      ? supabase.from("polya_sources")
          .select("id, title, status, content_role, module_name, folder_path, origin, source_kind")
          .eq("course_id", id).eq("status", "ready")
          .order("created_at", { ascending: false }).order("id").limit(60)
      : null,
    conversationId
      ? supabase.from("polya_conversations")
          .select("exam_id")
          .eq("id", conversationId)
          .eq("course_id", id)
          .maybeSingle()
      : null,
    // Each assistant row carries its own sources so [n] citations keep
    // resolving against the right evidence. Not used unless the thread above is theirs.
    conversationId
      ? allRows<ChatMessage & { id: string; sources: unknown; meta: unknown }>((from, to) => supabase.from("polya_messages")
          .select("id, role, content, sources, meta")
          .eq("conversation_id", conversationId)
          .order("created_at", { ascending: true }).order("id")
          .range(from, to))
      : null,
  ]);

  const { user, outage } = await getAuthenticatedAppUser();
  if (outage) {
    throw new Error("auth-outage");
  }
  if (!user) {
    return redirectToLogin();
  }

  const [{ data: course, error: courseError }, { data: policy, error: policyError }, { data: recentRows }, counts, files, thread, history] = await reading;

  // Couldn't load it: the retry notice, not a bounce to the course list.
  // An unread study mode must not fall back to Guided either.
  if (courseError || policyError) {
    throw new Error("course-unavailable");
  }
  if (!course) {
    redirect("/app");
  }

  const mode = (policy?.mode as string) ?? "guided";
  let initialMessages: ChatMessage[] = [];
  if (thread && history) {
    if (thread.error) throw new Error("conversation-unavailable");
    if (!thread.data) redirect(`/app/courses/${id}`);
    if (thread.data.exam_id) redirect(`/app/courses/${id}/study/${thread.data.exam_id}${answerId ? `?answer=${answerId}` : ""}`);
    if (history.error) throw new Error("conversation-unavailable");
    const rows = history.data;
    const shown = await closeKeySources(supabase, mode, rows.map((row) => row.sources));
    initialMessages = rows.map((row, i) => {
      const photos = imagesFromMeta(row.meta).map((path) => ({ path }));
      const visuals = row.role === "assistant" ? storedVisuals(row.meta) : [];
      return {
        id: row.id,
        role: row.role,
        content: row.content,
        visuals: visuals.length > 0 ? visuals : undefined,
        sources: shown[i]!.length > 0 ? shown[i] : undefined,
        photos: photos.length > 0 ? photos : undefined,
      };
    }) as ChatMessage[];
  }

  // "Talk it through" from Study: the practice question (and the student's
  // latest answer to it) goes in the box, for the student to edit and send.
  let initialInput = "";
  if (practiceId && !conversationId) {
    const [{ data: question }, { data: attempt }] = await Promise.all([
      supabase
        .from("polya_practice_questions")
        .select("stem, parts")
        .eq("id", practiceId)
        .eq("course_id", id)
        .maybeSingle(),
      supabase
        .from("polya_practice_attempts")
        .select("responses, results")
        .eq("question_id", practiceId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);
    if (question) {
      const results = (attempt?.results ?? null) as PartResult[] | null;
      initialInput = buildPracticeSeed({
        stem: question.stem as string,
        parts: question.parts as PublicPart[],
        responses: (attempt?.responses ?? null) as PartResponse[] | null,
        correct: results ? results.map((r) => (r.ok ? r.correct : false)) : null,
      });
    }
  }

  let material: MaterialSelection | undefined;
  const wantsMaterial = source !== undefined && !practiceId;
  if (wantsMaterial && isRecordId(source) && (unit === undefined || isRecordId(unit))) {
    const { data: reading } = await supabase.from("polya_sources")
      .select("id, title, status, content_role, module_name, folder_path, origin, source_kind")
      .eq("id", source).eq("course_id", id).eq("user_id", user.id).maybeSingle();
    if (reading && canReadMaterial(reading, mode)) {
      let query = supabase.from("polya_content_units")
        .select("id, page_start").eq("source_id", source).eq("course_id", id).eq("user_id", user.id)
        .in("unit_type", FOCUS_TYPES).in("content_role", materialRoles(mode));
      if (unit) query = query.eq("id", unit);
      const { data: passage } = await query.limit(1).maybeSingle();
      if (passage) {
        material = {
          source_id: source,
          title: reading.title,
          noun: materialNoun(reading),
          ...(unit && { unit_id: unit, page: passage.page_start ?? undefined }),
        };
        if (!conversationId) initialInput = unit
          ? "Help me work through this passage. What should I notice first?"
          : starterQuestion(start, reading as StarterFile, mode);
      }
    }
  }

  const recentConversations = toRecentConversations(
    (recentRows ?? []) as ConversationRow[],
    new Date(),
  );

  return (
    // Keyed by conversation: the chat's state starts from these props, so
    // moving between conversations (or back to a new one) must remount it.
    <ChatView
      key={[user.id, id, conversationId, answerId, practiceId, material?.source_id, material?.unit_id, wantsMaterial].join(":")}
      userId={user.id}
      practiceId={practiceId}
      initialMaterial={material}
      materialUnavailable={wantsMaterial && !material}
      courseId={id}
      courseName={course.name}
      readiness={counts ? courseReadiness(counts)(id) : undefined}
      starters={materialStarters((files?.data ?? []) as StarterFile[], mode)}
      initialPolicyMode={mode}
      initialConversationId={conversationId}
      initialAnswerId={answerId}
      initialMessages={initialMessages}
      recentConversations={recentConversations}
      initialInput={initialInput}
    />
  );
}
