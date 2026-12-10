// Pictures in PDFs: which slide-like pages count as having one, and that only
// those are metered and sent for a description. Builds real PDFs with pdf-lib
// and answers the model calls with a fake fetch.
//
// Run: deno test --allow-env --allow-read --no-check supabase/functions/_shared/ocr_test.ts
import { assertEquals } from "jsr:@std/assert@1";
import { PDFDocument, StandardFonts } from "https://esm.sh/pdf-lib@1.17.1";

// ocr.ts reads the key when it loads, so set it before importing.
Deno.env.set("ANTHROPIC_API_KEY", "test-key");
const { pagesWithPictures, readPdfPages } = await import("./ocr.ts");

// Page 1: text only. Page 2: text and a 500x400 diagram. Page 3: text and a
// 60x60 logo. Page 4: text and a 400x400 image inside a form. Page 5: blank.
async function deck(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const image = (width: number, height: number) =>
    doc.context.register(
      doc.context.stream(new Uint8Array(width * height * 3), {
        Type: "XObject",
        Subtype: "Image",
        Width: width,
        Height: height,
        ColorSpace: "DeviceRGB",
        BitsPerComponent: 8,
      }),
    );
  const page = (title: string) => {
    const p = doc.addPage();
    if (title) p.drawText(title, { x: 50, y: 700, size: 12, font });
    return p;
  };
  page("Glycolysis overview");
  page("Key enzymes").node.newXObject("Im1", image(500, 400));
  page("Summary").node.newXObject("Logo", image(60, 60));
  const form = doc.context.register(
    doc.context.stream("q Q", {
      Type: "XObject",
      Subtype: "Form",
      BBox: [0, 0, 10, 10],
      Resources: doc.context.obj({ XObject: { Im2: image(400, 400) } }),
    }),
  );
  page("Regulation").node.newXObject("Fm1", form);
  page("");
  return await doc.save();
}

Deno.test("a content-sized image counts as a picture; text, logos and nothing don't", async () => {
  const doc = await PDFDocument.load(await deck());
  assertEquals(pagesWithPictures(doc, [1, 2, 3, 4, 5]), [2, 4]);
});

Deno.test("a template image on most slides doesn't count, a real diagram next to it does", async () => {
  const doc = await PDFDocument.create();
  const image = (width: number, height: number) =>
    doc.context.register(
      doc.context.stream(new Uint8Array(width * height * 3), {
        Type: "XObject",
        Subtype: "Image",
        Width: width,
        Height: height,
        ColorSpace: "DeviceRGB",
        BitsPerComponent: 8,
      }),
    );
  const background = image(1280, 720);
  for (let i = 0; i < 6; i++) doc.addPage().node.newXObject("Bg", background);
  doc.getPage(3).node.newXObject("Diagram", image(600, 400));
  const loaded = await PDFDocument.load(await doc.save());
  assertEquals(pagesWithPictures(loaded, [1, 2, 3, 4, 5, 6]), [4]);
});

