import { asPlan, type StudyPlan } from "./coach-blocks.ts";
import { HttpError } from "./auth-user.ts";
import { service } from "./service.ts";

const TRIES = 6;

/**
 * Changes an exam's study plan, starting again from the saved one whenever
 * another device or the coach saved in between, so neither change is lost.
 */
export async function changePlan(
  userId: string,
  examId: string,
  change: (saved: StudyPlan | null) => StudyPlan,
  stamp: { plan_updated_at?: string } = {},
): Promise<StudyPlan> {
  for (let i = 0; i < TRIES; i++) {
    const { data, error } = await service.from("polya_exams")
      .select("plan, updated_at").eq("id", examId).eq("user_id", userId).maybeSingle();
    if (error) throw error;
    if (!data) throw new HttpError("That exam isn't available.", 404);
    const plan = change(asPlan(data.plan));
    const { data: saved, error: saveError } = await service.from("polya_exams")
      .update({ plan, ...stamp }).eq("id", examId).eq("user_id", userId).eq("updated_at", data.updated_at).select("id");
    if (saveError) throw saveError;
    if (saved.length > 0) return plan;
  }
  throw new HttpError("Your plan is being changed somewhere else. Try again.", 409);
}
