import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { GroupConfig } from "../config/groupConfig.js";
import type { RepoAnalysisResult } from "../adapters/types.js";
import { computeGroupVulnMatches } from "./groupVulnCheck.js";

function makeConfig(overrides: Partial<GroupConfig> = {}): GroupConfig {
  return { groupId: "grupo-teste", configPath: "/tmp/.traceability/config.json", repos: [], ...overrides };
}

function makeRepo(overrides: Partial<RepoAnalysisResult> = {}): RepoAnalysisResult {
  return {
    repoId: "service-a",
    repoPath: "/tmp/service-a",
    language: "node",
    buildSystem: "npm",
    coordinates: { packageName: "service-a", version: "1.0.0" },
    scannedAt: new Date(0).toISOString(),
    signals: [],
    ...overrides,
  };
}

test("computeGroupVulnMatches: status 'disabled' quando vulnerabilityCheck ausente no config, nunca toca disco", () => {
  const result = computeGroupVulnMatches(makeConfig(), [makeRepo()]);
  assert.deepEqual(result, { status: "disabled", dependenciesChecked: 0, byRepo: [] });
});

test("computeGroupVulnMatches: status 'empty-db' quando o espelho local não existe/está vazio", () => {
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "vulndb-vazio-"));
  const config = makeConfig({ vulnerabilityCheck: { enabled: true, dbPath: dbDir } });
  const result = computeGroupVulnMatches(config, [makeRepo()]);
  assert.equal(result.status, "empty-db");
  assert.deepEqual(result.byRepo, []);
  fs.rmSync(dbDir, { recursive: true, force: true });
});

test("computeGroupVulnMatches: status 'ok' com matches reais quando o espelho tem um registro compatível", () => {
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "vulndb-"));
  fs.mkdirSync(path.join(dbDir, "npm"), { recursive: true });
  fs.writeFileSync(
    path.join(dbDir, "npm", "GHSA-teste.json"),
    JSON.stringify({ id: "GHSA-teste", affected: [{ package: { ecosystem: "npm", name: "lodash" }, ranges: [{ type: "SEMVER", events: [{ introduced: "0" }, { fixed: "4.17.21" }] }] }] }),
    "utf8",
  );
  const config = makeConfig({ vulnerabilityCheck: { enabled: true, dbPath: dbDir } });
  const repo = makeRepo({
    signals: [
      {
        type: "published_artifact_dependency",
        evidence: { file: "package.json", snippet: '"lodash": "4.17.15"' },
        target: { kind: "repo_coordinate", value: "lodash" },
        detectorId: "test",
        confidence: "high",
        version: "4.17.15",
      },
    ],
  });

  const result = computeGroupVulnMatches(config, [repo]);

  assert.equal(result.status, "ok");
  assert.equal(result.dependenciesChecked, 1);
  assert.equal(result.byRepo[0]?.matches[0]?.vulnerabilityId, "GHSA-teste");
  fs.rmSync(dbDir, { recursive: true, force: true });
});

test("computeGroupVulnMatches: dbPathOverride vence o dbPath do config", () => {
  const configDbDir = fs.mkdtempSync(path.join(os.tmpdir(), "vulndb-config-"));
  const overrideDbDir = fs.mkdtempSync(path.join(os.tmpdir(), "vulndb-override-"));
  fs.mkdirSync(path.join(overrideDbDir, "npm"), { recursive: true });
  fs.writeFileSync(
    path.join(overrideDbDir, "npm", "GHSA-teste.json"),
    JSON.stringify({ id: "GHSA-teste", affected: [{ package: { ecosystem: "npm", name: "lodash" }, ranges: [{ type: "SEMVER", events: [{ introduced: "0" }] }] }] }),
    "utf8",
  );
  const config = makeConfig({ vulnerabilityCheck: { enabled: true, dbPath: configDbDir } });
  const repo = makeRepo({
    signals: [
      {
        type: "published_artifact_dependency",
        evidence: { file: "package.json", snippet: "" },
        target: { kind: "repo_coordinate", value: "lodash" },
        detectorId: "test",
        confidence: "high",
        version: "4.17.15",
      },
    ],
  });

  const result = computeGroupVulnMatches(config, [repo], overrideDbDir);

  assert.equal(result.status, "ok");
  assert.equal(result.dbPath, overrideDbDir);
  fs.rmSync(configDbDir, { recursive: true, force: true });
  fs.rmSync(overrideDbDir, { recursive: true, force: true });
});
