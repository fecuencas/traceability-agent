import assert from "node:assert/strict";
import { test } from "node:test";
import { compareVersions, isVersionAffected, isVersionInRange } from "./versionRange.js";

test("compareVersions: numérico simples", () => {
  assert.ok(compareVersions("1.2.3", "1.2.4") < 0);
  assert.ok(compareVersions("2.0.0", "1.9.9") > 0);
  assert.equal(compareVersions("1.2.3", "1.2.3"), 0);
});

test("compareVersions: segmento faltante vale 0 ('1.2' == '1.2.0')", () => {
  assert.equal(compareVersions("1.2", "1.2.0"), 0);
  assert.ok(compareVersions("1.2", "1.2.1") < 0);
});

test("compareVersions: release vence pre-release na mesma posição ('1.0.0' > '1.0.0-rc1')", () => {
  assert.ok(compareVersions("1.0.0-rc1", "1.0.0") < 0);
  assert.ok(compareVersions("1.0.0", "1.0.0-rc1") > 0);
});

test("isVersionInRange: introduced '0' + fixed — afetado antes do fix, não afetado no fix e depois", () => {
  const events = [{ introduced: "0" }, { fixed: "4.17.21" }];
  assert.equal(isVersionInRange("4.17.15", events), true);
  assert.equal(isVersionInRange("4.17.21", events), false);
  assert.equal(isVersionInRange("4.17.22", events), false);
});

test("isVersionInRange: introduced específico — versão anterior não é afetada", () => {
  const events = [{ introduced: "2.0.0" }, { fixed: "2.5.0" }];
  assert.equal(isVersionInRange("1.9.0", events), false);
  assert.equal(isVersionInRange("2.0.0", events), true);
  assert.equal(isVersionInRange("2.4.9", events), true);
});

test("isVersionInRange: last_affected é inclusivo (a própria versão ainda é afetada)", () => {
  const events = [{ introduced: "1.0.0" }, { last_affected: "1.2.5" }];
  assert.equal(isVersionInRange("1.2.5", events), true);
  assert.equal(isVersionInRange("1.2.6", events), false);
});

test("isVersionInRange: limit trata fronteira como não-afetada (conservador)", () => {
  const events = [{ introduced: "1.0.0" }, { limit: "1.5.0" }];
  assert.equal(isVersionInRange("1.4.9", events), true);
  assert.equal(isVersionInRange("1.5.0", events), false);
});

test("isVersionInRange: múltiplas janelas introduced/fixed na mesma faixa", () => {
  const events = [{ introduced: "1.0.0" }, { fixed: "1.5.0" }, { introduced: "2.0.0" }, { fixed: "2.1.0" }];
  assert.equal(isVersionInRange("1.2.0", events), true);
  assert.equal(isVersionInRange("1.6.0", events), false);
  assert.equal(isVersionInRange("2.0.5", events), true);
  assert.equal(isVersionInRange("2.1.0", events), false);
});

test("isVersionAffected: lista explícita de versões (sem ranges)", () => {
  assert.equal(isVersionAffected("1.2.3", { package: { ecosystem: "npm", name: "x" }, versions: ["1.2.3", "1.2.4"] }), true);
  assert.equal(isVersionAffected("1.2.5", { package: { ecosystem: "npm", name: "x" }, versions: ["1.2.3", "1.2.4"] }), false);
});

test("isVersionAffected: sem ranges nem versions -> nunca afetado", () => {
  assert.equal(isVersionAffected("1.2.3", { package: { ecosystem: "npm", name: "x" } }), false);
});
