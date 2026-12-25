import assert from "node:assert/strict";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";

import { courseMaterials, openMaterial, savedPassages } from "../src/lib/material-data.ts";
import {
  canReadMaterial, canTeachBack, defaultFilters, filterMaterials, materialLink, materialPassages, passageSearch, readingFiles, waitTime,
  type Material, type MaterialUnit,
} from "../src/lib/materials.ts";
import { splitTextIntoChunks } from "../supabase/functions/_shared/chunker.ts";

function source(id: string, fields: Partial<Material> = {}): Material {
  return {
    id, title: "Lecture " + id, module_name: null, folder_path: null, content_role: "material",
    source_kind: "pdf", status: "ready", origin: "canvas_file", created_at: "2026-01-01", ...fields,
  };
}

function unit(ordinal: number, content: string, fields: Partial<MaterialUnit> = {}): MaterialUnit {
  return {
    id: "unit-" + ordinal, ordinal, content, t_start_ms: null, t_end_ms: null, heading_path: null,
    page_start: null, page_end: null, ...fields,
  };
}

test("combines course vocabulary with status, kind, module and saved filters and numeric title order", () => {
  const items = [
    source("10", { module_name: "Week 5" }),
    source("2", { title: "Lécture 02", module_name: "Week 5" }),
    source("3", { title: "Problem Set 2", status: "needs_ocr", folder_path: "Week 15" }),
    source("4", { status: "parsing" }),
  ];
  const search = (patch: Partial<Parameters<typeof filterMaterials>[1]>) =>
    filterMaterials(items, { ...defaultFilters, ...patch }, new Set(["10"])).results.map((item) => item.id);
  assert.deepEqual(search({ query: "lec 2 wk 05", status: "ready" }), ["2"]);
  assert.deepEqual(search({ query: "pset2", status: "attention" }), ["3"]);
  assert.deepEqual(search({ status: "working" }), ["4"]);
  assert.deepEqual(search({ group: "Week 5", status: "saved" }), ["10"]);
  assert.deepEqual(search({ kind: "Homework", group: "Week 15" }), ["3"]);
  assert.deepEqual(search({ query: "wk5", sort: "title" }), ["2", "10"]);
  assert.deepEqual(search({ sort: "module" }), ["2", "10", "3", "4"]);
  assert.deepEqual(search({}), ["10", "2", "3", "4"]);
});

test("keeps lecture numbers separate from module and worksheet numbers", () => {
  const items = [
    source("1", { module_name: "Week 1" }),
    source("2", { module_name: "Week 1" }),
    source("3", { title: "Discussion 01", module_name: "Week 4", origin: "canvas_media" }),
  ];
  const matches = filterMaterials(items, { ...defaultFilters, query: "wk1 lec01" }, new Set());
  assert.deepEqual(matches.results.map((row) => row.id), ["1"]);
});

test("counts each status under the current search and keeps an empty category at zero", () => {
  const items = [
    source("1", { module_name: "Week 1" }),
    source("2", { folder_path: "Week 1", status: "needs_ocr" }),
    source("3", { module_name: "Week 1", status: "parsing" }),
    source("4", { module_name: "Week 10" }),
    source("5", { title: "Homework", folder_path: "Week 1" }),
  ];
  const saved = new Set(["2", "4", "5"]);
  for (const status of ["all", "ready", "working", "attention", "saved"] as const) {
    const { results, counts } = filterMaterials(items, { ...defaultFilters, query: "wk 1 lec", status }, saved);
    assert.deepEqual(counts, { all: 3, ready: 1, working: 1, attention: 1, saved: 1 });
    assert.equal(results.length, counts[status]);
  }
  const { results, counts } = filterMaterials(items, { ...defaultFilters, query: "wk 3", status: "saved" }, saved);
  assert.deepEqual(results, []);
  assert.deepEqual(counts, { all: 0, ready: 0, working: 0, attention: 0, saved: 0 });
});

