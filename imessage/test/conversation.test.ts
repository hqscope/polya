import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { RouteHandlerArgs } from "eve/channels";

import { endConversation, withConversations } from "../agent/lib/conversation.ts";

/** One webhook whose handler ends the thread's conversation after the response, as the channel does. */
function webhook(reset: () => Promise<unknown>) {
  const from = (threadId: string) => ({ reset: async () => { ended.push(threadId); return reset(); } });
  const ended: string[] = [];
  const pending: Promise<unknown>[] = [];
  const channel = withConversations({
    routes: [{
      method: "POST" as const,
      path: "/hook",
      handler: async (request: Request, _args: RouteHandlerArgs) => {
        const threadId = await request.text();
        pending.push(Promise.resolve().then(() => endConversation(threadId)));
        return new Response();
      },
    }],
  });
  const post = async (threadId: string) => {
    await channel.routes[0]!.handler(new Request("https://polya.test/hook", { method: "POST", body: threadId }), { from } as unknown as RouteHandlerArgs);
  };
  return { ended, pending, post };
}

describe("a number's conversation", () => {
  it("ends the thread the message came in on", async () => {
    const hook = webhook(async () => ({ status: "reset" }));
    await Promise.all([hook.post("any;-;+15550100001"), hook.post("any;-;+15550100002")]);
    await Promise.all(hook.pending);
    assert.deepEqual(hook.ended.sort(), ["any;-;+15550100001", "any;-;+15550100002"]);
  });

  it("fails when the old conversation can't be ended, so nobody else's is used", async () => {
    const hook = webhook(async () => { throw new Error("down"); });
    await hook.post("any;-;+15550100001");
    await assert.rejects(hook.pending[0]!, /down/);
    await assert.rejects(endConversation("any;-;+15550100001"), /outside a webhook/);
  });
});
