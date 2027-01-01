import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { runCheckDependencyVulnerabilities } from "./checkDependencyVulnerabilities.js";

function writeVuln(dbDir: string, ecosystem: string, fileName: string, name: string, fixed: string): void {
  const dir = path.join(dbDir, ecosystem);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, fileName),
    JSON.stringify({
      id: fileName.replace(".json", ""),
      summary: "Vulnerabilidade de teste",
      affected: [{ package: { ecosystem, name }, ranges: [{ type: "SEMVER", events: [{ introduced: "0" }, { fixed }] }] }],
    }),
    "utf8",
  );
}

function makeProject(
  rootDir: string,
  opts: {
    vulnerabilityCheck?: { enabled: boolean; dbPath?: string };
    extraDependency?: { name: string; version: string };
  } = {},
): string {
  const repoDir = path.join(rootDir, "service-a");
  fs.mkdirSync(repoDir, { recursive: true });
  const dependencies: Record<string, string> = { lodash: "4.17.15" };
  if (opts.extraDependency) dependencies[opts.extraDependency.name] = opts.extraDependency.version;
  fs.writeFileSync(
    path.join(repoDir, "package.json"),
    JSON.stringify({ name: "service-a", version: "1.0.0", dependencies }),
    "utf8",
  );

  const configDir = path.join(rootDir, ".traceability");
  fs.mkdirSync(configDir, { recursive: true });
  const configPath = path.join(configDir, "config.json");
  fs.writeFileSync(
    configPath,
    JSON.stringify({
      groupId: "meu-grupo",
      repos: [{ id: "service-a", path: "./service-a", coordinates: [] }],
      ...(opts.vulnerabilityCheck ? { vulnerabilityCheck: opts.vulnerabilityCheck } : {}),
    }),
    "utf8",
  );
  return configPath;
}

test("runCheckDependencyVulnerabilities lança erro claro quando vulnerabilityCheck não está habilitado", () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "vulncheck-"));
  const configPath = makeProject(rootDir);

  assert.throws(() => runCheckDependencyVulnerabilities({ configPath }), /desativada/);

  fs.rmSync(rootDir, { recursive: true, force: true });
});

test("runCheckDependencyVulnerabilities lança erro claro quando o espelho local está vazio/ausente", () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "vulncheck-"));
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "vulndb-vazio-"));
  const configPath = makeProject(rootDir, { vulnerabilityCheck: { enabled: true, dbPath: dbDir } });

  assert.throws(() => runCheckDependencyVulnerabilities({ configPath }), /vazio ou não encontrado/);

  fs.rmSync(rootDir, { recursive: true, force: true });
  fs.rmSync(dbDir, { recursive: true, force: true });
});

test("runCheckDependencyVulnerabilities encontra e reporta um match real do espelho local", () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "vulncheck-"));
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "vulndb-"));
  writeVuln(dbDir, "npm", "GHSA-lodash-0001.json", "lodash", "4.17.21");
  const configPath = makeProject(rootDir, { vulnerabilityCheck: { enabled: true, dbPath: dbDir } });

  const result = runCheckDependencyVulnerabilities({ configPath });

  assert.equal(result.totalMatches, 1);
  assert.equal(result.byRepo.length, 1);
  assert.equal(result.byRepo[0].repoId, "service-a");
  assert.equal(result.byRepo[0].matches[0].vulnerabilityId, "GHSA-lodash-0001");

  fs.rmSync(rootDir, { recursive: true, force: true });
  fs.rmSync(dbDir, { recursive: true, force: true });
});

test("runCheckDependencyVulnerabilities nunca reporta uma dependência interna do próprio grupo, mesmo com entrada pra ela no espelho local", () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "vulncheck-"));
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "vulndb-"));
  // Planta uma vulnerabilidade pro nome de um repo-IRMÃO do mesmo grupo — nunca deveria aparecer,
  // nem a dependência interna chega a ser consultada contra o índice.
  writeVuln(dbDir, "npm", "GHSA-interno-0001.json", "shared-lib-interna", "2.0.0");

  const configPath = makeProject(rootDir, {
    vulnerabilityCheck: { enabled: true, dbPath: dbDir },
    extraDependency: { name: "shared-lib-interna", version: "1.0.0" },
  });
  const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
  config.repos.push({
    id: "shared-lib-interna",
    path: "./shared-lib-interna",
    coordinates: [],
  });
  fs.writeFileSync(configPath, JSON.stringify(config), "utf8");
  const siblingDir = path.join(rootDir, "shared-lib-interna");
  fs.mkdirSync(siblingDir, { recursive: true });
  fs.writeFileSync(path.join(siblingDir, "package.json"), JSON.stringify({ name: "shared-lib-interna", version: "1.0.0" }), "utf8");

  const result = runCheckDependencyVulnerabilities({ configPath });

  assert.equal(result.totalMatches, 0);
  assert.deepEqual(result.byRepo, []);

  fs.rmSync(rootDir, { recursive: true, force: true });
  fs.rmSync(dbDir, { recursive: true, force: true });
});
