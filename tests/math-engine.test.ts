import { test } from "node:test";
import assert from "node:assert/strict";

import { renderTex } from "../src/lib/math-engine.ts";

const broken = (html: string) => html.includes("#cc0000") || html.includes("katex-error");

test("chemistry is typeset, not shown as red code", () => {
  for (const tex of [
    "\\ce{CH3COOH + H2O <=> CH3COO- + H3O+}",
    "K_a = \\frac{[\\ce{CH3COO-}][\\ce{H3O+}]}{[\\ce{CH3COOH}]}",
    "\\ce{^{227}_{90}Th+}",
    "\\pu{1.2e3 kJ mol-1}",
    "[\\text{\\ce{H3O+} at \\pu{25 °C}}]",
    "\\ce{2MnO4- + 5C2O4^2- + 16H+ ->[H2SO4][\\Delta] 2Mn^2+ + 10CO2 ^ + 8H2O}",
    "\\begin{aligned}\\ce{HA &-> H+ + A-}\\\\ \\ce{HB+ &<=>> H+ + B}\\\\ \\ce{C6H5CH2CH(NH2)COOH + NaOH &-> C6H5CH2CH(NH2)COONa + H2O}\\end{aligned}",
  ]) assert.equal(broken(renderTex(tex, true)), false, tex);
});

test("a malformed formula still can't break the page or open a link", () => {
  assert.equal(broken(renderTex("\\frac{1}{", false)), true);
  assert.equal(renderTex("\\href{https://example.com}{x}", false).includes("<a "), false);
});

test("a formula that redefines a command changes nothing for the next one", () => {
  renderTex("\\gdef\\ce#1{\\nope}", false);
  assert.equal(broken(renderTex("\\ce{Na+}", false)), false);
});
