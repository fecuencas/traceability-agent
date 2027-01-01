import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { analyzeGroupWithRemoteDiscovery } from "./groupAnalysisRemote.js";

function makeProject(rootDir: string, remoteDiscovery?: { enabled: boolean; allowedOwners: string[] }): string {
  const repoDir = path.join(rootDir, "seed-repo");
  fs.mkdirSync(repoDir, { recursive: true });
  fs.writeFileSync(
    path.join(repoDir, "package.json"),
    JSON.stringify({ name: "seed-repo", version: "1.0.0", dependencies: { "shared-lib": "1.0.0" } }),
    "utf8",
  );
  const configDir = path.join(rootDir, ".traceability");
  fs.mkdirSync(configDir, { recursive: true });
  const configPath = path.join(configDir, "config.json");
  fs.writeFileSync(
    configPath,
    JSON.stringify({
      groupId: "grupo-teste",
      repos: [{ id: "seed-repo", path: "./seed-repo", coordinates: [] }],
      ...(remoteDiscovery ? { remoteDiscovery } : {}),
    }),
    "utf8",
  );
  return configPath;
}

test("analyzeGroupWithRemoteDiscovery: sem remoteDiscovery habilitado, devolve exatamente o mesmo resultado de analyzeGroup (zero rede)", async () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "remote-analysis-"));
  const configPath = makeProject(rootDir);

  const result = await analyzeGroupWithRemoteDiscovery(configPath, {
    resolveViaRegistry: async () => {
      throw new Error("não deveria ser chamado");
    },
  });

  assert.equal(result.repos.length, 1);
  assert.equal(result.repos[0].repoId, "seed-repo");
  fs.rmSync(rootDir, { recursive: true, force: true });
});

test("analyzeGroupWithRemoteDiscovery: expande via registry, usa o nome do repo do GitHub como repoId (não a coordinate crua)", async () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "remote-analysis-"));
  const configPath = makeProject(rootDir, { enabled: true, allowedOwners: ["acme"] });

  const result = await analyzeGroupWithRemoteDiscovery(configPath, {
    resolveViaRegistry: async (coordinate) => (coordinate === "shared-lib" ? { owner: "acme", repo: "shared-lib-repo" } : undefined),
    discoverViaOwnerProbe: async () => undefined,
    fetchAndAnalyze: async (ref) => ({
      repoId: ref.repo,
      repoPath: `/tmp/${ref.repo}`,
      language: "node",
      buildSystem: "npm",
      coordinates: { packageName: "shared-lib", version: "1.0.0" },
      scannedAt: new Date(0).toISOString(),
      signals: [],
    }),
  });

  assert.equal(result.repos.length, 2);
  const discoveredRepo = result.repos.find((r) => r.repoId !== "seed-repo");
  assert.equal(discoveredRepo?.repoId, "shared-lib-repo"); // não "shared-lib" (a coordinate crua)
  assert.equal(result.snapshot.edges.some((e) => e.target === "shared-lib-repo"), true);
  fs.rmSync(rootDir, { recursive: true, force: true });
});

test("analyzeGroupWithRemoteDiscovery: nada descoberto (resolvers vazios) devolve o mesmo resultado de analyzeGroup", async () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "remote-analysis-"));
  const configPath = makeProject(rootDir, { enabled: true, allowedOwners: ["acme"] });

  const result = await analyzeGroupWithRemoteDiscovery(configPath, {
    resolveViaRegistry: async () => undefined,
    discoverViaOwnerProbe: async () => undefined,
  });

  assert.equal(result.repos.length, 1);
  fs.rmSync(rootDir, { recursive: true, force: true });
});
