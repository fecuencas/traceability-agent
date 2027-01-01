import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { writeDbMeta } from "./dbIndex.js";
import { checkVulnDbStatus, downloadOsvMirror, fetchEcosystemMetadata } from "./dbMirror.js";

function fakeFetch(responsesByUrlSubstring: Record<string, { ok?: boolean; status?: number; json?: unknown; bytes?: Buffer }>) {
  return (async (url: string | URL) => {
    const key = Object.keys(responsesByUrlSubstring).find((k) => String(url).includes(k));
    if (!key) throw new Error(`fakeFetch: nenhuma resposta configurada para ${url}`);
    const config = responsesByUrlSubstring[key];
    return {
      ok: config.ok ?? true,
      status: config.status ?? 200,
      json: async () => config.json,
      arrayBuffer: async () => (config.bytes ? config.bytes.buffer.slice(config.bytes.byteOffset, config.bytes.byteOffset + config.bytes.byteLength) : new ArrayBuffer(0)),
    } as unknown as Response;
  }) as typeof fetch;
}

test("fetchEcosystemMetadata: devolve md5Hash/updatedAt/sizeBytes a partir da resposta do GCS", async () => {
  const fetchImpl = fakeFetch({
    "npm%2Fall.zip": { json: { md5Hash: "abc123==", updated: "2026-01-01T00:00:00Z", size: "4096" } },
  });
  const meta = await fetchEcosystemMetadata("npm", fetchImpl);
  assert.deepEqual(meta, { md5Hash: "abc123==", updatedAt: "2026-01-01T00:00:00Z", sizeBytes: 4096 });
});

test("fetchEcosystemMetadata: lança erro claro em resposta HTTP não-ok", async () => {
  const fetchImpl = fakeFetch({ "npm%2Fall.zip": { ok: false, status: 404, json: {} } });
  await assert.rejects(() => fetchEcosystemMetadata("npm", fetchImpl), /HTTP 404/);
});

test("fetchEcosystemMetadata: lança erro claro quando a resposta não traz md5Hash/updated", async () => {
  const fetchImpl = fakeFetch({ "npm%2Fall.zip": { json: { size: "10" } } });
  await assert.rejects(() => fetchEcosystemMetadata("npm", fetchImpl), /formato inesperado/);
});

test("checkVulnDbStatus: 'never-synced' quando não existe .meta.json local ainda", async () => {
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "vulndb-"));
  const fetchImpl = fakeFetch({ "npm%2Fall.zip": { json: { md5Hash: "remote-hash", updated: "2026-02-01T00:00:00Z" } } });

  const [status] = await checkVulnDbStatus(dbDir, ["npm"], fetchImpl);

  assert.equal(status.stale, true);
  assert.equal(status.reason, "never-synced");
  fs.rmSync(dbDir, { recursive: true, force: true });
});

test("checkVulnDbStatus: 'hash-changed' quando o md5Hash local diverge do remoto", async () => {
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "vulndb-"));
  writeDbMeta(dbDir, { ecosystem: "npm", md5Hash: "hash-antigo", updatedAt: "2026-01-01T00:00:00Z", fetchedAt: "2026-01-02T00:00:00Z" });
  const fetchImpl = fakeFetch({ "npm%2Fall.zip": { json: { md5Hash: "hash-novo", updated: "2026-02-01T00:00:00Z" } } });

  const [status] = await checkVulnDbStatus(dbDir, ["npm"], fetchImpl);

  assert.equal(status.stale, true);
  assert.equal(status.reason, "hash-changed");
  fs.rmSync(dbDir, { recursive: true, force: true });
});

test("checkVulnDbStatus: 'up-to-date' quando o md5Hash local bate com o remoto", async () => {
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "vulndb-"));
  writeDbMeta(dbDir, { ecosystem: "npm", md5Hash: "hash-igual", updatedAt: "2026-01-01T00:00:00Z", fetchedAt: "2026-01-02T00:00:00Z" });
  const fetchImpl = fakeFetch({ "npm%2Fall.zip": { json: { md5Hash: "hash-igual", updated: "2026-01-01T00:00:00Z" } } });

  const [status] = await checkVulnDbStatus(dbDir, ["npm"], fetchImpl);

  assert.equal(status.stale, false);
  assert.equal(status.reason, "up-to-date");
  fs.rmSync(dbDir, { recursive: true, force: true });
});

test("downloadOsvMirror: grava o .meta.json, chama o extrator injetado e remove o zip temporário", async () => {
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "vulndb-"));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vulndb-tmp-"));
  const fetchImpl = fakeFetch({
    "storage.googleapis.com/storage/v1": { json: { md5Hash: "hash-v1", updated: "2026-03-01T00:00:00Z" } },
    "all.zip": { bytes: Buffer.from("zip fake, nunca lido de verdade (extractImpl injetado)") },
  });

  let extractCalledWith: [string, string] | undefined;
  const extractImpl = (zipPath: string, destDir: string) => {
    extractCalledWith = [zipPath, destDir];
    fs.mkdirSync(destDir, { recursive: true });
    fs.writeFileSync(path.join(destDir, "GHSA-novo.json"), JSON.stringify({ id: "GHSA-novo", affected: [] }), "utf8");
  };

  const [meta] = await downloadOsvMirror(dbDir, ["npm"], { fetchImpl, extractImpl, tmpDir });

  assert.equal(meta.md5Hash, "hash-v1");
  assert.equal(meta.ecosystem, "npm");
  assert.ok(extractCalledWith);
  assert.equal(fs.existsSync(path.join(dbDir, "npm", "GHSA-novo.json")), true);
  assert.equal(fs.existsSync(extractCalledWith![0]), false, "zip temporário deveria ter sido removido após a extração");

  fs.rmSync(dbDir, { recursive: true, force: true });
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("downloadOsvMirror: remove registros antigos (withdrawn) antes de extrair os novos", async () => {
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "vulndb-"));
  const npmDir = path.join(dbDir, "npm");
  fs.mkdirSync(npmDir, { recursive: true });
  fs.writeFileSync(path.join(npmDir, "GHSA-retirado.json"), JSON.stringify({ id: "GHSA-retirado" }), "utf8");

  const fetchImpl = fakeFetch({
    "storage.googleapis.com/storage/v1": { json: { md5Hash: "hash-v2", updated: "2026-03-02T00:00:00Z" } },
    "all.zip": { bytes: Buffer.from("x") },
  });
  const extractImpl = () => {
    /* não recria GHSA-retirado.json — simula que ele não existe mais no dump novo */
  };

  await downloadOsvMirror(dbDir, ["npm"], { fetchImpl, extractImpl });

  assert.equal(fs.existsSync(path.join(npmDir, "GHSA-retirado.json")), false);
  fs.rmSync(dbDir, { recursive: true, force: true });
});
