// While a source is read again both versions are saved. Search shows the old one
// until it is gone, and never hides the only copy.
import { assertEquals } from "jsr:@std/assert@1";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { hideStaged, STAGED } from "../_shared/staged-passages.ts";

function search(source: { chunks_embedded: number; old: boolean; canvas_id?: string } | "down") {
  let requests = 0;
  const db = createClient("http://backend.test", "key", {
    auth: { persistSession: false },
    global: {
      fetch: (input) => {
        requests++;
        const url = new URL(String(input));
        if (source === "down") return Promise.resolve(Response.json({ message: "down" }, { status: 500 }));
        const found = url.pathname.endsWith("polya_sources")
          ? url.searchParams.get("chunks_embedded") === `gte.${STAGED}` && source.chunks_embedded >= STAGED
          : url.searchParams.get("ordinal") === `lt.${STAGED}` && source.old;
        return Promise.resolve(Response.json(found ? [{ id: "s", origin: "upload_file", canvas_id: source.canvas_id ?? null }] : []));
      },
    },
  });
  const hits = [{ source_id: "s", ordinal: 3 }, { source_id: "s", ordinal: STAGED + 3 }, { source_id: "other", ordinal: 1 }];
  return { run: async () => (await hideStaged(db, hits)).map((hit) => hit.ordinal), none: () => hideStaged(db, [hits[0]!]), count: () => requests };
}

Deno.test("search leaves out a replacement that isn't in place yet", async () => {
  assertEquals(await search({ chunks_embedded: STAGED + 5, old: true }).run(), [3, 1]);
});

Deno.test("search leaves out a new copy of a file until it takes the file's place", async () => {
  const canvas_id = "replaces:00000000-0000-4000-8000-0000000000e1";
  assertEquals(await search({ chunks_embedded: STAGED + 5, old: false, canvas_id }).run(), [3, 1]);
});

Deno.test("search keeps staged passages once they are the only copy, or when it can't tell", async () => {
  const all = [3, STAGED + 3, 1];
  assertEquals(await search({ chunks_embedded: STAGED + 5, old: false }).run(), all, "old ones just removed");
  assertEquals(await search({ chunks_embedded: 5, old: true }).run(), all, "being renumbered");
  assertEquals(await search("down").run(), all);
});

Deno.test("an ordinary search makes no extra requests", async () => {
  const ordinary = search({ chunks_embedded: 5, old: true });
  await ordinary.none();
  assertEquals(ordinary.count(), 0);
});
