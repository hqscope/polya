// Re-reading a source (a refresh, or "Try again") keeps its old passages until
// the new ones are saved, whatever step the worker dies at. The real handler
// runs against a small in-memory database; the crash tests kill the worker
// after every write in turn and let the next claim finish the job.
//
// Run: deno test --allow-env --allow-read --no-check supabase/functions/polya-import/
import { assert, assertEquals } from "jsr:@std/assert@1";
import { PDFDocument, StandardFonts } from "https://esm.sh/pdf-lib@1.17.1";
import { authRoute, jsonResponse, loadHandler, postJson, rpcName, setBackend, TEST_USER_ID } from "../_shared/test-serve.ts";
import { encryptToken } from "../_shared/token-crypto.ts";

// ocr.ts reads the key when it loads.
Deno.env.set("ANTHROPIC_API_KEY", "test-key");
const KEY = btoa("k".repeat(32));
Deno.env.set("POLYA_TOKEN_KEY", KEY);
const CIPHERTEXT = await encryptToken("test-token", KEY);
const handler = await loadHandler(new URL("./index.ts", import.meta.url).href);
const COURSE_ID = "00000000-0000-4000-8000-0000000000c1";
const SOURCE_ID = "00000000-0000-4000-8000-0000000000e1";

type Row = Record<string, unknown>;

/** PostgREST filters, as far as the import uses them. */
function matches(row: Row, params: URLSearchParams): boolean {
  for (const [column, filter] of params) {
    if (["select", "order", "limit", "offset", "columns", "on_conflict"].includes(column)) continue;
    if (column === "or") continue; // only the sibling gate, which never matches here
    const [, not, op, raw] = filter.match(/^(not\.)?(\w+)\.(.*)$/s) ?? [];
    const value = row[column] ?? null;
    const hit = op === "eq" ? String(value) === raw
      : op === "neq" ? String(value) !== raw
      : op === "is" ? String(value) === raw
      : op === "lt" ? Number(value) < Number(raw)
      : op === "gte" ? Number(value) >= Number(raw)
      : op === "in" ? raw!.slice(1, -1).split(",").map((v) => v.replace(/^"|"$/g, "")).includes(String(value))
      : (() => { throw new Error(`filter ${column}=${filter}`); })();
    if (hit === Boolean(not)) return false;
  }
  return true;
}

class Killed extends Error {}

class World {
  tables: Record<string, Row[]> = { polya_sources: [], polya_content_units: [], polya_procedures: [], polya_procedure_steps: [] };
  file: Uint8Array | null = null; // what storage holds
  remote: () => Response = () => new Response("", { status: 404 }); // Canvas
  photoText = "";
  writes = 0;
  killAfter = Infinity;
  beforeWrite: (table: string, method: string) => void = () => {};
  private ids = 0;

  constructor(source: Row, old: string[]) {
    this.tables.polya_sources!.push({
      id: SOURCE_ID, user_id: TEST_USER_ID, course_id: COURSE_ID, origin: "canvas_file", source_kind: "pdf",
      canvas_id: "7", title: "Notes", canvas_url: null, storage_path: null, content_role: "material", page_count: 0,
      pages_parsed: 0, chunks_embedded: old.length, attempts: 0, status: "queued", content_sha256: "old",
      needs_refresh: true, claimed_at: null, next_attempt_at: null, ...source,
    });
    if (old.length > 0) {
      this.tables.polya_procedures!.push({ id: "old-procedure", source_id: SOURCE_ID, title: "Old" });
    }
    old.forEach((content, ordinal) =>
      this.tables.polya_content_units!.push({
        id: `old-${ordinal}`, user_id: TEST_USER_ID, course_id: COURSE_ID, source_id: SOURCE_ID, ordinal, content,
        unit_type: "chunk", procedure_id: null,
      })
    );
  }

  get source() {
    return this.tables.polya_sources![0]!;
  }
  get units() {
    return [...this.tables.polya_content_units!].sort((a, b) => Number(a.ordinal) - Number(b.ordinal));
  }
  texts() {
    return this.units.map((u) => String(u.content));
  }

  private write(table: string, method: string) {
    if (this.writes >= this.killAfter) throw new Killed();
    this.beforeWrite(table, method);
    this.writes++;
  }

