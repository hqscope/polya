import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { sendWithRetry } from "../agent/lib/send.ts";
import { claimsFrom, CLAIMS_ATTRIBUTE } from "../agent/lib/student.ts";

describe("sendWithRetry", () => {
  async function run(failures: { retryable?: boolean }[]) {
    const waits: number[] = [];
    let tries = 0;
    const outcome = await sendWithRetry(
      async () => {
        const failure = failures[tries++];
        if (failure) throw Object.assign(new Error("photon"), failure);
      },
      async (ms) => void waits.push(ms),
    ).then(
      () => "sent",
      () => "failed",
    );
    return { outcome, tries, waits };
  }

  it("sends once when it works", async () => {
    assert.deepEqual(await run([]), { outcome: "sent", tries: 1, waits: [] });
  });

  it("tries again when the provider says it's safe to", async () => {
    assert.deepEqual(await run([{ retryable: true }]), { outcome: "sent", tries: 2, waits: [1000] });
  });

  it("gives up after three tries", async () => {
    assert.deepEqual(await run([{ retryable: true }, { retryable: true }, { retryable: true }]), { outcome: "failed", tries: 3, waits: [1000, 4000] });
  });

  it("never repeats a send that may have gone out", async () => {
    assert.equal((await run([{ retryable: false }])).tries, 1);
    assert.equal((await run([{}])).tries, 1);
  });
});

describe("claimsFrom", () => {
  it("reads the reminders a loop turn is about", () => {
    assert.deepEqual(claimsFrom({ current: { authenticator: "polya-check-ins", attributes: { [CLAIMS_ATTRIBUTE]: ["reminder:7"] } } }), ["reminder:7"]);
  });

  it("is empty for a student's own message", () => {
    assert.deepEqual(claimsFrom({ current: { authenticator: "photon", attributes: {} } }), []);
    assert.deepEqual(claimsFrom({ current: { authenticator: "photon", attributes: { [CLAIMS_ATTRIBUTE]: ["reminder:7"] } } }), []);
    assert.deepEqual(claimsFrom(null), []);
  });
});
