import { cvssV3BaseScore, severityTierFromCvssScore } from "./cvss.js";
import type { OsvAffected, OsvVulnerability, PackageDependency, VulnMatch, VulnSeverityTier } from "./types.js";
import { isVersionAffected } from "./versionRange.js";

/** Severidade padrão quando o registro OSV não traz um vetor CVSS v3 reconhecível (ex: só tem
 * CVSS v2, ou nenhuma métrica de severidade) — "medium" por ser um meio-termo seguro: não esconde o
 * achado como se fosse baixo risco, mas também não dispara o alarme máximo sem embasamento. */
const DEFAULT_SEVERITY: VulnSeverityTier = "medium";

function resolveSeverity(vuln: OsvVulnerability): VulnSeverityTier {
  const cvssV3 = vuln.severity?.find((entry) => entry.type === "CVSS_V3");
  if (!cvssV3) return DEFAULT_SEVERITY;
  const score = cvssV3BaseScore(cvssV3.score);
  return score === undefined ? DEFAULT_SEVERITY : severityTierFromCvssScore(score);
}

/** Primeira versão que já corrige a vulnerabilidade, se a OSV declarar um evento `fixed` em alguma
 * faixa desta entrada `affected` — útil pra sugerir o upgrade direto na nota/relatório. */
function fixedVersionOf(affected: OsvAffected): string | undefined {
  for (const range of affected.ranges ?? []) {
    const fixedEvent = range.events.find((event) => event.fixed !== undefined);
    if (fixedEvent?.fixed) return fixedEvent.fixed;
  }
  return undefined;
}

/** Cruza UMA dependência contra a lista de vulnerabilidades já pré-filtrada pro mesmo
 * (ecosystem, name) — a checagem de versão/faixa afetada é o que decide se vira um match de verdade. */
export function matchDependencyAgainstVulnerabilities(
  dependency: PackageDependency,
  vulnerabilities: OsvVulnerability[],
): VulnMatch[] {
  const matches: VulnMatch[] = [];
  for (const vuln of vulnerabilities) {
    const affectedEntry = vuln.affected.find(
      (affected) => affected.package.ecosystem === dependency.ecosystem && affected.package.name === dependency.name,
    );
    if (!affectedEntry || !isVersionAffected(dependency.version, affectedEntry)) continue;
    matches.push({
      ecosystem: dependency.ecosystem,
      packageName: dependency.name,
      version: dependency.version,
      evidence: dependency.evidence,
      vulnerabilityId: vuln.id,
      summary: vuln.summary,
      severity: resolveSeverity(vuln),
      fixedVersion: fixedVersionOf(affectedEntry),
    });
  }
  return matches;
}

/** Índice em memória do espelho local: `"<ecosystem>:<name>"` -> lista de registros OSV que
 * mencionam esse pacote em algum `affected[]`. Montado por `dbIndex.ts` (próximo incremento) a partir
 * dos arquivos JSON baixados — aqui só define o formato que o matcher consome. */
export type VulnDbIndex = Map<string, OsvVulnerability[]>;

export function vulnDbIndexKey(ecosystem: string, name: string): string {
  return `${ecosystem}:${name}`;
}

/** Cruza uma lista inteira de dependências (já filtrada de dependências internas via
 * `filterInternalDependencies`) contra o índice local — zero rede, zero I/O além do que já estiver
 * carregado em `db`. */
export function matchDependenciesAgainstDb(dependencies: PackageDependency[], db: VulnDbIndex): VulnMatch[] {
  const matches: VulnMatch[] = [];
  for (const dependency of dependencies) {
    const candidates = db.get(vulnDbIndexKey(dependency.ecosystem, dependency.name));
    if (!candidates) continue;
    matches.push(...matchDependencyAgainstVulnerabilities(dependency, candidates));
  }
  return matches;
}
