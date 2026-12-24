import assert from "node:assert/strict";
import test from "node:test";
import { appearanceCookie, appearancePreference, themeColors } from "../src/lib/appearance.ts";

test("only the two explicit appearance overrides take precedence over the device", () => {
  for (const value of [undefined, "", "device", "Dark", "dark; extra", "light "]) {
    assert.equal(appearancePreference(value), "device");
  }
  for (const value of ["light", "dark"]) assert.equal(appearancePreference(value), value);
});

test("save only the appearance on this app path and remove it when following the device", () => {
  assert.equal(appearanceCookie("dark", true), "polya.appearance=dark; Path=/app; Max-Age=31536000; SameSite=Lax; Secure");
  assert.equal(appearanceCookie("light", false), "polya.appearance=light; Path=/app; Max-Age=31536000; SameSite=Lax");
  assert.equal(appearanceCookie("device", true), "polya.appearance=; Path=/app; Max-Age=0; SameSite=Lax; Secure");
});

test("the browser bar follows device changes unless overridden", () => {
  const device = themeColors("device");
  assert.deepEqual(device, [
    { media: "(prefers-color-scheme: light)", color: "#f7f8f8" },
    { media: "(prefers-color-scheme: dark)", color: "#0f1312" },
  ]);
  assert.ok(themeColors("light").every((entry) => entry.color === device[0].color));
  assert.ok(themeColors("dark").every((entry) => entry.color === device[1].color));
});