test("reading filters use only accessible files and distinguish saved passages from whole-file bookmarks", () => {
  const items = [
    source("1", { module_name: "Week 2" }), source("2", { module_name: "Week 2" }),
    source("3", { content_role: "solution_key" }), source("4", { status: "failed" }), source("5"),
  ];
  const mark = (sourceId: string, unitId = "a") => ({ sourceId, unitId, at: 1 });
  const history = {
    positions: ["missing", "3", "4", "2", "1"].map((id) => mark(id)),
    bookmarks: [mark("1", "b"), mark("1"), mark("5"), mark("missing"), mark("4"), mark("3")],
  };
  const files = readingFiles(items, "guided", history);
  assert.deepEqual([...files.opened.keys()], ["2", "1"]);
  assert.equal(files.totalPassages, 3);
  assert.equal(files.passages.size, 2);
  assert.deepEqual(files.passages.get("1"), { unitId: "b", count: 2 });
  const saved = new Set(["2", "3", "5"]);
  const search = (patch: Partial<Parameters<typeof filterMaterials>[1]>) =>
    filterMaterials(items, { ...defaultFilters, ...patch }, saved, files);
  assert.deepEqual(search({ activity: "opened" }).results.map((item) => item.id), ["1", "2"]);
  const marked = search({ activity: "passages", group: "Week 2" });
  assert.deepEqual(marked.results.map((item) => item.id), ["1"]);
  assert.equal(marked.counts.saved, 0);
  assert.deepEqual(search({ activity: "passages", status: "saved" }).results.map((item) => item.id), ["5"]);
  assert.equal(filterMaterials(items, { ...defaultFilters, activity: "opened" }, saved).results.length, 0);
  assert.equal(readingFiles(items, "review", history).totalPassages, 4);
});

test("keys stay out of guided, practice and unknown modes, including older imports", () => {
  for (const mode of ["guided", "practice", "", null, undefined]) {
    assert.equal(canReadMaterial(source("1"), mode), true);
    for (const fields of [
      { status: "parsing" }, { content_role: "solution_key" }, { title: "hw_2_soln.pdf" },
      { module_name: "Exam answers" }, { folder_path: "Key/solutions/" }, { content_role: "new" },
    ]) assert.equal(canReadMaterial(source("1", fields), mode), false);
  }
  for (const mode of ["open", "review"]) {
    assert.equal(canReadMaterial(source("1", { content_role: "solution_key" }), mode), true);
    assert.equal(canReadMaterial(source("1", { status: "failed" }), mode), false);
  }
});

test("original links accept HTTPS public hosts, honor course identity and exclude secret-bearing URLs", () => {
  const link = (url: string) => materialLink(url, "canvas_page", "42");
  assert.equal(link("https://campus.example.edu/courses/42/pages/intro")?.hostname, "campus.example.edu");
  for (const url of [
    "javascript:alert(1)", "data:text/html,private", "//evil.example/", "http://example.org/", "https://localhost/",
    "https://127.0.0.1/", "https://[::1]/", "https://user@example.org/", "https://example.org/courses/420/",
    "https://example.org/courses/%34%33/", "https://example.org/#access_token=private",
    "https://example.org/?verifier=private", "https://example.org/?access_token=private",
    "https://example.org/\n", "https://example.org\\@bad.example/", "https://example.org:444/",
  ]) assert.equal(link(url), null);
  assert.equal(materialLink("https://example.org/", "upload_file", ""), null);
  assert.equal(materialLink("https://drive.google.com.evil.example/", "drive_file", ""), null);
  assert.equal(materialLink("https://docs.google.com/presentation/d/abc", "drive_file", "")?.hostname, "docs.google.com");
});

test("restores overlapping chunks, preserves page and transcript boundaries, and finds literal math", () => {
  const text = Array.from({ length: 260 }, (_, i) => "Reading " + i + ".").join(" ");
  const units = splitTextIntoChunks(text).map((part, index) => unit(index, part, { page_start: 3 }));
  assert.ok(units.length > 1);
  const passages = materialPassages([
    ...units, unit(10, "Integral x^2 + (4)", { page_start: 4, page_end: 5 }),
    unit(11, "From class", { t_start_ms: 0, t_end_ms: 95_000 }),
  ], "Lecture");
  assert.equal(passages.length, units.length + 2);
  assert.equal(passages.slice(0, units.length).map((part) => part.text).join(""), text);
  assert.equal(passages[1].unitId, "unit-1");
  assert.equal(passages[units.length].location, "Pages 4–5");
  assert.equal(passages[units.length + 1].location, "0:00–1:35");
  assert.equal(passageSearch("X^2  + (4)")?.test(passages[units.length].text), true);
  assert.equal(passageSearch(".*")?.test(text), false);
  assert.equal(passageSearch("  "), null);
});

