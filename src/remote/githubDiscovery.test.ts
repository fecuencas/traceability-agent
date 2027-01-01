import assert from "node:assert/strict";
import { test } from "node:test";
import { discoverViaOwnerProbe, listOwnerRepos, probeRepoCoordinates } from "./githubDiscovery.js";

function fakeFetch(handlers: Record<string, { ok?: boolean; status?: number; json?: unknown }>) {
  return (async (input: string | URL) => {
    const url = String(input);
    const key = Object.keys(handlers).find((k) => url.includes(k));
    if (!key) throw new Error(`fakeFetch: nenhum handler configurado para ${url}`);
    const h = handlers[key];
    return { ok: h.ok ?? true, status: h.status ?? 200, json: async () => h.json } as unknown as Response;
  }) as typeof fetch;
}

test("listOwnerRepos: usa /orgs/{owner}/repos quando o dono é uma organização", async () => {
  const fetchImpl = fakeFetch({
    "/orgs/minha-empresa/repos": { json: [{ name: "repo-a", owner: { login: "minha-empresa" } }] },
  });
  const names = await listOwnerRepos("minha-empresa", { fetchImpl });
  assert.deepEqual(names, ["repo-a"]);
});

test("listOwnerRepos: cai pra /user/repos (filtrado) quando /orgs falha (dono é conta pessoal)", async () => {
  const fetchImpl = fakeFetch({
    "/orgs/fulano/repos": { ok: false, status: 404 },
    "/user/repos": {
      json: [
        { name: "repo-a", owner: { login: "fulano" } },
        { name: "repo-de-outro", owner: { login: "outra-pessoa" } },
      ],
    },
  });
  const names = await listOwnerRepos("fulano", { fetchImpl });
  assert.deepEqual(names, ["repo-a"]);
});

test("listOwnerRepos: lança erro claro quando nem /orgs nem /user/repos funcionam", async () => {
  const fetchImpl = fakeFetch({
    "/orgs/x/repos": { ok: false, status: 404 },
    "/user/repos": { ok: false, status: 401 },
  });
  await assert.rejects(() => listOwnerRepos("x", { fetchImpl }), /Falha ao listar/);
});

test("probeRepoCoordinates: extrai coordinate de um pom.xml (Maven)", async () => {
  const xml = "<project><groupId>com.acme</groupId><artifactId>shared-lib</artifactId></project>";
  const fetchImpl = fakeFetch({
    "/contents/pom.xml": { json: { content: Buffer.from(xml).toString("base64"), encoding: "base64" } },
    "/contents/package.json": { ok: false, status: 404 },
  });
  const coords = await probeRepoCoordinates("acme", "shared-lib", { fetchImpl });
  assert.deepEqual(coords, ["com.acme:shared-lib"]);
});

test("probeRepoCoordinates: extrai coordinate de um package.json (npm)", async () => {
  const pkg = JSON.stringify({ name: "shared-lib" });
  const fetchImpl = fakeFetch({
    "/contents/pom.xml": { ok: false, status: 404 },
    "/contents/package.json": { json: { content: Buffer.from(pkg).toString("base64"), encoding: "base64" } },
  });
  const coords = await probeRepoCoordinates("acme", "shared-lib", { fetchImpl });
  assert.deepEqual(coords, ["shared-lib"]);
});

test("probeRepoCoordinates: retorna vazio quando o repositório não tem nenhum manifesto conhecido", async () => {
  const fetchImpl = fakeFetch({
    "/contents/pom.xml": { ok: false, status: 404 },
    "/contents/package.json": { ok: false, status: 404 },
  });
  assert.deepEqual(await probeRepoCoordinates("acme", "algo", { fetchImpl }), []);
});

test("discoverViaOwnerProbe: acha o repositório certo sondando a allowlist, sem nenhum registry", async () => {
  const xmlShared = "<project><groupId>com.acme</groupId><artifactId>shared-lib</artifactId></project>";
  const xmlOrder = "<project><groupId>com.acme</groupId><artifactId>order-service</artifactId></project>";
  const fetchImpl = fakeFetch({
    "/orgs/acme/repos": { json: [{ name: "order-service" }, { name: "shared-lib" }] },
    "/repos/acme/order-service/contents/pom.xml": { json: { content: Buffer.from(xmlOrder).toString("base64"), encoding: "base64" } },
    "/repos/acme/order-service/contents/package.json": { ok: false, status: 404 },
    "/repos/acme/shared-lib/contents/pom.xml": { json: { content: Buffer.from(xmlShared).toString("base64"), encoding: "base64" } },
    "/repos/acme/shared-lib/contents/package.json": { ok: false, status: 404 },
  });
  const result = await discoverViaOwnerProbe("com.acme:shared-lib", ["acme"], { fetchImpl });
  assert.deepEqual(result, { owner: "acme", repo: "shared-lib" });
});

test("discoverViaOwnerProbe: retorna undefined quando nenhum repositório da allowlist bate", async () => {
  const fetchImpl = fakeFetch({
    "/orgs/acme/repos": { json: [{ name: "order-service" }] },
    "/repos/acme/order-service/contents/pom.xml": { ok: false, status: 404 },
    "/repos/acme/order-service/contents/package.json": { ok: false, status: 404 },
  });
  const result = await discoverViaOwnerProbe("com.acme:nao-existe", ["acme"], { fetchImpl });
  assert.equal(result, undefined);
});
