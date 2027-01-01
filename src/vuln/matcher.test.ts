import assert from "node:assert/strict";
import { test } from "node:test";
import type { OsvVulnerability, PackageDependency } from "./types.js";
import { matchDependenciesAgainstDb, matchDependencyAgainstVulnerabilities, vulnDbIndexKey } from "./matcher.js";

function makeDependency(overrides: Partial<PackageDependency> = {}): PackageDependency {
  return {
    ecosystem: "npm",
    name: "lodash",
    version: "4.17.15",
    evidence: { file: "package.json", snippet: '"lodash": "4.17.15"' },
    ...overrides,
  };
}

function makeVuln(overrides: Partial<OsvVulnerability> = {}): OsvVulnerability {
  return {
    id: "GHSA-test-0001",
    summary: "Prototype pollution",
    severity: [{ type: "CVSS_V3", score: "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H" }],
    affected: [
      {
        package: { ecosystem: "npm", name: "lodash" },
        ranges: [{ type: "SEMVER", events: [{ introduced: "0" }, { fixed: "4.17.21" }] }],
      },
    ],
    ...overrides,
  };
}

test("matchDependencyAgainstVulnerabilities: versão vulnerável gera um match com severidade e fixedVersion", () => {
  const matches = matchDependencyAgainstVulnerabilities(makeDependency(), [makeVuln()]);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].vulnerabilityId, "GHSA-test-0001");
  assert.equal(matches[0].severity, "critical");
  assert.equal(matches[0].fixedVersion, "4.17.21");
});

test("matchDependencyAgainstVulnerabilities: versão já corrigida não gera match", () => {
  const matches = matchDependencyAgainstVulnerabilities(makeDependency({ version: "4.17.21" }), [makeVuln()]);
  assert.deepEqual(matches, []);
});

test("matchDependencyAgainstVulnerabilities: ecossistema diferente não casa mesmo com nome igual", () => {
  const matches = matchDependencyAgainstVulnerabilities(makeDependency({ ecosystem: "PyPI" }), [makeVuln()]);
  assert.deepEqual(matches, []);
});

test("matchDependencyAgainstVulnerabilities: sem CVSS_V3 reconhecível cai no default 'medium'", () => {
  const vuln = makeVuln({ severity: [{ type: "CVSS_V2", score: "AV:N/AC:L/Au:N/C:C/I:C/A:C" }] });
  const matches = matchDependencyAgainstVulnerabilities(makeDependency(), [vuln]);
  assert.equal(matches[0].severity, "medium");
});

test("matchDependencyAgainstVulnerabilities: uma dependência pode bater com múltiplas vulnerabilidades", () => {
  const second = makeVuln({ id: "GHSA-test-0002", affected: [{ package: { ecosystem: "npm", name: "lodash" }, ranges: [{ type: "SEMVER", events: [{ introduced: "0" }, { fixed: "4.17.20" }] }] }] });
  const matches = matchDependencyAgainstVulnerabilities(makeDependency(), [makeVuln(), second]);
  assert.equal(matches.length, 2);
  assert.deepEqual(matches.map((m) => m.vulnerabilityId).sort(), ["GHSA-test-0001", "GHSA-test-0002"]);
});

test("matchDependenciesAgainstDb: cruza contra o índice, ignora dependência sem entrada no índice", () => {
  const db = new Map([[vulnDbIndexKey("npm", "lodash"), [makeVuln()]]]);
  const deps = [makeDependency(), makeDependency({ name: "left-pad", version: "1.0.0" })];
  const matches = matchDependenciesAgainstDb(deps, db);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].packageName, "lodash");
});

test("matchDependenciesAgainstDb: índice vazio não gera nenhum match", () => {
  assert.deepEqual(matchDependenciesAgainstDb([makeDependency()], new Map()), []);
});