const params = { sourceId: "file", userId: "person", courseId: "course", canvasCourseId: "42", signal: new AbortController().signal };
function fakeDb(handle: (table: string, query: URLSearchParams) => Response) {
  return createClient("https://materials.invalid", "test-only", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      return handle(url.pathname.split("/").at(-1) ?? "", url.searchParams);
    } },
  });
}
function page(rows: unknown[], count: number, from = 0) {
  return Response.json(rows, { headers: { "content-range": `${from}-${from + rows.length - 1}/${count}` } });
}

test("library and reader cross server page caps while keeping every read inside the active user and course", async () => {
  const calls: Array<[string, string | null]> = [];
  const db = fakeDb((table, query) => {
    assert.equal(query.get("user_id"), "eq.person");
    assert.equal(query.get("course_id"), "eq.course");
    const start = Number(query.get("offset"));
    calls.push([table, query.get("offset")]);
    if (table === "polya_course_policies") return Response.json([{ mode: "practice" }]);
    if (table === "polya_sources") {
      if (query.has("id")) {
        assert.equal(query.get("id"), "eq.file");
        return Response.json([{ ...source("file"), storage_path: "other/uploads/evil.pdf", canvas_url: "javascript:bad" }]);
      }
      assert.ok(!query.get("select")?.includes("storage_path"));
      return page([source(String(start))], 2, start);
    }
    assert.equal(table, "polya_content_units");
    assert.equal(query.get("source_id"), "eq.file");
    assert.ok(!query.get("content_role")?.includes("solution_key"));
    assert.equal(query.get("unit_type"), "in.(chunk,transcript_segment)");
    return page([unit(start, "Body " + start, { page_start: start + 1 })], 3, start);
  });
  assert.equal((await courseMaterials(db, "person", "course")).length, 2);
  const read = await openMaterial(db, params);
  assert.ok(read.state === "ready");
  assert.equal(read.passages[2].text, "Body 2");
  assert.equal(read.original, null);
  assert.equal(calls.length, 7);
});

test("a changed study mode or failed policy read prevents all content or storage fetches", async () => {
  for (const mode of ["guided", "practice", "error"]) {
    let reads = 0;
    const db = fakeDb((table) => {
      reads++;
      if (table === "polya_course_policies") {
        return mode === "error" ? Response.json({}, { status: 403 }) : Response.json([{ mode }]);
      }
      assert.equal(table, "polya_sources");
      return Response.json([{ ...source("file", { content_role: "solution_key" }), storage_path: "person/uploads/file.pdf" }]);
    });
    if (mode === "error") await assert.rejects(openMaterial(db, params), /materials-unavailable/);
    else assert.deepEqual(await openMaterial(db, params), { state: "restricted" });
    assert.equal(reads, 2);
  }
});

test("teach-back offers ready readings and transcripts, excluding assessment files and legacy keys", () => {
  assert.ok(canTeachBack(source("file")));
  assert.ok(canTeachBack(source("audio", { origin: "canvas_media", source_kind: "transcript" })));
  for (const fields of [
    { content_role: "solution_key" }, { content_role: "assignment" }, { content_role: "syllabus" },
    { title: "hw4_solutions.pdf" }, { folder_path: "Instructor answers" }, { module_name: "Answer key" },
    { title: "Problem Set 3" }, { title: "Practice Midterm 2" }, { status: "parsing" }, { origin: "canvas_assignment" },
  ]) assert.equal(canTeachBack(source("file", fields)), false, JSON.stringify(fields));
});