Deno.test("only slide-like pages with a picture are metered and described; image-only pages are transcribed", async () => {
  const prompts: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { messages: { content: { type: string; text?: string }[] }[] };
    const prompt = body.messages[0]!.content.find((block) => block.type === "text")!.text!;
    prompts.push(prompt);
    const text = prompt.startsWith("The text on this PDF page")
      ? "Figure: the ten steps of glycolysis as a flowchart\nnot a figure line"
      : "Handwritten notes on the citric acid cycle\nFigure: a sketch of the cycle";
    return Promise.resolve(
      new Response(JSON.stringify({ stop_reason: "end_turn", content: [{ type: "text", text }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
  }) as typeof fetch;
  try {
    const bytes = await deck();
    let charged = 0;
    const read = await readPdfPages(bytes.slice().buffer, [5], [1, 2, 3, 4], 5, async (count) => {
      charged += count;
    });
    assertEquals(charged, 3, "page 5 plus the two candidates that draw a picture");
    assertEquals(read.transcribed, [
      { pageNum: 5, text: "Handwritten notes on the citric acid cycle\nFigure: a sketch of the cycle" },
    ]);
    assertEquals(read.figures, [
      { pageNum: 2, text: "Figure: the ten steps of glycolysis as a flowchart" },
      { pageNum: 4, text: "Figure: the ten steps of glycolysis as a flowchart" },
    ]);
    assertEquals(prompts.length, 3);
  } finally {
    globalThis.fetch = realFetch;
  }
});

Deno.test("nothing to send: no charge and no calls", async () => {
  let charged = 0;
  const read = await readPdfPages((await deck()).slice().buffer, [], [1, 3], 5, async (count) => {
    charged += count;
  });
  assertEquals(charged, 0);
  assertEquals(read, { transcribed: [], figures: [] });
});

Deno.test("large files without a store: whole-file pricing per call, cached calls on one upload, deleted after", async () => {
  const realFetch = globalThis.fetch;
  const requests: { url: string; method: string; body?: Record<string, unknown> }[] = [];
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const json = (data: unknown, status = 200) =>
      Promise.resolve(new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } }));
    if (url.endsWith("/v1/files") && method === "POST") {
      requests.push({ url, method });
      return json({ id: "file_1" });
    }
    if (url.includes("/v1/files/")) {
      requests.push({ url, method });
      return json({ id: "file_1", type: "file_deleted" });
    }
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    requests.push({ url, method, body });
    const content = (body.messages as { content: { type: string; text?: string }[] }[])[0]!.content;
    const prompt = content.find((block) => block.type === "text")!.text!;
    // The ten-page request trips the output filter; one page at a time passes.
    if (prompt.includes("pages 1, 2")) return json({ error: { message: "Output blocked by content filtering policy" } }, 400);
    const page = prompt.match(/page (\d+) \(1-indexed\)/)![1];
    return json({ stop_reason: "end_turn", content: [{ type: "text", text: `=== PAGE ${page} ===\nNotes on page ${page}, long enough` }] });
  }) as typeof fetch;
  try {
    const { LARGE_PDF_BYTES, wholeDocumentCallUnits } = await import("./ocr-pages.ts");
    const charges: [number, number | undefined][] = [];
    const read = await readPdfPages(new ArrayBuffer(LARGE_PDF_BYTES + 1), [1, 2], [], 300, async (pages, units) => {
      charges.push([pages, units]);
    });
    assertEquals(read.transcribed.map((p) => p.pageNum), [1, 2]);
    // The main call, then one charge per one-page retry, each for the whole file.
    assertEquals(charges, [
      [2, wholeDocumentCallUnits(300, 16_384, true)],
      [0, wholeDocumentCallUnits(300, 8_192, true)],
      [0, wholeDocumentCallUnits(300, 8_192, true)],
    ]);
    assertEquals(requests.filter((r) => r.url.endsWith("/v1/files")).length, 1, "one upload");
    const calls = requests.filter((r) => r.body).map((r) => (r.body!.messages as { content: Record<string, unknown>[] }[])[0]!.content[0]!);
    assertEquals(calls.length, 3);
    assertEquals(calls.map((block) => (block.source as { file_id: string }).file_id), ["file_1", "file_1", "file_1"]);
    assertEquals(calls.map((block) => block.cache_control ?? null), [{ type: "ephemeral" }, { type: "ephemeral" }, { type: "ephemeral" }]);
    assertEquals(requests.filter((r) => r.method === "DELETE").length, 1, "deleted once, after the batch");
  } finally {
    globalThis.fetch = realFetch;
  }
});

Deno.test("large files: a budget refusal on a retry re-queues the batch and still deletes the upload", async () => {
  const realFetch = globalThis.fetch;
  let deletes = 0;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (data: unknown, status = 200) =>
      Promise.resolve(new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } }));
    if (url.endsWith("/v1/files")) return json({ id: "file_2" });
    if (url.includes("/v1/files/")) {
      deletes++;
      return json({});
    }
    return json({ error: { message: "Output blocked by content filtering policy" } }, 400);
  }) as typeof fetch;
  try {
    const { LARGE_PDF_BYTES } = await import("./ocr-pages.ts");
    const busy = Object.assign(new Error("budget spent"), { transient: true, daily: true });
    let threw: unknown = null;
    try {
      await readPdfPages(new ArrayBuffer(LARGE_PDF_BYTES + 1), [1, 2], [], 300, async (pages) => {
        if (pages === 0) throw busy;
      });
    } catch (err) {
      threw = err;
    }
    assertEquals(threw, busy);
    assertEquals(deletes, 1);
  } finally {
    globalThis.fetch = realFetch;
  }
});

// --- one upload across batches (WholeDocFileStore) --------------------------------

type FakeStore = {
  kept: string | null;
  saveResult?: boolean;
  replaceResult?: boolean;
  log: string[];
  load(): Promise<string | null>;
  save(id: string): Promise<boolean>;
  replace(oldId: string, newId: string): Promise<boolean>;
};