  async route(url: URL, request: Request): Promise<Response | null> {
    const auth = authRoute(url, request);
    if (auth) return auth;
    if (this.writes >= this.killAfter) throw new Killed(); // a dead worker does nothing more
    const rpc = rpcName(url);
    if (rpc === "polya_claim_import_work") {
      const s = this.source;
      if (!["queued", "fetching", "parsing", "embedding"].includes(String(s.status)) || s.next_attempt_at) return jsonResponse([]);
      if (s.claimed_at) s.attempts = Number(s.attempts) + 1;
      s.claimed_at = new Date(Date.now() - 1000 + ++this.ids).toISOString();
      return jsonResponse([{ ...s }]);
    }
    if (rpc === "claim_ai_budget") return jsonResponse("allow");
    if (rpc === "increment_usage_daily") return jsonResponse(1);
    if (rpc === "storage_upload_check") return jsonResponse({ allowed: true, used_bytes: 0, quota_bytes: 1 });
    if (rpc) return jsonResponse(true);
    if (url.hostname === "api.anthropic.com") {
      return jsonResponse({ content: [{ type: "text", text: this.photoText }], stop_reason: "end_turn", usage: {} });
    }
    if (url.hostname === "canvas.school.edu") return this.remote();
    if (url.pathname.startsWith("/storage/v1/object")) {
      if (request.method === "GET") return this.file ? new Response(this.file.slice()) : jsonResponse({}, 404);
      this.write("storage", request.method);
      this.file = new Uint8Array(await request.arrayBuffer());
      return jsonResponse({ Key: "stored" });
    }
    if (url.pathname === "/functions/v1/polya-import") return jsonResponse({ ok: true }, 202);

    const table = url.pathname.replace("/rest/v1/", "");
    if (table === "polya_courses") {
      if (request.method !== "GET") return jsonResponse([]);
      return jsonResponse([{ id: COURSE_ID, connection_id: null, canvas_course_id: "9" }]);
    }
    if (table === "canvas_connections") {
      return jsonResponse([{ id: "conn", base_url: "https://canvas.school.edu", status: "active", access_token_ciphertext: CIPHERTEXT }]);
    }
    const rows = this.tables[table];
    if (!rows) return jsonResponse(table.includes("audit") ? [{ id: 1 }] : []);
    const single = (request.headers.get("accept") ?? "").includes("vnd.pgrst.object");
    const hits = rows.filter((row) => matches(row, url.searchParams));
    if (request.method === "HEAD") return new Response(null, { headers: { "content-range": `*/${hits.length}` } });
    if (request.method === "GET") {
      const order = url.searchParams.get("order")?.split(".")[0];
      if (order) hits.sort((a, b) => (a[order]! < b[order]! ? -1 : 1));
      const offset = Number(url.searchParams.get("offset") ?? 0);
      return jsonResponse(hits.slice(offset, offset + Number(url.searchParams.get("limit") ?? 1000)));
    }
    this.write(table, request.method);
    if (request.method === "DELETE") {
      this.tables[table] = rows.filter((row) => !hits.includes(row));
      return jsonResponse([]);
    }
    const body = await request.json();
    if (request.method === "PATCH") {
      for (const row of rows.filter((r) => hits.includes(r))) Object.assign(row, body);
      return jsonResponse(hits);
    }
    // POST: insert or upsert, atomic like one SQL statement.
    const next = rows.map((row) => ({ ...row }));
    const conflict = url.searchParams.get("on_conflict")?.split(",");
    const made: Row[] = [];
    for (const item of (Array.isArray(body) ? body : [body]) as Row[]) {
      const same = conflict && next.find((row) => conflict.every((c) => row[c] === item[c]));
      if (same) {
        if (!(request.headers.get("prefer") ?? "").includes("ignore-duplicates")) Object.assign(same, item);
        continue;
      }
      const row = { id: `new-${++this.ids}`, ...item };
      next.push(row);
      made.push(row);
    }
    if (table === "polya_content_units") {
      const keys = next.map((row) => `${row.source_id}:${row.ordinal}`);
      if (new Set(keys).size !== keys.length) return jsonResponse({ code: "23505", message: "duplicate ordinal" }, 409);
    }
    this.tables[table] = next;
    return jsonResponse(single ? made[0] : made, 201);
  }

