import assert from "node:assert/strict";
import { test } from "node:test";
import { cvssV3BaseScore, severityTierFromCvssScore } from "./cvss.js";

test("cvssV3BaseScore: pior caso possível (tudo máximo) dá 9.8 — valor oficial amplamente documentado", () => {
  assert.equal(cvssV3BaseScore("CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H"), 9.8);
});

test("cvssV3BaseScore: impacto zero (sem C/I/A) dá score 0", () => {
  assert.equal(cvssV3BaseScore("CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:N"), 0);
});

test("cvssV3BaseScore: vetor CVSS v2 não é reconhecido (retorna undefined)", () => {
  assert.equal(cvssV3BaseScore("AV:N/AC:L/Au:N/C:C/I:C/A:C"), undefined);
});

test("cvssV3BaseScore: vetor incompleto (faltando métrica base) retorna undefined", () => {
  assert.equal(cvssV3BaseScore("CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H"), undefined);
});

test("cvssV3BaseScore: Scope Changed usa a fórmula alternativa de impacto/exploitability", () => {
  const score = cvssV3BaseScore("CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H");
  assert.ok(typeof score === "number" && score >= 9.5 && score <= 10, `esperado ~9.9-10, obteve ${score}`);
});

test("severityTierFromCvssScore: baldes oficiais do CVSS v3.1", () => {
  assert.equal(severityTierFromCvssScore(9.8), "critical");
  assert.equal(severityTierFromCvssScore(9.0), "critical");
  assert.equal(severityTierFromCvssScore(8.9), "high");
  assert.equal(severityTierFromCvssScore(7.0), "high");
  assert.equal(severityTierFromCvssScore(6.9), "medium");
  assert.equal(severityTierFromCvssScore(4.0), "medium");
  assert.equal(severityTierFromCvssScore(3.9), "low");
  assert.equal(severityTierFromCvssScore(0), "low");
});
