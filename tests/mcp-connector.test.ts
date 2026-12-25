import { test } from "node:test";
import assert from "node:assert/strict";

import {
  mcpResourceUrl,
  protectedResourceMetadata,
  wwwAuthenticateHeader,
  authorizationServerMetadataUrl,
} from "../src/lib/mcp/config.ts";
import {
  courseLine,
  locationOf,
  searchFailureMessage,
  toRulesResult,
  toSearchResult,
  searchText,
} from "../src/lib/mcp/format.ts";
import { AI_BUSY_POLYA_SEARCH } from "../src/lib/ai-busy.ts";
import type { CourseRow, SearchHit } from "../src/lib/mcp/data.ts";

const course: CourseRow = {
  id: "11111111-2222-3333-4444-555555555555",
  name: "Data 100",
  code: "DATA C100",
  term_name: "Fall 2026",
  import_status: "complete",
};

function hit(overrides: Partial<SearchHit>): SearchHit {
  return {
    n: 1,
    unit_id: "unit-secret-id",
    title: "Lecture 7: Gradient descent",
    unit_type: "pdf_chunk",
    page_start: 4,
    page_end: 5,
    t_start_ms: null,
    t_end_ms: null,
    snippet: "Short snippet.",
    ...overrides,
  };
}

test("protected-resource metadata names /mcp and the Supabase auth issuer", () => {
  const meta = protectedResourceMetadata();
  assert.equal(meta.resource, mcpResourceUrl());
  assert.ok(meta.resource.endsWith("/mcp"));
  assert.equal(meta.authorization_servers.length, 1);
  assert.ok(meta.authorization_servers[0]!.endsWith("/auth/v1"));
  assert.match(wwwAuthenticateHeader(), /^Bearer resource_metadata="https:\/\/.+\/\.well-known\/oauth-protected-resource\/mcp"$/);
  assert.match(authorizationServerMetadataUrl(), /\/\.well-known\/oauth-authorization-server\/auth\/v1$/);
});

test("rules result reports the mode and leaves assignment rules empty for now", () => {
  const result = toRulesResult(course, "practice");
  assert.equal(result.label, "Practice");
  assert.ok(result.not_allowed.length > 0);
  assert.deepEqual(result.assignment_rules, []);
  assert.ok(result.how_to_help.length >= 3);
  assert.ok(result.open_in_polya.endsWith(`/app/courses/${course.id}`));
});

test("search result carries no unit ids and prefers the longer passage", () => {
  const hits = [hit({}), hit({ n: 2, unit_id: "other", t_start_ms: 65_000, t_end_ms: 130_000, page_start: null, page_end: null })];
  const result = toSearchResult(course, "guided", hits, new Map([["unit-secret-id", "Full passage text."]]));
  const serialized = JSON.stringify(result) + searchText(result);
  assert.ok(!serialized.includes("unit-secret-id"));
  assert.equal(result.passages[0]!.text, "Full passage text.");
  assert.equal(result.passages[1]!.text, "Short snippet.");
  assert.equal(result.passages[1]!.location, "lecture 1:05–2:10");
  assert.ok(result.rules_summary.startsWith("Guided mode (current as of this search"));
});

test("location labels", () => {
  assert.equal(locationOf(hit({})), "pages 4–5");
  assert.equal(locationOf(hit({ page_end: 4 })), "page 4");
  assert.equal(locationOf(hit({ page_start: null, page_end: null, unit_type: "page_chunk" })), "page chunk");
});

test("search failures: busy is matched on the code and uses the shared search copy", () => {
  const busy = { error: "Things are busier than usual right now. Try again in a little while.", code: "busy" };
  assert.equal(searchFailureMessage(503, busy), AI_BUSY_POLYA_SEARCH);
  // An unrelated 503 (no busy code) is a plain failure, not a busy period.
  assert.equal(searchFailureMessage(503, null), "Search failed. Try again in a moment.");
  assert.equal(searchFailureMessage(503, { code: "internal" }), "Search failed. Try again in a moment.");
  assert.match(searchFailureMessage(429, { code: "rate_limited" }), /search limit/);
  assert.match(searchFailureMessage(400, { code: "bad_request" }), /2,000 characters/);
  assert.equal(searchFailureMessage(500, null), "Search failed. Try again in a moment.");
});

test("an unfinished course says why, instead of loading forever", () => {
  assert.equal(courseLine(course), `Data 100 (Fall 2026): ${course.id}`);
  assert.match(courseLine({ ...course, import_status: "importing" }), /still loading/);
  assert.match(courseLine({ ...course, import_status: "failed" }), /didn't load/);
  assert.match(courseLine({ ...course, import_status: "idle" }), /no materials loaded yet/);
});

test("a search with no results says what to try next", () => {
  const empty = toSearchResult(course, "guided", [], new Map());
  assert.match(searchText(empty), /Nothing in Data 100 matched that search\. Different words may find it/);
  assert.match(searchText(empty, "importing"), /still loading/);
  assert.match(searchText(empty, "complete", true), /Answer keys are left out/);
});
