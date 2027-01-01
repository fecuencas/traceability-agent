import assert from "node:assert/strict";
import { test } from "node:test";
import type { IntegrationSignal, RepoAnalysisResult } from "../adapters/types.js";
import { extractPackageDependencies, filterInternalDependencies, relevantEcosystems } from "./extractDependencies.js";

function makeSignal(overrides: Partial<IntegrationSignal> = {}): IntegrationSignal {
  return {
    type: "published_artifact_dependency",
    evidence: { file: "pom.xml", snippet: "<artifactId>lib</artifactId>" },
    target: { kind: "repo_coordinate", value: "com.example:lib" },
    detectorId: "test",
    confidence: "high",
    version: "1.2.3",
    ...overrides,
  };
}

function makeRepo(overrides: Partial<RepoAnalysisResult> = {}): RepoAnalysisResult {
  return {
    repoId: "repo-a",
    repoPath: "/tmp/repo-a",
    language: "java",
    buildSystem: "maven",
    coordinates: { groupId: "com.example", artifactId: "repo-a", version: "1.0.0" },
    scannedAt: new Date(0).toISOString(),
    signals: [],
    ...overrides,
  };
}

test("extractPackageDependencies deriva do sinal published_artifact_dependency, sem reler manifesto", () => {
  const repo = makeRepo({ signals: [makeSignal()] });
  const deps = extractPackageDependencies(repo);
  assert.deepEqual(deps, [
    { ecosystem: "Maven", name: "com.example:lib", version: "1.2.3", evidence: { file: "pom.xml", snippet: "<artifactId>lib</artifactId>" } },
  ]);
});

test("extractPackageDependencies ignora sinal sem versão resolvida (version ausente ou 'unknown')", () => {
  const repo = makeRepo({
    signals: [makeSignal({ version: undefined }), makeSignal({ version: "unknown", target: { kind: "repo_coordinate", value: "com.example:lib2" } })],
  });
  assert.deepEqual(extractPackageDependencies(repo), []);
});

test("extractPackageDependencies ignora sinal de outro tipo (ex: outbound_http) mesmo com target.kind compatível", () => {
  const repo = makeRepo({
    signals: [makeSignal({ type: "outbound_http", target: { kind: "repo_coordinate", value: "com.example:lib" } })],
  });
  assert.deepEqual(extractPackageDependencies(repo), []);
});

test("extractPackageDependencies retorna vazio para linguagem sem ecossistema OSV equivalente (cpp/CMake)", () => {
  const repo = makeRepo({ language: "cpp", buildSystem: "cmake", signals: [makeSignal()] });
  assert.deepEqual(extractPackageDependencies(repo), []);
});

test("extractPackageDependencies mapeia o ecossistema certo por linguagem", () => {
  const cases: Array<[RepoAnalysisResult["language"], string]> = [
    ["java", "Maven"],
    ["kotlin", "Maven"],
    ["node", "npm"],
    ["python", "PyPI"],
    ["ruby", "RubyGems"],
    ["go", "Go"],
    ["csharp", "NuGet"],
    ["php", "Packagist"],
    ["rust", "crates.io"],
  ];
  for (const [language, expectedEcosystem] of cases) {
    const repo = makeRepo({ language, signals: [makeSignal()] });
    const [dep] = extractPackageDependencies(repo);
    assert.equal(dep.ecosystem, expectedEcosystem, language);
  }
});

test("filterInternalDependencies remove dependência cujo nome é a identidade de um repo-irmão do grupo (groupId:artifactId)", () => {
  const deps = [
    { ecosystem: "Maven" as const, name: "com.example:shared-utils", version: "1.0.0", evidence: { file: "pom.xml", snippet: "" } },
    { ecosystem: "Maven" as const, name: "com.fasterxml.jackson.core:jackson-databind", version: "2.15.0", evidence: { file: "pom.xml", snippet: "" } },
  ];
  const siblingRepo = makeRepo({ repoId: "shared-utils", coordinates: { groupId: "com.example", artifactId: "shared-utils", version: "1.0.0" } });
  const filtered = filterInternalDependencies(deps, [siblingRepo]);
  assert.deepEqual(filtered, [deps[1]]);
});

test("filterInternalDependencies remove dependência cujo nome é a identidade de um repo-irmão por packageName (npm/PyPI/etc)", () => {
  const deps = [
    { ecosystem: "npm" as const, name: "internal-shared-lib", version: "1.0.0", evidence: { file: "package.json", snippet: "" } },
    { ecosystem: "npm" as const, name: "lodash", version: "4.17.21", evidence: { file: "package.json", snippet: "" } },
  ];
  const siblingRepo = makeRepo({
    repoId: "internal-shared-lib",
    language: "node",
    buildSystem: "npm",
    coordinates: { packageName: "internal-shared-lib", version: "1.0.0" },
  });
  const filtered = filterInternalDependencies(deps, [siblingRepo]);
  assert.deepEqual(filtered, [deps[1]]);
});

test("filterInternalDependencies não remove nada quando nenhum repo do grupo compartilha o nome", () => {
  const deps = [{ ecosystem: "npm" as const, name: "lodash", version: "4.17.21", evidence: { file: "package.json", snippet: "" } }];
  const otherRepo = makeRepo({ repoId: "order-service", coordinates: { packageName: "order-service", version: "1.0.0" } });
  assert.deepEqual(filterInternalDependencies(deps, [otherRepo]), deps);
});

test("extractPackageDependencies extrai o menor número de uma faixa (ex: npm '^4.17.15' -> '4.17.15')", () => {
  const repo = makeRepo({
    language: "node",
    buildSystem: "npm",
    signals: [makeSignal({ version: "^4.17.15", target: { kind: "repo_coordinate", value: "lodash" } })],
  });
  const [dep] = extractPackageDependencies(repo);
  assert.equal(dep.version, "4.17.15");
});

test("extractPackageDependencies extrai o menor número de uma faixa Bundler ('~> 1.2' -> '1.2')", () => {
  const repo = makeRepo({
    language: "ruby",
    buildSystem: "bundler",
    signals: [makeSignal({ version: "~> 1.2", target: { kind: "repo_coordinate", value: "rails" } })],
  });
  const [dep] = extractPackageDependencies(repo);
  assert.equal(dep.version, "1.2");
});

test("extractPackageDependencies não altera uma versão já exata (Maven/Go/NuGet, sem operador de faixa)", () => {
  const repo = makeRepo({ signals: [makeSignal({ version: "2.15.0" })] });
  const [dep] = extractPackageDependencies(repo);
  assert.equal(dep.version, "2.15.0");
});

test("relevantEcosystems deduplica e ignora linguagem sem ecossistema OSV equivalente", () => {
  const repos = [
    makeRepo({ repoId: "a", language: "java" }),
    makeRepo({ repoId: "b", language: "node" }),
    makeRepo({ repoId: "c", language: "kotlin" }), // mesmo ecossistema (Maven) que "java" — não deve duplicar
    makeRepo({ repoId: "d", language: "cpp" }), // sem ecossistema equivalente — ignorado
  ];
  assert.deepEqual(relevantEcosystems(repos).sort(), ["Maven", "npm"]);
});