function fakeStore(kept: string | null, opts: { saveResult?: boolean; replaceResult?: boolean } = {}): FakeStore {
  return {
    kept,
    log: [],
    async load() {
      this.log.push("load");
      return this.kept;
    },
    async save(id) {
      this.log.push(`save ${id}`);
      if (opts.saveResult === false) return false;
      this.kept = id;
      return true;
    },
    async replace(oldId, newId) {
      this.log.push(`replace ${oldId}->${newId}`);
      if (opts.replaceResult === false) return false;
      this.kept = newId;
      return true;
    },
  };
}

/** Answers uploads with file_1, file_2, ... and transcriptions per `gone` (file ids that 404). */
function fakeAnthropic(gone: string[] = []) {
  const log: string[] = [];
  let uploads = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const json = (data: unknown, status = 200) =>
      Promise.resolve(new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } }));
    if (url.endsWith("/v1/files") && method === "POST") {
      uploads++;
      log.push(`upload file_${uploads}`);
      return json({ id: `file_${uploads}` });
    }
    if (url.includes("/v1/files/") && method === "DELETE") {
      log.push(`delete ${url.split("/").pop()}`);
      return json({});
    }
    const body = JSON.parse(String(init?.body)) as { messages: { content: Record<string, unknown>[] }[] };
    const doc = body.messages[0]!.content[0]!;
    const fileId = (doc.source as { file_id: string }).file_id;
    log.push(`call ${fileId}${doc.cache_control ? " cached" : ""}`);
    if (gone.includes(fileId)) {
      return json({ type: "error", error: { type: "not_found_error", message: `File not found: ${fileId}` } }, 404);
    }
    return json({ stop_reason: "end_turn", content: [{ type: "text", text: "=== PAGE 11 ===\nNotes on page eleven" }] });
  }) as typeof fetch;
  return { log, restore: () => (globalThis.fetch = realFetch) };
}

async function largeBatch(store: FakeStore) {
  const { LARGE_PDF_BYTES } = await import("./ocr-pages.ts");
  return await readPdfPages(new ArrayBuffer(LARGE_PDF_BYTES + 1), [11], [], 300, async () => {}, store);
}

Deno.test("first batch uploads and keeps the file; it isn't deleted after the batch", async () => {
  const api = fakeAnthropic();
  try {
    const store = fakeStore(null);
    const read = await largeBatch(store);
    assertEquals(read.transcribed.map((p) => p.pageNum), [11]);
    assertEquals(store.log, ["load", "save file_1"]);
    assertEquals(api.log, ["upload file_1", "call file_1 cached"]);
  } finally {
    api.restore();
  }
});

Deno.test("a later batch reuses the kept upload: no upload, no delete, cached document", async () => {
  const api = fakeAnthropic();
  try {
    const store = fakeStore("file_kept");
    await largeBatch(store);
    await largeBatch(store);
    assertEquals(store.log, ["load", "load"]);
    assertEquals(api.log, ["call file_kept cached", "call file_kept cached"]);
  } finally {
    api.restore();
  }
});

Deno.test("losing the race to keep an upload: this batch uses its own and deletes it after", async () => {
  const api = fakeAnthropic();
  try {
    const store = fakeStore(null, { saveResult: false });
    await largeBatch(store);
    assertEquals(api.log, ["upload file_1", "call file_1 cached", "delete file_1"]);
  } finally {
    api.restore();
  }
});

Deno.test("a kept upload that's gone is uploaded again once and the new one is kept", async () => {
  const api = fakeAnthropic(["file_old"]);
  try {
    const store = fakeStore("file_old");
    const read = await largeBatch(store);
    assertEquals(read.transcribed.map((p) => p.pageNum), [11]);
    assertEquals(store.log, ["load", "replace file_old->file_1"]);
    assertEquals(store.kept, "file_1");
    assertEquals(api.log, ["call file_old cached", "upload file_1", "call file_1 cached"]);
  } finally {
    api.restore();
  }
});

Deno.test("a gone upload whose row changed meanwhile: the new upload is deleted after the batch", async () => {
  const api = fakeAnthropic(["file_old"]);
  try {
    await largeBatch(fakeStore("file_old", { replaceResult: false }));
    assertEquals(api.log, ["call file_old cached", "upload file_1", "call file_1 cached", "delete file_1"]);
  } finally {
    api.restore();
  }
});

Deno.test("a fresh upload that 404s is not uploaded again (only a reused one is)", async () => {
  const api = fakeAnthropic(["file_1"]);
  try {
    const read = await largeBatch(fakeStore(null));
    assertEquals(read, { transcribed: [], figures: [] });
    assertEquals(api.log, ["upload file_1", "call file_1 cached"]);
  } finally {
    api.restore();
  }
});
