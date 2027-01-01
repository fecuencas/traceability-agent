import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fetchGitHubRepo } from "./fetchRepo.js";

function fakeFetch(bytes: Buffer, ok = true, status = 200) {
  return (async () => ({ ok, status, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }) as unknown as Response) as typeof fetch;
}

test("fetchGitHubRepo: extrai e devolve o caminho da pasta de topo que o tarball continha", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fetchrepo-"));
  const fetchImpl = fakeFetch(Buffer.from("tarball fake, nunca lido de verdade (extractImpl injetado)"));
  const extractImpl = (_tarPath: string, destDir: string) => {
    fs.mkdirSync(path.join(destDir, "owner-repo-abc1234"), { recursive: true });
    fs.writeFileSync(path.join(destDir, "owner-repo-abc1234", "pom.xml"), "<project/>", "utf8");
  };

  const repoPath = await fetchGitHubRepo({ owner: "owner", repo: "repo" }, { fetchImpl, extractImpl, tmpDir });

  assert.ok(repoPath.endsWith(path.join("owner-repo-abc1234")));
  assert.equal(fs.existsSync(path.join(repoPath, "pom.xml")), true);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("fetchGitHubRepo: respeita 'directory' (pacote publicado de dentro de um monorepo)", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fetchrepo-"));
  const fetchImpl = fakeFetch(Buffer.from("x"));
  const extractImpl = (_tarPath: string, destDir: string) => {
    fs.mkdirSync(path.join(destDir, "DefinitelyTyped-DefinitelyTyped-xyz", "types", "node"), { recursive: true });
    fs.writeFileSync(path.join(destDir, "DefinitelyTyped-DefinitelyTyped-xyz", "types", "node", "package.json"), "{}", "utf8");
  };

  const repoPath = await fetchGitHubRepo({ owner: "DefinitelyTyped", repo: "DefinitelyTyped", directory: "types/node" }, { fetchImpl, extractImpl, tmpDir });

  assert.ok(repoPath.endsWith(path.join("types", "node")));
  assert.equal(fs.existsSync(path.join(repoPath, "package.json")), true);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("fetchGitHubRepo: remove o tarball temporário depois de extrair", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fetchrepo-"));
  const fetchImpl = fakeFetch(Buffer.from("x"));
  let tarPathSeen = "";
  const extractImpl = (tarPath: string, destDir: string) => {
    tarPathSeen = tarPath;
    fs.mkdirSync(path.join(destDir, "owner-repo-abc"), { recursive: true });
  };

  await fetchGitHubRepo({ owner: "owner", repo: "repo" }, { fetchImpl, extractImpl, tmpDir });

  assert.equal(fs.existsSync(tarPathSeen), false);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("fetchGitHubRepo: lança erro claro em resposta HTTP não-ok", async () => {
  const fetchImpl = fakeFetch(Buffer.from(""), false, 404);
  await assert.rejects(() => fetchGitHubRepo({ owner: "owner", repo: "nao-existe" }, { fetchImpl }), /HTTP 404/);
});

test("fetchGitHubRepo: lança erro claro se o tarball extraído não continha nenhuma pasta", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fetchrepo-"));
  const fetchImpl = fakeFetch(Buffer.from("x"));
  const extractImpl = () => {
    /* não cria nenhuma pasta — simula um tarball vazio/corrompido */
  };
  await assert.rejects(() => fetchGitHubRepo({ owner: "owner", repo: "repo" }, { fetchImpl, extractImpl, tmpDir }), /não continha nenhuma pasta/);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
