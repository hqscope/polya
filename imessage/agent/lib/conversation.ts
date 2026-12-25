// eve keeps one conversation per iMessage thread, whoever the number is connected to. A number that
// moves to another student needs a new one, or the model would read the last student's. onMessage
// isn't given eve's handle on the thread, so the webhook route keeps it for the length of a request.
import { AsyncLocalStorage } from "node:async_hooks";

import type { Channel, RouteHandlerArgs } from "eve/channels";

const threads = new AsyncLocalStorage<RouteHandlerArgs["from"]>();

export function withConversations<T extends Pick<Channel<any, any>, "routes">>(channel: T): T {
  return {
    ...channel,
    routes: channel.routes.map((route) =>
      route.transport === "websocket"
        ? route
        : { ...route, handler: (request: Request, args: RouteHandlerArgs) => threads.run(args.from, () => route.handler(request, args)) },
    ),
  };
}

/** Ends whatever conversation this thread holds. The next message starts one with no memory of it. */
export async function endConversation(threadId: string): Promise<void> {
  const from = threads.getStore();
  if (!from) throw new Error("endConversation was called outside a webhook");
  await from(threadId).reset({ reason: "This number was connected to a Polya account" });
}
