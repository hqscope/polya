import type { VisualKind } from "../../supabase/functions/_shared/visuals.ts";

export type VisualSurface = "tutor" | "coach" | "study";

/** Where a visual sits, for polya_visual_events. */
export interface VisualRef {
  surface: VisualSurface;
  conversationId: string | null;
  messageId: string | null;
  index: number;
  kind: VisualKind;
}

export type VisualEvent =
  | { event: "shown" }
  | { event: "interacted" }
  | { event: "quiz_answered"; itemIndex: number; correct: boolean }
  | { event: "render_error"; errorCode: string }
  | { event: "feedback"; thumbs: 1 | -1 };

/**
 * Records how a student used a visual. Not awaited by the UI: a failure is
 * reported to the console and never interrupts the student.
 */
export function logVisualEvent(ref: VisualRef, event: VisualEvent): void {
  void import("@/lib/supabase/browser").then(async ({ createBrowserSupabaseClient }) => {
    const supabase = createBrowserSupabaseClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    const { error } = await supabase.from("polya_visual_events").insert({
      user_id: user.id,
      conversation_id: ref.conversationId,
      message_id: ref.messageId,
      surface: ref.surface,
      visual_index: Math.min(ref.index, 9),
      kind: ref.kind,
      event: event.event,
      item_index: event.event === "quiz_answered" ? Math.min(event.itemIndex, 9) : null,
      correct: event.event === "quiz_answered" ? event.correct : null,
      error_code: event.event === "render_error" ? event.errorCode : null,
      thumbs: event.event === "feedback" ? event.thumbs : null,
    });
    if (error) console.warn("[visuals] event not recorded:", error.message);
  }).catch((error: unknown) => console.warn("[visuals] event not recorded:", error));
}
