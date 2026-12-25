import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";

import type { SupabaseClient } from "@supabase/supabase-js";

import { chooseDocument, type StudentPdf } from "../agent/lib/documents.ts";
import { KEY_CHECK_ONLY, keyIsClosed } from "../agent/lib/material-access.ts";
import { searchResultText } from "../agent/lib/search-format.ts";
import { searchCourseMaterials } from "../agent/lib/search.ts";
import type { PolicyMode } from "../agent/lib/study-rules.ts";

const SHARED = new URL("../../supabase/functions/_shared/", import.meta.url);

describe("answer keys", { skip: !existsSync(SHARED) && "polya source not present" }, () => {
  for (const file of ["content-roles.ts", "material-access.ts"]) {
    it(`follow the course library's own rule (${file} is the same file)`, () => {
      const copy = readFileSync(new URL(`../agent/lib/${file}`, import.meta.url), "utf8");
      assert.equal(copy === readFileSync(new URL(file, SHARED), "utf8"), true, `copy supabase/functions/_shared/${file} to imessage/agent/lib`);
    });
  }

  it("are closed in Guided, Practice and when the mode isn't known", () => {
    for (const mode of ["guided", "practice", null, "bogus"]) {
      assert.equal(keyIsClosed({ title: "ps4_solutions.pdf", content_role: "material" }, mode), true);
      assert.equal(keyIsClosed({ title: "week4.pdf", content_role: "solution_key" }, mode), true);
      assert.equal(keyIsClosed({ title: "Chapter 12: Solutions", content_role: "material" }, mode), false);
    }
    for (const mode of ["open", "review"]) assert.equal(keyIsClosed({ title: "ps4_solutions.pdf" }, mode), false);
  });
});

// The table every suite checks its own routes against; it lives with the web app's tests.
const TABLE = new URL("../../tests/helpers/answer-key-table.ts", import.meta.url);

describe("answer keys by text, mode by mode", { skip: !existsSync(TABLE) && "polya source not present" }, () => {
  type KeyFile = { title: string; module_name: null; folder_path: null; content_role: string };
  const STUDENT = "11111111-1111-4111-8111-111111111111";
  const signed: string[] = [];

  function database(mode: PolicyMode, file: KeyFile, text: string): SupabaseClient {
    const unit = {
      unit_id: "u1", source_id: "s1", unit_type: "chunk", content_role: file.content_role, ordinal: 1, heading_path: null, title: file.title,
      page_start: 2, page_end: 2, t_start_ms: null, t_end_ms: null, procedure_id: null, step_number: null, content: text, score: 0.9,
    };
    const tables: Record<string, unknown[]> = {
      polya_courses: [{ id: "c1", name: "Data 100", code: null, term_name: null, import_status: "complete" }],
      polya_course_policies: [{ mode }],
      polya_sources: [{ id: "s1", canvas_url: "https://canvas.test/key", storage_path: "x/key.pdf", source_kind: "pdf", ...file }],
    };
    const from = (table: string) => {
      const query: object = new Proxy({}, {
        get: (_, name) =>
          name === "then" ? (done: (value: unknown) => void) => done({ data: tables[table], error: null })
          : name === "maybeSingle" ? async () => ({ data: tables[table]?.[0] ?? null, error: null })
          : () => query,
      });
      return query;
    };
    const rpc = async (name: string, args: { p_exclude_roles?: string[] }) => ({
      error: null,
      data: name === "claim_rate_limit" ? true
        : name === "increment_usage_daily" ? 1
        : args.p_exclude_roles?.includes(file.content_role) ? [] : [unit],
    });
    const storage = { from: () => ({ createSignedUrls: async (paths: string[]) => {
      signed.push(...paths);
      return { data: paths.map((path) => ({ path, signedUrl: `https://files.test/${path}` })), error: null };
    } }) };
    return { from, rpc, storage } as unknown as SupabaseClient;
  }

  it("matches the table for search passages, links and files", async () => {
    delete process.env.GEMINI_API_KEY;
    const { ANSWER_KEYS, KEY_FILES, KEY_MODES, KEY_TEXT } = (await import(TABLE.href)) as {
      ANSWER_KEYS: Record<PolicyMode, { read: boolean; note: boolean; open: boolean }>;
      KEY_FILES: KeyFile[];
      KEY_MODES: PolicyMode[];
      KEY_TEXT: string;
    };
    for (const mode of KEY_MODES) {
      for (const file of KEY_FILES) {
        signed.length = 0;
        const result = await searchCourseMaterials(database(mode, file, KEY_TEXT), STUDENT, "Data 100", "slope");
        const text = searchResultText(result);
        const pdf: StudentPdf = { id: "s1", storage_path: "x/key.pdf", page_count: 3, course_id: "c1", mode, ...file };
        assert.deepEqual(
          {
            read: text.includes(KEY_TEXT),
            note: text.includes(`${KEY_CHECK_ONLY} If you cite it, write only "Answer key, closed in Guided".\n${KEY_TEXT}`),
            open: text.includes("Link: https://files.test/x/key.pdf"),
            signed: signed.length > 0,
            sent: !("status" in chooseDocument([pdf], "ps4")),
            saysWithheld: text.includes("Answer keys are left out"),
          },
          { ...ANSWER_KEYS[mode], signed: ANSWER_KEYS[mode].open, sent: ANSWER_KEYS[mode].open, saysWithheld: !ANSWER_KEYS[mode].read },
          `${mode} ${file.title}`,
        );
      }
    }
  });
});
