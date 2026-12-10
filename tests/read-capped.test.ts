import { test } from "node:test";
import assert from "node:assert/strict";

import { readCapped, ResponseTooLargeError } from "../supabase/functions/_shared/safe-fetch.ts";

// A body streamed in many small chunks, like a real download.
function streamed(bytes: Uint8Array, chunk: number, headers: Record<string, string> = {}): Response {
  let offset = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.byteLength) return controller.close();
      controller.enqueue(bytes.slice(offset, offset + chunk));
      offset += chunk;
    },
  });
  return new Response(body, { headers });
}

const sample = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 31) % 251);

test("readCapped: many small chunks come back byte for byte, with or without a declared length", async () => {
  const bytes = sample(300_000);
  const undeclared = await readCapped(streamed(bytes, 4_000), 1_000_000);
  assert.deepEqual(undeclared, bytes);
  assert.equal(undeclared.buffer.byteLength, bytes.byteLength);
  const declared = await readCapped(streamed(bytes, 4_000, { "Content-Length": String(bytes.byteLength) }), 1_000_000);
  assert.deepEqual(declared, bytes);
});

test("readCapped: a body over the cap is refused, declared or not", async () => {
  const bytes = sample(10_000);
  await assert.rejects(readCapped(streamed(bytes, 1_000), 9_999), ResponseTooLargeError);
  await assert.rejects(
    readCapped(streamed(bytes, 1_000, { "Content-Length": "10000" }), 9_999),
    ResponseTooLargeError,
  );
});

test("readCapped: a declared length that is too small still reads the whole body", async () => {
  const bytes = sample(5_000);
  assert.deepEqual(await readCapped(streamed(bytes, 700, { "Content-Length": "10" }), 10_000), bytes);
});

test("readCapped: an empty body is empty", async () => {
  assert.equal((await readCapped(streamed(new Uint8Array(), 10), 100)).byteLength, 0);
});