  /** One claim and one step, like one worker cycle. */
  async step(): Promise<void> {
    setBackend((url, request) => this.route(url, request));
    const response = await handler(
      postJson("http://polya.test/functions/v1/polya-import", { action: "process", course_id: COURSE_ID }),
    );
    await response.body?.cancel();
  }
  async run(check: () => void = () => {}): Promise<void> {
    for (let i = 0; i < 12 && !["ready", "failed", "needs_ocr", "skipped"].includes(String(this.source.status)); i++) {
      await this.step();
      check();
    }
  }
  async tryAgain(): Promise<void> {
    setBackend((url, request) => this.route(url, request));
    const response = await handler(
      postJson("http://polya.test/functions/v1/polya-import", { action: "retry_failed", course_id: COURSE_ID }),
    );
    assertEquals(response.status, 200);
    await response.body?.cancel();
  }
}

async function pdf(pages: number, word: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let p = 1; p <= pages; p++) {
    const page = doc.addPage();
    for (let line = 0; line < 12; line++) {
      page.drawText(`${word} page ${p} line ${line}: the enzyme lowers the activation energy.`, { x: 40, y: 740 - line * 16, size: 10, font });
    }
    if (p === pages) {
      ["1. Compute the mean of the sample.", "2. Subtract the mean from each value.", "3. Square the residuals."].forEach((text, i) =>
        page.drawText(text, { x: 40, y: 500 - i * 16, size: 10, font })
      );
    }
  }
  return await doc.save();
}
const asFile = (bytes: Uint8Array) => () => new Response(bytes.slice(), { headers: { "content-type": "application/pdf" } });

const OLD = ["old one", "old two", "old three"];
const NEW_PDF = await pdf(12, "Fresh");
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]);
const FRESH_TEXT = "Fresh notes on enzymes and how they lower the activation energy of a reaction.";
const TRANSCRIPT = `WEBVTT\n\n00:01.000 --> 00:09.000\n${FRESH_TEXT}\n`;

// Enough for more than one batch of passages.
const SLIDES = Array.from({ length: 130 }, (_, i) => ({ label: `Slide ${i + 1}`, text: `Slide ${i + 1}. ${FRESH_TEXT}` }));

interface Kind { name: string; make: (old: string[]) => World }
const KINDS: Kind[] = [
  {
    name: "a PDF",
    make: (old) => {
      const world = new World({ canvas_url: "https://canvas.school.edu/files/7", storage_path: `${TEST_USER_ID}/old.pdf` }, old);
      world.remote = asFile(NEW_PDF);
      return world;
    },
  },
  {
    name: "a photo",
    make: (old) => {
      const world = new World({ origin: "upload_file", source_kind: "image", storage_path: `${TEST_USER_ID}/a.jpg` }, old);
      world.file = JPEG;
      world.photoText = FRESH_TEXT;
      return world;
    },
  },
  {
    name: "a page",
    make: (old) => {
      const world = new World({ origin: "canvas_page", source_kind: "html" }, old);
      world.remote = () => jsonResponse({ url: "7", title: "Notes", body: `<p>${FRESH_TEXT}</p>` });
      return world;
    },
  },
  {
    name: "a transcript",
    make: (old) => {
      const world = new World({ origin: "upload_transcript", source_kind: "transcript_vtt", storage_path: `${TEST_USER_ID}/a.vtt` }, old);
      world.file = new TextEncoder().encode(TRANSCRIPT);
      return world;
    },
  },
  {
    name: "a long slide deck",
    make: (old) => {
      const world = new World({ origin: "upload_file", source_kind: "transcript_json", storage_path: `${TEST_USER_ID}/a.json` }, old);
      world.file = new TextEncoder().encode(JSON.stringify({ sections: SLIDES }));
      return world;
    },
  },
];

const hasOld = (world: World) => OLD.every((text) => world.texts().includes(text));

