import assert from "node:assert/strict";
import { test } from "node:test";
import type { IntegrationSignal, RepoAnalysisResult } from "../adapters/types.js";
import { expandRemoteGraph } from "./expandRemoteGraph.js";

function makeDependencySignal(value: string): IntegrationSignal {
  return {
    type: "published_artifact_dependency",
    evidence: { file: "pom.xml", snippet: "" },
    target: { kind: "repo_coordinate", value },
    detectorId: "test",
    confidence: "high",
    version: "1.0.0",
  };
}

function makeRepo(repoId: string, signals: IntegrationSignal[], coordinates: RepoAnalysisResult["coordinates"] = { version: "1.0.0" }): RepoAnalysisResult {
  return {
    repoId,
    repoPath: `/tmp/${repoId}`,
    language: "java",
    buildSystem: "maven",
    coordinates,
    scannedAt: new Date(0).toISOString(),
    signals,
  };
}

test("expandRemoteGraph: desativada devolve a lista original, sem chamar nenhum resolver", async () => {
  const seed = [makeRepo("seed", [makeDependencySignal("com.acme:shared-lib")])];
  const result = await expandRemoteGraph(seed, {
    config: { enabled: false, allowedOwners: [] },
    resolveViaRegistry: async () => {
      throw new Error("não deveria ser chamado");
    },
    discoverViaOwnerProbe: async () => {
      throw new Error("não deveria ser chamado");
    },
    fetchAndAnalyze: async () => {
      throw new Error("não deveria ser chamado");
    },
  });
  assert.deepEqual(result, seed);
});

test("expandRemoteGraph: resolve via registry, busca e adiciona o repo descoberto", async () => {
  const seed = [makeRepo("seed", [makeDependencySignal("shared-lib")])];
  const discovered = makeRepo("shared-lib", [], { packageName: "shared-lib", version: "1.0.0" });

  const result = await expandRemoteGraph(seed, {
    config: { enabled: true, allowedOwners: ["acme"], maxDepth: 1 },
    resolveViaRegistry: async (coord) => (coord === "shared-lib" ? { owner: "acme", repo: "shared-lib" } : undefined),
    discoverViaOwnerProbe: async () => undefined,
    fetchAndAnalyze: async (ref, coord) => {
      assert.deepEqual(ref, { owner: "acme", repo: "shared-lib" });
      assert.equal(coord, "shared-lib");
      return discovered;
    },
  });

  assert.equal(result.length, 2);
  assert.ok(result.includes(discovered));
});

test("expandRemoteGraph: cai pra discoverViaOwnerProbe quando o registry não resolve (caso interno de empresa)", async () => {
  const seed = [makeRepo("seed", [makeDependencySignal("com.acme:shared-lib")])];
  const discovered = makeRepo("com.acme:shared-lib", [], { groupId: "com.acme", artifactId: "shared-lib", version: "1.0.0" });

  const result = await expandRemoteGraph(seed, {
    config: { enabled: true, allowedOwners: ["acme"] },
    resolveViaRegistry: async () => undefined, // nunca publicado num registry público
    discoverViaOwnerProbe: async (coord, owners) => {
      assert.equal(coord, "com.acme:shared-lib");
      assert.deepEqual(owners, ["acme"]);
      return { owner: "acme", repo: "shared-lib" };
    },
    fetchAndAnalyze: async () => discovered,
  });

  assert.equal(result.length, 2);
});

test("expandRemoteGraph: nunca busca um ref cujo dono não está na allowlist, mesmo se um resolver o devolver", async () => {
  const seed = [makeRepo("seed", [makeDependencySignal("pacote-suspeito")])];
  let fetchCalled = false;

  const result = await expandRemoteGraph(seed, {
    config: { enabled: true, allowedOwners: ["acme"] },
    resolveViaRegistry: async () => ({ owner: "atacante", repo: "pacote-suspeito" }), // dono FORA da allowlist
    discoverViaOwnerProbe: async () => undefined,
    fetchAndAnalyze: async () => {
      fetchCalled = true;
      throw new Error("nunca deveria chegar aqui");
    },
  });

  assert.equal(fetchCalled, false);
  assert.deepEqual(result, seed);
});

test("expandRemoteGraph: não busca coordinate que já é satisfeita por um repo já conhecido (local)", async () => {
  const seed = [
    makeRepo("seed", [makeDependencySignal("shared-lib")]),
    makeRepo("shared-lib-local", [], { packageName: "shared-lib", version: "2.0.0" }),
  ];
  let registryCalled = false;

  const result = await expandRemoteGraph(seed, {
    config: { enabled: true, allowedOwners: ["acme"] },
    resolveViaRegistry: async () => {
      registryCalled = true;
      return undefined;
    },
    discoverViaOwnerProbe: async () => undefined,
    fetchAndAnalyze: async () => {
      throw new Error("não deveria buscar nada");
    },
  });

  assert.equal(registryCalled, false);
  assert.deepEqual(result, seed);
});

test("expandRemoteGraph: respeita maxDepth (não expande além do nível configurado)", async () => {
  const seed = [makeRepo("seed", [makeDependencySignal("nivel-1")])];
  const nivel1 = makeRepo("nivel-1", [makeDependencySignal("nivel-2")], { packageName: "nivel-1", version: "1.0.0" });
  let nivel2Requested = false;

  const result = await expandRemoteGraph(seed, {
    config: { enabled: true, allowedOwners: ["acme"], maxDepth: 1 },
    resolveViaRegistry: async (coord) => ({ owner: "acme", repo: coord }),
    discoverViaOwnerProbe: async () => undefined,
    fetchAndAnalyze: async (_ref, coord) => {
      if (coord === "nivel-2") nivel2Requested = true;
      return coord === "nivel-1" ? nivel1 : makeRepo(coord, []);
    },
  });

  assert.equal(nivel2Requested, false, "maxDepth:1 não deveria alcançar o segundo nível");
  assert.equal(result.length, 2); // seed + nivel-1, mas não nivel-2
});

test("expandRemoteGraph: nunca processa a mesma coordinate duas vezes", async () => {
  const seed = [
    makeRepo("a", [makeDependencySignal("shared-lib")]),
    makeRepo("b", [makeDependencySignal("shared-lib")]),
  ];
  let resolveCalls = 0;

  await expandRemoteGraph(seed, {
    config: { enabled: true, allowedOwners: ["acme"] },
    resolveViaRegistry: async () => {
      resolveCalls++;
      return { owner: "acme", repo: "shared-lib" };
    },
    discoverViaOwnerProbe: async () => undefined,
    fetchAndAnalyze: async () => makeRepo("shared-lib", []),
  });

  assert.equal(resolveCalls, 1);
});
