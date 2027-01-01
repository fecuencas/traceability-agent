import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { metaPathFor, readDbMeta, writeDbMeta } from "./dbIndex.js";
import type { PackageEcosystem, VulnDbMeta } from "./types.js";

const OSV_BUCKET = "osv-vulnerabilities";

/**
 * API de metadado de objeto do Google Cloud Storage — devolve `md5Hash`/`updated`/`size` sem baixar
 * o conteúdo do objeto. É a ÚNICA requisição que `vuln-db-status` faz: um GET pequeno (poucos KB),
 * numa URL fixa e pública, que não carrega NENHUMA informação sobre o projeto/dependências do
 * usuário — é a mesma URL pra qualquer pessoa no mundo que consulte este ecossistema.
 */
function metadataUrl(ecosystem: PackageEcosystem): string {
  const objectName = encodeURIComponent(`${ecosystem}/all.zip`);
  return `https://storage.googleapis.com/storage/v1/b/${OSV_BUCKET}/o/${objectName}`;
}

/** URL pública do dump completo (zip) de um ecossistema — mesmo bucket, caminho documentado pela
 * própria OSV para consumo em espelho/offline (https://google.github.io/osv.dev/data/#zip-files). */
function dumpZipUrl(ecosystem: PackageEcosystem): string {
  return `https://${OSV_BUCKET}.storage.googleapis.com/${encodeURIComponent(ecosystem)}/all.zip`;
}

export interface RemoteEcosystemMetadata {
  md5Hash: string;
  updatedAt: string;
  sizeBytes: number;
}

export async function fetchEcosystemMetadata(
  ecosystem: PackageEcosystem,
  fetchImpl: typeof fetch = fetch,
): Promise<RemoteEcosystemMetadata> {
  const response = await fetchImpl(metadataUrl(ecosystem));
  if (!response.ok) {
    throw new Error(`Falha ao consultar metadado da OSV para "${ecosystem}": HTTP ${response.status}.`);
  }
  const body = (await response.json()) as { md5Hash?: string; updated?: string; size?: string };
  if (!body.md5Hash || !body.updated) {
    throw new Error(`Resposta de metadado da OSV para "${ecosystem}" veio sem md5Hash/updated — formato inesperado.`);
  }
  return { md5Hash: body.md5Hash, updatedAt: body.updated, sizeBytes: Number(body.size ?? 0) };
}

export type EcosystemStatusReason = "never-synced" | "hash-changed" | "up-to-date";

export interface EcosystemStatus {
  ecosystem: PackageEcosystem;
  stale: boolean;
  reason: EcosystemStatusReason;
  remoteUpdatedAt: string;
  localUpdatedAt?: string;
  localFetchedAt?: string;
}

/**
 * Checagem leve de atualização — pra cada ecossistema, compara o `md5Hash` que a OSV reporta AGORA
 * contra o que está salvo em `.meta.json` da última sincronização, sem baixar o dump inteiro. Único
 * dado que sai da máquina: a URL fixa de metadado (ver `metadataUrl`) — nada específico do projeto.
 */
export async function checkVulnDbStatus(
  dbDir: string,
  ecosystems: PackageEcosystem[],
  fetchImpl: typeof fetch = fetch,
): Promise<EcosystemStatus[]> {
  const results: EcosystemStatus[] = [];
  for (const ecosystem of ecosystems) {
    const remote = await fetchEcosystemMetadata(ecosystem, fetchImpl);
    const local = readDbMeta(dbDir, ecosystem);
    if (!local) {
      results.push({ ecosystem, stale: true, reason: "never-synced", remoteUpdatedAt: remote.updatedAt });
      continue;
    }
    const stale = local.md5Hash !== remote.md5Hash;
    results.push({
      ecosystem,
      stale,
      reason: stale ? "hash-changed" : "up-to-date",
      remoteUpdatedAt: remote.updatedAt,
      localUpdatedAt: local.updatedAt,
      localFetchedAt: local.fetchedAt,
    });
  }
  return results;
}

export interface DownloadOptions {
  fetchImpl?: typeof fetch;
  tmpDir?: string;
  /** Extrai o zip baixado em `destDir` — default: chama o binário `unzip` do sistema via
   * `execFileSync` (array de args, sem shell — mesmo padrão de `tryGetCommitSha` em manifest.ts).
   * Injetável só em teste, pra não depender de `unzip` estar instalado em CI nem de craftar um
   * arquivo zip real como fixture (o projeto não tem nenhuma dependência de lib de zip, de
   * propósito — mesma filosofia minimalista do resto do código). */
  extractImpl?: (zipPath: string, destDir: string) => void;
}

function defaultExtract(zipPath: string, destDir: string): void {
  execFileSync("unzip", ["-o", "-q", zipPath, "-d", destDir]);
}

/**
 * Baixa e sincroniza o espelho local pros ecossistemas informados — o ÚNICO ponto de todo o
 * subsistema de vulnerabilidades que transfere o CONTEÚDO de dependências de terceiro-ecossistema
 * (não do projeto do usuário: o dump inteiro da OSV, igual pra qualquer um). Nunca é chamado
 * implicitamente por nenhuma outra tool — só pelo comando explícito `update-vuln-db`.
 */
export async function downloadOsvMirror(
  dbDir: string,
  ecosystems: PackageEcosystem[],
  options: DownloadOptions = {},
): Promise<VulnDbMeta[]> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const extractImpl = options.extractImpl ?? defaultExtract;
  const results: VulnDbMeta[] = [];

  for (const ecosystem of ecosystems) {
    const remoteMeta = await fetchEcosystemMetadata(ecosystem, fetchImpl);
    const response = await fetchImpl(dumpZipUrl(ecosystem));
    if (!response.ok) {
      throw new Error(`Falha ao baixar o dump da OSV para "${ecosystem}": HTTP ${response.status}.`);
    }
    const buffer = Buffer.from(await response.arrayBuffer());

    const ecosystemDir = path.join(dbDir, ecosystem);
    fs.mkdirSync(ecosystemDir, { recursive: true });
    const tmpZipPath = path.join(options.tmpDir ?? os.tmpdir(), `osv-${ecosystem}-${process.pid}.zip`);
    fs.writeFileSync(tmpZipPath, buffer);

    try {
      // Limpa os registros antigos ANTES de extrair: a OSV às vezes retira (withdrawn) uma
      // vulnerabilidade do dump — sem isso, um JSON órfão continuaria "válido" pra sempre no espelho
      // local, mesmo depois de removido da fonte oficial. O .meta.json (não termina em .json puro de
      // vulnerabilidade de propósito — ver META_FILE_NAME) é preservado até ser sobrescrito abaixo.
      const metaPath = metaPathFor(dbDir, ecosystem);
      for (const fileName of fs.readdirSync(ecosystemDir)) {
        const filePath = path.join(ecosystemDir, fileName);
        if (filePath !== metaPath && fileName.endsWith(".json")) fs.unlinkSync(filePath);
      }
      extractImpl(tmpZipPath, ecosystemDir);
    } finally {
      fs.rmSync(tmpZipPath, { force: true });
    }

    const meta: VulnDbMeta = {
      ecosystem,
      md5Hash: remoteMeta.md5Hash,
      updatedAt: remoteMeta.updatedAt,
      fetchedAt: new Date().toISOString(),
    };
    writeDbMeta(dbDir, meta);
    results.push(meta);
  }
  return results;
}
