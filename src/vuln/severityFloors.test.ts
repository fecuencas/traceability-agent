import assert from "node:assert/strict";
import { test } from "node:test";
import type { SignalEvidence } from "../adapters/types.js";
import { worstVulnSeverityByRepo } from "./severityFloors.js";
import type { RepoVulnMatches, VulnMatch, VulnSeverityTier } from "./types.js";

const evidence: SignalEvidence = { file: "package.json", snippet: "" };

function match(severity: VulnSeverityTier, overrides: Partial<VulnMatch> = {}): VulnMatch {
  return {
    ecosystem: "npm",
    packageName: "lodash",
    version: "4.17.15",
    evidence,
    vulnerabilityId: "GHSA-teste",
    severity,
    ...overrides,
  };
}

test("worstVulnSeverityByRepo: critical vira broken, high vira impacted, medium/low viram warning", () => {
  const byRepo: RepoVulnMatches[] = [
    { repoId: "a", matches: [match("critical")] },
    { repoId: "b", matches: [match("high")] },
    { repoId: "c", matches: [match("medium")] },
    { repoId: "d", matches: [match("low")] },
  ];
  const floors = worstVulnSeverityByRepo(byRepo);
  assert.equal(floors.get("a"), "broken");
  assert.equal(floors.get("b"), "impacted");
  assert.equal(floors.get("c"), "warning");
  assert.equal(floors.get("d"), "warning");
});

test("worstVulnSeverityByRepo: usa o PIOR tier quando um repositório tem várias vulnerabilidades", () => {
  const byRepo: RepoVulnMatches[] = [{ repoId: "a", matches: [match("low"), match("critical"), match("medium")] }];
  const floors = worstVulnSeverityByRepo(byRepo);
  assert.equal(floors.get("a"), "broken");
});

test("worstVulnSeverityByRepo: repositório sem nenhum match não entra no mapa", () => {
  const byRepo: RepoVulnMatches[] = [{ repoId: "a", matches: [] }];
  const floors = worstVulnSeverityByRepo(byRepo);
  assert.equal(floors.has("a"), false);
  assert.equal(floors.size, 0);
});

test("worstVulnSeverityByRepo: lista vazia devolve mapa vazio", () => {
  assert.equal(worstVulnSeverityByRepo([]).size, 0);
});
