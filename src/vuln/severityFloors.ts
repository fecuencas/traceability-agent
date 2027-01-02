import { SEVERITY_RANK, type NodeSeverity } from "../graph/nodeSeverity.js";
import type { RepoVulnMatches, VulnSeverityTier } from "./types.js";

/** Reaproveita o farol de 4 cores que o grafo já usa em vez de introduzir uma escala nova só pra
 * vulnerabilidade — `critical` é a única tier que por si só já justifica vermelho (quebra direta);
 * `high` fica no laranja de "impacto" (sério, mas não necessariamente inviabiliza o repositório);
 * `medium`/`low` ficam no amarelo de "aviso, vale revisar". */
const FLOOR_BY_TIER: Record<VulnSeverityTier, NodeSeverity> = {
  critical: "broken",
  high: "impacted",
  medium: "warning",
  low: "warning",
};

/**
 * Converte o pior tier de vulnerabilidade de cada repositório num "piso" de severidade de nó, pra
 * alimentar `computeNodeSeverities`/`severityOf` como `severityFloors` — só PROMOVE a cor do próprio
 * repositório (nunca rebaixa, nunca cascateia pra vizinhos: uma CVE numa dependência de um
 * repositório não torna seus parceiros de integração "impactados", ao contrário de uma integração
 * realmente quebrada).
 */
export function worstVulnSeverityByRepo(byRepo: RepoVulnMatches[]): Map<string, NodeSeverity> {
  const floors = new Map<string, NodeSeverity>();
  for (const { repoId, matches } of byRepo) {
    for (const match of matches) {
      const floor = FLOOR_BY_TIER[match.severity];
      const current = floors.get(repoId);
      if (!current || SEVERITY_RANK[floor] > SEVERITY_RANK[current]) floors.set(repoId, floor);
    }
  }
  return floors;
}