test("teach-back rechecks access, limits mixed files to ordinary passages and skips original files", async () => {
  for (const mode of ["guided", "open", "review", "practice"]) {
    let signed = false;
    const db = fakeDb((table, query) => {
      if (table === "file.pdf") signed = true;
      assert.equal(query.get("user_id"), "eq.person");
      assert.equal(query.get("course_id"), "eq.course");
      if (table === "polya_course_policies") return Response.json([{ mode }]);
      if (table === "polya_sources") {
        assert.equal(query.get("id"), "eq.file");
        assert.doesNotMatch(query.get("select") ?? "", /storage_path|canvas_url/);
        return Response.json([{ ...source("file"), storage_path: "person/uploads/file.pdf" }]);
      }
      assert.equal(table, "polya_content_units");
      assert.equal(query.get("source_id"), "eq.file");
      assert.equal(query.get("content_role"), "in.(material)");
      assert.equal(query.get("unit_type"), "in.(chunk,transcript_segment)");
      return page([unit(0, "Lecture text")], 1);
    });
    const read = await openMaterial(db, { ...params, purpose: "teach-back" });
    assert.ok(read.state === "ready");
    assert.equal(read.passages[0].text, "Lecture text");
    assert.equal(read.original, null);
    assert.equal(signed, false);
  }
});

test("teach-back never loads a reclassified key even when review mode allows reading it", async () => {
  for (const fields of [{ content_role: "solution_key" }, { module_name: "Solutions" }]) {
    const calls: string[] = [];
    const db = fakeDb((table) => {
      calls.push(table);
      if (table === "polya_course_policies") return Response.json([{ mode: "review" }]);
      return Response.json([source("file", fields)]);
    });
    assert.deepEqual(await openMaterial(db, { ...params, purpose: "teach-back" }), { state: "restricted" });
    assert.deepEqual(calls.sort(), ["polya_course_policies", "polya_sources"]);
  }
});

test("a page that repeats a row fails safely instead of looping or showing a partial document", async () => {
  const db = fakeDb(() => page([source("same")], 3));
  await assert.rejects(courseMaterials(db, "person", "course"), /materials-changed/);
});

test("missing, reprocessing or mismatched metadata never exposes a reader or original", async () => {
  for (const rows of [[], [source("file", { status: "queued" })], [source("other")]]) {
    let reads = 0;
    const db = fakeDb((table) => {
      reads++;
      return Response.json(table === "polya_course_policies" ? [{ mode: "open" }] : rows);
    });
    assert.deepEqual(await openMaterial(db, params), { state: "unavailable" });
    assert.equal(reads, 2);
  }
});

test("private originals stay in the owning course and the text survives storage errors", async () => {
  for (const path of ["person/course/file/original.pdf", "person/other/file/original.pdf", "person/uploads/../other.pdf"]) {
    let signs = 0;
    const db = fakeDb((table) => {
      if (table === "polya_course_policies") return Response.json([{ mode: "guided" }]);
      if (table === "polya_sources") return Response.json([{ ...source("file"), storage_path: path, canvas_url: null }]);
      if (table === "polya_content_units") return page([unit(1, "Readable text")], 1);
      signs++;
      return Response.json({ message: "Unavailable" }, { status: 403 });
    });
    const result = await openMaterial(db, params);
    assert.ok(result.state === "ready");
    assert.equal(result.passages[0].text, "Readable text");
    assert.equal(result.original, null);
    assert.equal(signs, path === "person/course/file/original.pdf" ? 1 : 0);
  }
});

const recordId = (n: number) => "10000000-0000-4000-8000-" + String(n).padStart(12, "0");
function mark(n: number, source = n) {
  return { sourceId: recordId(source), unitId: recordId(n + 1000), at: n };
}
function label(n: number, source = n) {
  const { sourceId, unitId } = mark(n, source);
  return { ...unit(n, "Should not be returned", { page_start: n + 1, heading_path: "Section " + n }),
    id: unitId, source_id: sourceId, unit_type: "chunk", content_role: "material" };
}

