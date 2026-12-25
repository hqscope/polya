import { service } from "./service.ts";
import type { VisualTurn } from "./visual-turn.ts";

/** Records visuals that failed validation in polya_visual_events (no text, codes only). */
export async function logVisualFailures(
  surface: "coach" | "tutor",
  args: { userId: string; conversationId: string },
  messageId: string | null,
  model: string,
  turn: VisualTurn,
): Promise<void> {
  if (turn.failures.length === 0) return;
  const { error } = await service.from("polya_visual_events").insert(
    turn.failures.map((failure) => ({
      user_id: args.userId,
      conversation_id: args.conversationId,
      message_id: messageId,
      surface,
      visual_index: Math.min(failure.index, 9),
      kind: failure.kind,
      model,
      event: "validation_error",
      error_code: failure.code,
    })),
  );
  if (error) console.error(`[polya-${surface}] visual event log failed:`, error.message);
}
