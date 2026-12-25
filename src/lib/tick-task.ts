import { invokeFunction } from "@/lib/functions";
import { saveTick } from "@/lib/in-order";

/** Ticks a plan task. Each tick saves the whole plan, so two at once for one exam would lose one. */
export function tickTask(examId: string, itemId: string, done: boolean, show: (done: boolean) => void) {
  return saveTick({
    list: examId, task: itemId, done, show,
    save: () => invokeFunction("polya-study", { action: "toggle_plan_item", exam_id: examId, item_id: itemId, done }),
  });
}