test("saved passages read labels only, preserve saved order and use the reader’s page and time labels", async () => {
  const db = fakeDb((table, query) => {
    assert.equal(query.get("user_id"), "eq.person");
    assert.equal(query.get("course_id"), "eq.course");
    assert.doesNotMatch(query.get("select") ?? "", /\bcontent\b|storage_path|canvas_url/);
    if (table === "polya_course_policies") return Response.json([{ mode: "guided" }]);
    if (table === "polya_sources") {
      assert.equal(query.get("id"), "in.(" + recordId(1) + "," + recordId(2) + ")");
      return page([source(recordId(1), { title: "Lecture", module_name: "Week 03" }), source(recordId(2))], 2);
    }
    assert.equal(table, "polya_content_units");
    assert.equal(query.get("content_role"), "in.(material,syllabus,assignment)");
    assert.equal(query.get("unit_type"), "in.(chunk,transcript_segment)");
    assert.equal(query.get("source_id"), "in.(" + recordId(1) + "," + recordId(2) + ")");
    const rows = [label(1), { ...label(2), unit_type: "transcript_segment", t_start_ms: 61000, t_end_ms: 73000 },
      { ...label(5, 1), page_end: 9 }];
    const start = Number(query.get("offset"));
    return page([rows[start]], 3, start);
  });
  const rows = await savedPassages(db, { ...params, bookmarks: [mark(5, 1), mark(2), mark(1)] });
  assert.deepEqual(rows[0], {
    sourceId: recordId(1), unitId: recordId(1005), title: "Lecture", group: "Week 03",
    heading: "Section 5", location: "Pages 6–9", number: 6,
  });
  assert.deepEqual(rows.map((row) => row.location), ["Pages 6–9", "1:01–1:13", "Page 2"]);
  assert.doesNotMatch(JSON.stringify(rows), /Should not be returned/);
});

test("saved labels reject removed, reclassified, mismatched and restricted passages", async () => {
  const db = fakeDb((table, query) => {
    if (table === "polya_course_policies") return Response.json([]);
    if (table === "polya_sources") {
      assert.doesNotMatch(query.get("id") ?? "", /broken/);
      return page([
        source(recordId(1)), source(recordId(2), { status: "queued" }),
        source(recordId(3), { title: "Midterm solutions" }), source(recordId(4), { content_role: "solution_key" }),
      ], 4);
    }
    assert.equal(query.get("source_id"), "in.(" + recordId(1) + ")");
    assert.equal(query.get("id"), "in.(" + [1, 6, 7, 8].map((n) => recordId(n + 1000)).join(",") + ")");
    return page([label(1), label(6, 2), { ...label(7, 1), unit_type: "procedure" },
      { ...label(8, 1), content_role: "solution_key" }], 4);
  });
  const bookmarks = [mark(1), mark(2), mark(3), mark(4), mark(5), mark(6, 1), mark(7, 1), mark(8, 1),
    { ...mark(9, 1), unitId: "broken" }, { ...mark(10), sourceId: "broken" }];
  assert.deepEqual((await savedPassages(db, { ...params, bookmarks })).map((row) => row.number), [2]);
});

test("saved labels fail closed on a policy error and stop before reads on cancellation or empty history", async () => {
  let checks = 0;
  const db = fakeDb((table) => {
    checks++;
    if (table === "polya_course_policies") return Response.json({}, { status: 403 });
    assert.equal(table, "polya_sources");
    return page([source(recordId(1))], 1);
  });
  assert.deepEqual(await savedPassages(db, { ...params, bookmarks: [] }), []);
  await assert.rejects(savedPassages(db, { ...params, bookmarks: [mark(1)], signal: AbortSignal.abort() }), /abort/i);
  assert.equal(checks, 0);
  await assert.rejects(savedPassages(db, { ...params, bookmarks: [mark(1)] }), /materials-unavailable/);
  assert.equal(checks, 2);
});

test("the full bookmark limit uses bounded URL sizes without one request per saved passage", async () => {
  let reads = 0;
  const db = fakeDb((table, query) => {
    reads++;
    assert.ok(query.toString().length < 3900);
    if (table === "polya_course_policies") return Response.json([{ mode: "open" }]);
    const ids = (query.get("id") ?? "").slice(4, -1).split(",");
    const rows = ids.map((id) => table === "polya_sources" ? source(id) : label(Number(id.slice(-12)) - 1000));
    return page(rows, ids.length);
  });
  const rows = await savedPassages(db, { ...params, bookmarks: Array.from({ length: 200 }, (_, i) => mark(i)) });
  assert.equal(rows.length, 200);
  assert.equal(reads, 11);
});

test("a file Polya is holding off on says when it will be read", () => {
  const now = Date.parse("2026-12-25T19:00:00Z");
  const wait = (minutes: number, status = "queued") => waitTime({ status, next_attempt_at: new Date(now + minutes * 60_000).toISOString() }, now);
  assert.equal(wait(300), "in about 5 hours");
  assert.equal(wait(61), "in about an hour");
  assert.equal(wait(42), "in about 40 minutes");
  assert.equal(wait(2), null);
  assert.equal(wait(300, "ready"), null);
});
