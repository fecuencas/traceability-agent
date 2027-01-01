import fs from "node:fs";
import path from "node:path";
import type { OsvVulnerability, PackageEcosystem, VulnDbMeta } from "./types.js";
import { type VulnDbIndex, vulnDbIndexKey } from "./matcher.js";

/** Nome do nosso próprio arquivo de metadado dentro de `<dbDir>/<ecosystem>/` — nunca é um registro
 * de vulnerabilidade, precisa ficar fora da leitura em `loadLocalDb`. */
export const META_FILE_NAME = ".meta.json";

export function metaPathFor(dbDir: string, ecosystem: PackageEcosystem): string {
  return path.join(dbDir, ecosystem, META_FILE_NAME);
}

export function readDbMeta(dbDir: string, ecosystem: PackageEcosystem): VulnDbMeta | undefined {
  const metaPath = metaPathFor(dbDir, ecosystem);
  if (!fs.existsSync(metaPath)) return undefined;
  try {
    return JSON.parse(fs.readFileSync(metaPath, "utf8")) as VulnDbMeta;
  } catch {
    return undefined;
  }
}

export function writeDbMeta(dbDir: string, meta: VulnDbMeta): void {
  const metaPath = metaPathFor(dbDir, meta.ecosystem);
  fs.mkdirSync(path.dirname(metaPath), { recursive: true });
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), "utf8");
}

/**
 * Lê todo o espelho local (`<dbDir>/<ecosystem>/*.json`, um arquivo por vulnerabilidade — formato
 * exato que a OSV publica no dump) e monta o índice em memória que `matcher.ts` consome. Ecossistema
 * sem pasta ainda (nunca sincronizado via `update-vuln-db`) é simplesmente ignorado, não lança erro —
 * quem decide se isso é um problema é a tool que chama (ela sabe se o usuário pediu aquele
 * ecossistema). Arquivo corrompido/não-JSON é ignorado individualmente, mesmo espírito de
 * `discoverManifests` (um registro ruim não derruba a leitura inteira do espelho).
 */
export function loadLocalDb(dbDir: string, ecosystems: PackageEcosystem[]): VulnDbIndex {
  const index: VulnDbIndex = new Map();
  for (const ecosystem of ecosystems) {
    const ecosystemDir = path.join(dbDir, ecosystem);
    if (!fs.existsSync(ecosystemDir)) continue;

    for (const fileName of fs.readdirSync(ecosystemDir)) {
      if (!fileName.endsWith(".json") || fileName === META_FILE_NAME) continue;
      let vuln: OsvVulnerability;
      try {
        vuln = JSON.parse(fs.readFileSync(path.join(ecosystemDir, fileName), "utf8")) as OsvVulnerability;
      } catch {
        continue;
      }
      for (const affected of vuln.affected ?? []) {
        // Confere o ecossistema que o PRÓPRIO registro declara, não assume pela pasta onde o
        // arquivo está — defesa contra um dump com registro cross-ecosystem (a OSV eventualmente
        // lista o mesmo CVE em `affected[]` de mais de um ecossistema quando a lib existe em vários).
        if (affected.package?.ecosystem !== ecosystem || !affected.package?.name) continue;
        const key = vulnDbIndexKey(ecosystem, affected.package.name);
        const list = index.get(key) ?? [];
        list.push(vuln);
        index.set(key, list);
      }
    }
  }
  return index;
}
