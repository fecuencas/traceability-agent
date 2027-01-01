import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveViaNpmRegistry } from "./registryResolver.js";

function fakeFetch(body: unknown, ok = true, status = 200) {
  return (async () => ({ ok, status, json: async () => body }) as unknown as Response) as typeof fetch;
}

test("resolveViaNpmRegistry: resolve via o campo repository dentro da versão 'latest'", async () => {
  const fetchImpl = fakeFetch({
    "dist-tags": { latest: "4.17.21" },
    versions: { "4.17.21": { repository: { url: "git+https://github.com/lodash/lodash.git" } } },
  });
  const ref = await resolveViaNpmRegistry("lodash", fetchImpl);
  assert.deepEqual(ref, { owner: "lodash", repo: "lodash", directory: undefined });
});

test("resolveViaNpmRegistry: cai pro campo repository da raiz quando a versão não tem o campo", async () => {
  const fetchImpl = fakeFetch({
    "dist-tags": { latest: "1.0.0" },
    versions: { "1.0.0": {} },
    repository: { url: "git+https://github.com/owner/repo.git" },
  });
  const ref = await resolveViaNpmRegistry("algum-pacote", fetchImpl);
  assert.deepEqual(ref, { owner: "owner", repo: "repo", directory: undefined });
});

test("resolveViaNpmRegistry: retorna undefined em HTTP não-ok (pacote não existe)", async () => {
  const fetchImpl = fakeFetch({}, false, 404);
  assert.equal(await resolveViaNpmRegistry("pacote-inexistente-xyz", fetchImpl), undefined);
});

test("resolveViaNpmRegistry: retorna undefined quando não há campo repository em lugar nenhum", async () => {
  const fetchImpl = fakeFetch({ "dist-tags": { latest: "1.0.0" }, versions: { "1.0.0": {} } });
  assert.equal(await resolveViaNpmRegistry("pacote-sem-repo", fetchImpl), undefined);
});
