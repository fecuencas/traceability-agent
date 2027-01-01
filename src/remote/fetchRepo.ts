import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { GitHubRepoRef } from "./types.js";

export interface FetchRepoOptions {
  fetchImpl?: typeof fetch;
  token?: string;
  tmpDir?: string;
  /** Extrai o tarball baixado em `destDir` — default: chama o binário `tar` do sistema via
   * `execFileSync` (array de args, sem shell). Injetável só em teste, mesmo padrão de
   * `dbMirror.ts` (evita depender de `tar` estar instalado em CI e de craftar um tarball real
   * como fixture). */
  extractImpl?: (tarPath: string, destDir: string) => void;
}

function defaultExtract(tarPath: string, destDir: string): void {
  execFileSync("tar", ["xzf", tarPath, "-C", destDir]);
}

/**
 * Baixa o tarball de um repositório do GitHub (`GET /repos/{owner}/{repo}/tarball`) — uma
 * requisição HTTP só, sem precisar do binário `git` nem de clonar de verdade. Extrai num
 * diretório temporário e devolve o caminho pronto pra `analyzeRepository()` — que não sabe nem
 * precisa saber que esse caminho não é um clone permanente. Quando `ref.directory` está presente
 * (pacote publicado de dentro de um monorepo — ver `normalizeGitHubUrl.ts`), devolve o caminho já
 * apontando pra aquela subpasta, não pra raiz do repositório inteiro.
 */
export async function fetchGitHubRepo(ref: GitHubRepoRef, options: FetchRepoOptions = {}): Promise<string> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const token = options.token ?? process.env.GITHUB_TOKEN;
  const headers: HeadersInit = token ? { Authorization: `Bearer ${token}` } : {};

  const response = await fetchImpl(`https://api.github.com/repos/${ref.owner}/${ref.repo}/tarball`, { headers });
  if (!response.ok) {
    throw new Error(`Falha ao baixar tarball de ${ref.owner}/${ref.repo}: HTTP ${response.status}.`);
  }
  const buffer = Buffer.from(await response.arrayBuffer());

  const workDir = fs.mkdtempSync(path.join(options.tmpDir ?? os.tmpdir(), "remote-repo-"));
  const tarPath = path.join(workDir, "repo.tar.gz");
  fs.writeFileSync(tarPath, buffer);

  const extractImpl = options.extractImpl ?? defaultExtract;
  try {
    extractImpl(tarPath, workDir);
  } finally {
    fs.rmSync(tarPath, { force: true });
  }

  // O GitHub sempre empacota o tarball com exatamente UMA pasta de topo
  // (`<owner>-<repo>-<sha-curto>/`) — não tem como prever o nome exato de antemão (o sha muda a
  // cada commit), então descobre dinamicamente lendo o que a extração realmente produziu.
  const extractedDirName = fs.readdirSync(workDir, { withFileTypes: true }).find((entry) => entry.isDirectory())?.name;
  if (!extractedDirName) {
    throw new Error(`Tarball de ${ref.owner}/${ref.repo} não continha nenhuma pasta depois de extraído — formato inesperado.`);
  }
  const repoRoot = path.join(workDir, extractedDirName);
  return ref.directory ? path.join(repoRoot, ref.directory) : repoRoot;
}
