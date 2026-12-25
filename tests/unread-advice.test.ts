import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { KNOWN_REASONS, OLD_STORAGE_FULL, unreadAdvice } from "../src/lib/unread-advice.ts";
import { DRIVE_COPY } from "../supabase/functions/_shared/drive-grant.ts";
import { STORAGE_FULL_MESSAGE } from "../supabase/functions/_shared/storage-quota.ts";
import {
  IMAGE_TOO_LARGE_MESSAGE, MAX_UPLOAD_PAGES, UPLOAD_NOT_PDF_MESSAGE, UPLOAD_TOO_LARGE_MESSAGE, UPLOAD_TOO_MANY_PAGES_MESSAGE,
} from "../supabase/functions/_shared/upload-checks.ts";
import { WEB_COPY } from "../supabase/functions/_shared/web-sources.ts";

const file = (status: string, error: string | null = null, origin = "upload_file") => ({ status, error, origin });

test("only files Polya tried and couldn't read get advice", () => {
  for (const status of ["ready", "queued", "parsing", "skipped"]) assert.equal(unreadAdvice(file(status, "x")), null);
});

test("a file that can't be read as it is says what to change, without offering the same try again", () => {
  for (const reason of [UPLOAD_TOO_LARGE_MESSAGE, UPLOAD_TOO_MANY_PAGES_MESSAGE, UPLOAD_NOT_PDF_MESSAGE, IMAGE_TOO_LARGE_MESSAGE]) {
    const advice = unreadAdvice(file("failed", reason))!;
    assert.ok(advice.text.startsWith(reason), advice.text);
    assert.equal(advice.retry, false);
  }
});

test("a passing problem can be tried again", () => {
  const full = unreadAdvice(file("failed", STORAGE_FULL_MESSAGE))!;
  assert.deepEqual(full, { text: STORAGE_FULL_MESSAGE, retry: true, removable: true });
  assert.deepEqual(unreadAdvice(file("failed", OLD_STORAGE_FULL)), full);
  assert.match(unreadAdvice(file("failed", "Your Canvas access token stopped working.", "canvas_file"))!.text, /Reconnect Canvas/);
  assert.equal(unreadAdvice(file("needs_ocr"))!.retry, true);
});

test("a file from Google Drive or the course website says what's wrong with it", () => {
  const vague = unreadAdvice(file("failed"))!.text;
  for (const reason of [...Object.values(DRIVE_COPY), ...Object.values(WEB_COPY)]) {
    assert.notEqual(unreadAdvice(file("failed", reason, "drive_file"))!.text, vague, reason);
  }
  const school = unreadAdvice(file("failed", DRIVE_COPY.needsSchoolAccount, "drive_file"))!;
  assert.match(school.text, /Download it from Google Drive/);
  // There's no page to connect Google Drive from yet.
  assert.doesNotMatch(school.text, /connect/i);
  assert.match(unreadAdvice(file("failed", WEB_COPY.fileGone, "site_file"))!.text, /no longer on the course website/);
});

test("an internal error never reaches the student", () => {
  const advice = unreadAdvice(file("failed", "TypeError: Cannot read properties of undefined (reading 'x')"))!;
  assert.doesNotMatch(advice.text, /TypeError|undefined/);
  assert.equal(advice.retry, true);
  assert.deepEqual(unreadAdvice(file("failed")), advice);
});

test("only the student's own uploads can be removed: anything else comes back with the next import", () => {
  assert.equal(unreadAdvice(file("failed", null, "upload_transcript"))!.removable, true);
  for (const origin of ["canvas_file", "site_file", "drive_file", "canvas_media"]) {
    assert.equal(unreadAdvice(file("failed", null, origin))!.removable, false);
  }
});

test("every known reason is still one the importer stores", async () => {
  const shared = new URL("../supabase/functions/_shared/", import.meta.url);
  const importer = (await Promise.all(["process.ts", "upload-checks.ts", "storage-quota.ts", "drive-grant.ts", "web-sources.ts"].map((name) => readFile(new URL(name, shared), "utf8")))).join("\n")
    .replace("${MAX_UPLOAD_PAGES}", String(MAX_UPLOAD_PAGES));
  for (const reason of Object.keys(KNOWN_REASONS)) if (reason !== OLD_STORAGE_FULL) assert.ok(importer.includes(reason), reason);
});
