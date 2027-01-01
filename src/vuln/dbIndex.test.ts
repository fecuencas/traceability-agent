import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { loadLocalDb, readDbMeta, writeDbMeta } from "./dbIndex.js";
import { vulnDbIndexKey } from "./matcher.js";
import type { OsvVulnerability, VulnDbMeta } from "./types.js";

function writeVulnFile(ecosystemDir: string, fileName: string, vuln: unknown): void {
  fs.mkdirSync(ecosystemDir, { recursive: true });
  fs.writeFileSync(path.join(ecosystemDir, fileName), JSON.stringify(vuln), "utf8");
}

function makeVuln(ecosystem: string, name: string, id = "GHSA-test-0001"): OsvVulnerability {
  return {
    id,
    affected: [{ package: { ecosystem, name }, ranges: [{ type: "SEMVER", events: [{ introduced: "0" }] }] }],
  };
}

test("loadLocalDb indexa os registros por ecosystem:name, a partir dos arquivos no espelho local", () => {
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "vulndb-"));
  writeVulnFile(path.join(dbDir, "npm"), "GHSA-test-0001.json", makeVuln("npm", "lodash"));

  const index = loadLocalDb(dbDir, ["npm"]);

  assert.equal(index.get(vulnDbIndexKey("npm", "lodash"))?.length, 1);
  fs.rmSync(dbDir, { recursive: true, force: true });
});

test("loadLocalDb ignora o .meta.json (não é um registro de vulnerabilidade)", () => {
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "vulndb-"));
  writeDbMeta(dbDir, { ecosystem: "npm", md5Hash: "abc", updatedAt: "2026-01-01T00:00:00Z", fetchedAt: "2026-01-02T00:00:00Z" });

  const index = loadLocalDb(dbDir, ["npm"]);

  assert.equal(index.size, 0);
  fs.rmSync(dbDir, { recursive: true, force: true });
});

test("loadLocalDb ignora arquivo JSON corrompido sem derrubar a leitura dos outros", () => {
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "vulndb-"));
  const npmDir = path.join(dbDir, "npm");
  fs.mkdirSync(npmDir, { recursive: true });
  fs.writeFileSync(path.join(npmDir, "corrompido.json"), "{ isso não é json válido", "utf8");
  writeVulnFile(npmDir, "GHSA-test-0002.json", makeVuln("npm", "left-pad", "GHSA-test-0002"));

  const index = loadLocalDb(dbDir, ["npm"]);

  assert.equal(index.get(vulnDbIndexKey("npm", "left-pad"))?.length, 1);
  fs.rmSync(dbDir, { recursive: true, force: true });
});

test("loadLocalDb ignora affected[] cujo ecosystem declarado não bate com a pasta sendo lida", () => {
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "vulndb-"));
  writeVulnFile(path.join(dbDir, "npm"), "GHSA-test-0003.json", makeVuln("PyPI", "requests"));

  const index = loadLocalDb(dbDir, ["npm"]);

  assert.equal(index.size, 0);
  fs.rmSync(dbDir, { recursive: true, force: true });
});

test("loadLocalDb retorna índice vazio quando o ecossistema nunca foi sincronizado (pasta não existe)", () => {
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "vulndb-"));
  const index = loadLocalDb(dbDir, ["Maven"]);
  assert.equal(index.size, 0);
  fs.rmSync(dbDir, { recursive: true, force: true });
});

test("writeDbMeta + readDbMeta: round-trip", () => {
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "vulndb-"));
  const meta: VulnDbMeta = { ecosystem: "npm", md5Hash: "abc123", updatedAt: "2026-01-01T00:00:00Z", fetchedAt: "2026-01-05T00:00:00Z" };

  writeDbMeta(dbDir, meta);
  const read = readDbMeta(dbDir, "npm");

  assert.deepEqual(read, meta);
  fs.rmSync(dbDir, { recursive: true, force: true });
});

test("readDbMeta retorna undefined quando o metadado nunca foi gravado", () => {
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "vulndb-"));
  assert.equal(readDbMeta(dbDir, "npm"), undefined);
  fs.rmSync(dbDir, { recursive: true, force: true });
});