for (const { name, make } of KINDS) {
  // What a first import of the same material ends with.
  const first = async () => {
    const world = make([]);
    await world.run();
    assertEquals(world.source.status, "ready", name);
    assert(world.texts().length > 0);
    return world.texts();
  };
  const assertDone = (world: World, expected: string[], what: string) => {
    assertEquals(world.source.status, "ready", what);
    assertEquals(world.texts(), expected, what);
    assertEquals(world.units.map((u) => u.ordinal), expected.map((_, i) => i), `${what}: numbered from 0`);
    assertEquals(world.source.chunks_embedded, expected.length, what);
    const used = new Set(world.units.map((u) => u.procedure_id).filter(Boolean));
    assertEquals(world.tables.polya_procedures!.length, used.size, `${what}: no leftover methods`);
  };

  Deno.test(`${name}: the new passages replace the old ones, which stay until then`, async () => {
    const expected = await first();
    const world = make(OLD);
    await world.run(() => assert(hasOld(world) || world.source.status === "ready"));
    assertDone(world, expected, name);
  });

  Deno.test(`${name}: a worker that dies after any write loses nothing and leaves no duplicates`, async () => {
    const expected = await first();
    const whole = make(OLD);
    await whole.run();
    assert(whole.writes > 3);
    for (let k = 0; k <= whole.writes; k++) {
      const world = make(OLD);
      world.killAfter = k;
      const complete = () => hasOld(world) || expected.every((text) => world.texts().includes(text));
      for (let i = 0; i < 12 && world.writes < k; i++) await world.step().catch(() => {});
      assert(complete(), `after write ${k}: neither version is whole`);
      world.killAfter = Infinity;
      await world.run(() => assert(complete(), `after write ${k}, on the way back`));
      assertDone(world, expected, `after write ${k}`);
    }
  });

  Deno.test(`${name}: "Try again" keeps the old passages until the new read is saved`, async () => {
    const expected = await first();
    const world = make(OLD);
    Object.assign(world.source, { status: "failed", needs_refresh: false });
    if (name === "a PDF") world.file = NEW_PDF;
    await world.tryAgain();
    assertEquals(world.source.status, "queued");
    assert(hasOld(world));
    await world.run();
    assertDone(world, expected, name);
  });
}

Deno.test("a slide deck's passages say which slide they came from", async () => {
  const world = KINDS.at(-1)!.make([]);
  await world.run();
  assertEquals([world.units.length, world.units[3]!.heading_path, world.units[3]!.page_start], [130, "Notes › Slide 4", null]);
});

Deno.test("a refreshed PDF that isn't one changes nothing but its status", async () => {
  for (const body of ["<html>Please sign in</html>", "%PDF-1.7 cut off"]) {
    const world = KINDS[0]!.make(OLD);
    const stored = world.file = await pdf(1, "Stored");
    world.remote = () => new Response(body);
    await world.run();
    assertEquals(world.source.status, "failed", body);
    assertEquals(world.texts(), OLD, body);
    assertEquals(world.file, stored, "the stored copy is kept too");
  }
});

Deno.test("a photo or PDF with no readable text keeps the old passages and says so", async () => {
  const photo = KINDS[1]!.make(OLD);
  photo.photoText = "";
  const blank = await PDFDocument.create();
  blank.addPage();
  const scan = KINDS[0]!.make(OLD);
  scan.remote = asFile(await blank.save());
  for (const world of [photo, scan]) {
    await world.run();
    assertEquals(world.source.status, "needs_ocr");
    assertEquals(world.texts(), OLD);
    assertEquals(world.source.chunks_embedded, OLD.length);
  }
});

Deno.test("a PDF given up on halfway drops the half-read version and keeps the old one", async () => {
  const world = KINDS[0]!.make(OLD);
  await world.step(); // fetched
  await world.step(); // pages 1-10
  assert(world.texts().length > OLD.length);
  world.source.attempts = 8;
  await world.run();
  assertEquals(world.source.status, "failed");
  assertEquals(world.texts(), OLD);
  await world.tryAgain();
  await world.run();
  assertEquals(world.source.status, "ready");
  assert(world.texts().every((text) => text.includes("Fresh") || /mean|residuals/.test(text)));
});

Deno.test("a worker whose lease another one took stops writing", async () => {
  const world = KINDS[2]!.make(OLD);
  world.remote = () => {
    world.source.claimed_at = "2030-01-01T00:00:00.000Z"; // claimed again while Canvas was slow
    return jsonResponse({ url: "7", title: "Notes", body: `<p>${FRESH_TEXT}</p>` });
  };
  await world.step();
  assertEquals(world.texts(), OLD);
  assertEquals(world.source.status, "queued");
  assertEquals(world.source.claimed_at, "2030-01-01T00:00:00.000Z");
});
