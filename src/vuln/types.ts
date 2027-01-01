import type { SignalEvidence } from "../adapters/types.js";

/**
 * Nomes de ecossistema EXATAMENTE como a OSV (https://osv.dev) os identifica no próprio schema —
 * usados como parte da chave de indexação do espelho local (`<dbDir>/<ecosystem>/`) e no campo
 * `affected[].package.ecosystem` de cada registro de vulnerabilidade. C++/CMake fica de fora de
 * propósito: `find_package(...)` não referencia um pacote versionado de um registro público (é só
 * "ache essa lib já instalada no sistema"), sem equivalente de ecossistema na OSV.
 */
export type PackageEcosystem = "Maven" | "npm" | "PyPI" | "RubyGems" | "Go" | "NuGet" | "Packagist" | "crates.io";

/** Uma dependência de terceiro detectada num repositório, já normalizada pro formato que a OSV espera. */
export interface PackageDependency {
  ecosystem: PackageEcosystem;
  name: string;
  version: string;
  evidence: SignalEvidence;
}

/** Severidade normalizada pro farol de 4 cores que o agente já usa em todo o resto (colorPalette.ts)
 * — evita introduzir uma escala nova só pra esta feature. */
export type VulnSeverityTier = "critical" | "high" | "medium" | "low";

/**
 * Subconjunto do schema real da OSV (https://ossf.github.io/osv-schema/) — só os campos usados pelo
 * matcher. Um registro completo tem bem mais campos (references, aliases, credits...); carregamos só
 * o necessário pra decidir "essa versão está no range afetado?" e "qual a severidade?".
 */
export interface OsvRangeEvent {
  introduced?: string;
  fixed?: string;
  last_affected?: string;
  limit?: string;
}

export interface OsvRange {
  type: "SEMVER" | "ECOSYSTEM" | "GIT";
  events: OsvRangeEvent[];
}

export interface OsvAffected {
  package: { ecosystem: string; name: string };
  ranges?: OsvRange[];
  /** Lista explícita de versões afetadas — alternativa a `ranges` que algumas entradas usam em vez de (ou junto com) faixas. */
  versions?: string[];
}

export interface OsvSeverity {
  type: "CVSS_V3" | "CVSS_V2" | string;
  score: string;
}

export interface OsvVulnerability {
  id: string;
  summary?: string;
  details?: string;
  severity?: OsvSeverity[];
  affected: OsvAffected[];
}

/** Resultado normalizado de uma dependência que bateu com pelo menos uma vulnerabilidade conhecida. */
export interface VulnMatch {
  ecosystem: PackageEcosystem;
  packageName: string;
  version: string;
  evidence: SignalEvidence;
  vulnerabilityId: string;
  summary?: string;
  severity: VulnSeverityTier;
  /** Versão mínima que já corrige a vulnerabilidade, quando a OSV declara um evento `fixed` — útil
   * pra sugerir o upgrade direto na nota/relatório. */
  fixedVersion?: string;
}

/** Todos os matches de vulnerabilidade encontrados num repositório — unidade usada por qualquer
 * superfície que exiba o resultado (tool MCP/CLI, relatório HTML, nota do vault). */
export interface RepoVulnMatches {
  repoId: string;
  matches: VulnMatch[];
}

/** Metadado do espelho local de UM ecossistema — grava o hash/timestamp que a OSV publica pra esse
 * dump, pra permitir comparar "estou desatualizado?" sem precisar baixar o conteúdo de novo. */
export interface VulnDbMeta {
  ecosystem: PackageEcosystem;
  /** `md5Hash` relatado pela API de metadado do GCS no momento do último download bem-sucedido. */
  md5Hash: string;
  /** `updated` relatado pela OSV para esse dump (quando o CONTEÚDO foi publicado, não quando baixamos). */
  updatedAt: string;
  /** Quando ESTA máquina baixou/sincronizou esse dump pela última vez. */
  fetchedAt: string;
}
