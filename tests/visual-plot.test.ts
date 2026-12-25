import { test } from "node:test";
import assert from "node:assert/strict";

import { formatTick, niceTicks } from "../src/lib/visual-plot.ts";

test("every tick on an axis gets its own true label", () => {
  for (const [min, max] of [[100000, 240000], [20000, 20006], [0, 1], [-3, 3], [1234560, 1234566], [0.0001, 0.0009]] as const) {
    const ticks = niceTicks(min, max, 6);
    const labels = ticks.map((t) => formatTick(t, ticks[1]! - ticks[0]!));
    assert.equal(new Set(labels).size, ticks.length, labels.join(" "));
    labels.forEach((label, i) => assert.ok(Math.abs(Number(label) - ticks[i]!) < 1e-9 * Math.max(1, max), `${label} for ${ticks[i]}`));
  }
});

test("labels stay short and free of float noise", () => {
  assert.equal(formatTick(0), "0");
  assert.equal(formatTick(0.1 + 0.2), "0.3");
  assert.equal(formatTick(125000), "1.25e+5");
  assert.equal(formatTick(200000), "2e+5");
  assert.equal(formatTick(20003), "20003");
  assert.equal(formatTick(1 / 3), "0.33333");
});
