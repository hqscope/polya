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
      : op === "like" ? String(value).startsWith(raw!.replace(/%$/, ""))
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
  files = new Map<string, Uint8Array>(); // the same, by path, where a test needs more than one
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
  get pending() {
    return this.tables.polya_sources!.filter((s) => ["queued", "fetching", "parsing", "embedding"].includes(String(s.status)));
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
      const s = this.pending.find((row) => !row.next_attempt_at);
      if (!s) return jsonResponse([]);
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
      if (url.pathname.includes("/object/list/")) {
        const { prefix, search } = await request.json();
        const size = this.files.get(`${prefix}/${search}`)?.length;
        return jsonResponse(size === undefined ? [] : [{ name: search, metadata: { size } }]);
      }
      if (request.method === "GET") {
        const file = this.files.get(decodeURIComponent(url.pathname.split("/polya_documents/")[1]!)) ?? this.file;
        return file ? new Response(file.slice()) : jsonResponse({}, 404);
      }
      this.write("storage", request.method);
      if (request.method === "DELETE") {
        for (const path of (await request.json()).prefixes) this.files.delete(path);
        return jsonResponse([]);
      }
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
    let rows = this.tables[table]!;
    if (!rows) return jsonResponse(table.includes("audit") ? [{ id: 1 }] : []);
    const single = (request.headers.get("accept") ?? "").includes("vnd.pgrst.object");
    let hits = rows.filter((row) => matches(row, url.searchParams));
    if (request.method === "HEAD") return new Response(null, { headers: { "content-range": `*/${hits.length}` } });
    if (request.method === "GET") {
      const order = url.searchParams.get("order")?.split(".")[0];
      if (order) hits.sort((a, b) => (a[order]! < b[order]! ? -1 : 1));
      const offset = Number(url.searchParams.get("offset") ?? 0);
      return jsonResponse(hits.slice(offset, offset + Number(url.searchParams.get("limit") ?? 1000)));
    }
    this.write(table, request.method);
    rows = this.tables[table]!; // beforeWrite may have changed them
    hits = rows.filter((row) => matches(row, url.searchParams));
    if (request.method === "DELETE") {
      this.tables[table] = rows.filter((row) => !hits.includes(row));
      if (table === "polya_sources") {
        const gone = hits.map((row) => row.id);
        for (const child of ["polya_content_units", "polya_procedures"]) {
          this.tables[child] = this.tables[child]!.filter((row) => !gone.includes(row.source_id));
        }
      }
      return jsonResponse(hits);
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
      if (next.some((row) => !this.tables.polya_sources!.some((s) => s.id === row.source_id))) {
        return jsonResponse({ code: "23503", message: "no such source" }, 409);
      }
      const keys = next.map((row) => `${row.source_id}:${row.ordinal}`);
      if (new Set(keys).size !== keys.length) return jsonResponse({ code: "23505", message: "duplicate ordinal" }, 409);
    }
    if (table === "polya_sources") {
      const keys = next.filter((row) => row.canvas_id).map((row) => `${row.course_id}:${row.origin}:${row.canvas_id}`);
      if (new Set(keys).size !== keys.length) return jsonResponse({ code: "23505", message: "duplicate source" }, 409);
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

/** A read file, and a new copy of it waiting in storage. */
const OLD_FILE = `${TEST_USER_ID}/uploads/11111111-1111-4111-8111-111111111111.pdf`;
const NEW_FILE = `${TEST_USER_ID}/uploads/22222222-2222-4222-8222-222222222222.pdf`;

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

// --- replacing a file ---------------------------------------------------------

const BLANK_PDF = await (async () => {
  const doc = await PDFDocument.create();
  doc.addPage();
  return await doc.save();
})();

function readFile(copy: Uint8Array = NEW_PDF): World {
  const world = new World({
    origin: "upload_file", canvas_id: null, title: "Lecture 7", storage_path: OLD_FILE, status: "ready", needs_refresh: false, page_count: 3,
  }, OLD);
  world.files = new Map([[OLD_FILE, new Uint8Array([1])], [NEW_FILE, copy]]);
  return world;
}
async function ask(world: World, body: Row): Promise<number> {
  setBackend((url, request) => world.route(url, request));
  const response = await handler(postJson("http://polya.test/functions/v1/polya-import", { course_id: COURSE_ID, source_id: SOURCE_ID, ...body }));
  await response.body?.cancel();
  return response.status;
}
const replaceWith = (world: World, path = NEW_FILE, title = "Lecture 7 v2") =>
  ask(world, { action: "replace_source", storage_path: path, title, kind: path.endsWith("pdf") ? "pdf" : "transcript_vtt" });
async function readAll(world: World, check: () => void = () => {}): Promise<void> {
  for (let i = 0; i < 20 && world.pending.length > 0; i++) {
    await world.step();
    check();
  }
}
const textsOf = (world: World, id = SOURCE_ID) => world.units.filter((u) => u.source_id === id).map((u) => String(u.content));
const oldWhole = (world: World) =>
  world.source.storage_path === OLD_FILE && world.files.has(OLD_FILE) && world.source.status === "ready" &&
  OLD.every((text) => textsOf(world).includes(text));
const NEW_TEXTS = await (async () => {
  const world = readFile();
  world.tables.polya_sources = [{ ...world.source, storage_path: NEW_FILE, status: "queued", chunks_embedded: 0 }];
  world.tables.polya_content_units = [];
  await readAll(world);
  return textsOf(world);
})();
const newWhole = (world: World) =>
  world.source.storage_path === NEW_FILE && world.files.has(NEW_FILE) && NEW_TEXTS.every((text) => textsOf(world).includes(text));

function assertReplaced(world: World, what = "") {
  const { id, title, status, canvas_id, chunks_embedded, page_count } = world.source;
  assertEquals([id, title, status, canvas_id, chunks_embedded, page_count], [SOURCE_ID, "Lecture 7 v2", "ready", null, NEW_TEXTS.length, 12], what);
  assertEquals(textsOf(world), NEW_TEXTS, what);
  assertEquals(world.units.map((u) => u.ordinal), NEW_TEXTS.map((_, i) => i), what);
  assertEquals([world.tables.polya_sources!.length, [...world.files.keys()]], [1, [NEW_FILE]], `${what}: nothing left over`);
  assertEquals(new Set(world.tables.polya_procedures!.map((p) => p.source_id)), new Set([SOURCE_ID]), what);
  assertEquals(world.tables.polya_procedures!.some((p) => p.id === "old-procedure"), false, what);
}

Deno.test("replacing a file keeps the old one open until the new one is read, then takes its place", async () => {
  const world = readFile();
  assertEquals(await replaceWith(world), 200);
  assert(oldWhole(world));
  await readAll(world, () => assert(oldWhole(world) || newWhole(world)));
  assertReplaced(world);
});

Deno.test("replacing survives a worker that dies after any write", async () => {
  const whole = readFile();
  await replaceWith(whole);
  const start = whole.writes;
  await readAll(whole);
  for (let k = start; k <= whole.writes; k++) {
    const world = readFile();
    await replaceWith(world);
    world.killAfter = k;
    for (let i = 0; i < 20 && world.writes < k; i++) await world.step().catch(() => {});
    assert(oldWhole(world) || world.source.storage_path === NEW_FILE, `after write ${k}`);
    world.killAfter = Infinity;
    await readAll(world);
    assertReplaced(world, `after write ${k}`);
  }
});

Deno.test("a new copy with no words, or given up on, leaves the old file as it was and says why", async () => {
  const blank = readFile(BLANK_PDF);
  const givenUp = readFile();
  for (const world of [blank, givenUp]) {
    const before = { ...world.source };
    await replaceWith(world);
    if (world === givenUp) {
      await world.step();
      await world.step();
      world.tables.polya_sources![1]!.attempts = 8;
    }
    await readAll(world, () => assertEquals(world.units.filter((u) => u.source_id !== SOURCE_ID && Number(u.ordinal) < 1_000_000), []));
    assertEquals(world.source, before);
    assert(oldWhole(world));
    assertEquals(world.texts(), OLD, "nothing half-read is searched beside the old file");
    assertEquals(world.tables.polya_sources![1]!.status, world === blank ? "needs_ocr" : "failed");
  }
  // Another try takes the place of the failed copy, whose file goes.
  const third = NEW_FILE.replaceAll("2", "3");
  blank.files.set(third, NEW_PDF);
  assertEquals(await replaceWith(blank, third), 200);
  assertEquals([blank.tables.polya_sources!.length, blank.files.has(NEW_FILE)], [2, false]);
  await readAll(blank);
  assertEquals([blank.source.storage_path, blank.source.status, [...blank.files.keys()]], [third, "ready", [third]]);
  // And "Try again" on a failed copy still replaces.
  assertEquals(await ask(givenUp, { action: "retry_failed" }), 200);
  await readAll(givenUp);
  assertReplaced(givenUp);
});

Deno.test("removing the old file while its new copy is read leaves the new copy on its own", async () => {
  for (const steps of [0, 1, 2, 3]) {
    const world = readFile();
    await replaceWith(world);
    for (let i = 0; i < steps; i++) await world.step();
    assertEquals(await ask(world, { action: "remove_source", read: true }), 200);
    await readAll(world);
    assertEquals([world.tables.polya_sources!.length, world.source.status, world.source.canvas_id], [1, "ready", null]);
    assertEquals([world.texts(), [...world.files.keys()]], [NEW_TEXTS, [NEW_FILE]]);
  }
});

Deno.test("removing the old file as the new one moves in never brings it back or loses the new one", async () => {
  const probe = readFile();
  await replaceWith(probe);
  const start = probe.writes;
  await readAll(probe);
  for (let k = start; k < probe.writes; k++) {
    const world = readFile();
    await replaceWith(world);
    let removed = false;
    world.beforeWrite = () => {
      if (world.writes !== k || removed || !oldWhole(world)) return;
      removed = true;
      world.tables.polya_sources = world.tables.polya_sources!.filter((s) => s.id !== SOURCE_ID);
      world.tables.polya_content_units = world.tables.polya_content_units!.filter((u) => u.source_id !== SOURCE_ID);
      world.tables.polya_procedures = world.tables.polya_procedures!.filter((u) => u.source_id !== SOURCE_ID);
    };
    for (let i = 0; i < 30 && world.pending.length > 0; i++) {
      await world.step().catch(() => {});
      for (const s of world.pending) s.next_attempt_at = null;
    }
    assertEquals([world.tables.polya_sources!.length, world.source.status], [1, "ready"], `at write ${k}`);
    assertEquals(world.texts(), NEW_TEXTS, `at write ${k}`);
  }
});

Deno.test("a second new copy waits for the first; the same one twice is one", async () => {
  const world = readFile();
  const other = `${TEST_USER_ID}/uploads/33333333-3333-4333-8333-333333333333.vtt`;
  world.files.set(other, new TextEncoder().encode(TRANSCRIPT));
  assertEquals(await replaceWith(world), 200);
  assertEquals(await replaceWith(world), 200);
  assertEquals(await replaceWith(world, other), 409);
  assertEquals([world.tables.polya_sources!.length, world.files.has(other), world.files.has(NEW_FILE)], [2, false, true]);
  await readAll(world);
  assertReplaced(world);
  assertEquals(await replaceWith(world), 200, "a repeat after it finished changes nothing");
  assertReplaced(world);
});
