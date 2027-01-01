import type { RepoAnalysisResult } from "../adapters/types.js";
import type { GroupConfig } from "../config/groupConfig.js";
import { DEFAULT_VULN_DB_PATH } from "../config/vulnDbConfig.js";
import { loadLocalDb } from "./dbIndex.js";
import { extractPackageDependencies, filterInternalDependencies, relevantEcosystems } from "./extractDependencies.js";
import { matchDependenciesAgainstDb } from "./matcher.js";
import type { RepoVulnMatches } from "./types.js";

export type GroupVulnCheckStatus = "disabled" | "empty-db" | "ok";

export interface GroupVulnCheckResult {
  status: GroupVulnCheckStatus;
  dbPath?: string;
  dependenciesChecked: number;
  byRepo: RepoVulnMatches[];
}

/**
 * Núcleo "soft" de checagem de vulnerabilidades — nunca lança erro, só reporta por que não rodou
 * (`status !== "ok"`). Usado por superfícies onde a checagem é MAIS UMA seção do resultado, não o
 * propósito único da chamada (`generate_html_report`/`update_obsidian_graph`) — ao contrário de
 * `runCheckDependencyVulnerabilities` (a tool dedicada em `src/tools/checkDependencyVulnerabilities.ts`),
 * que FALHA alto quando a checagem não está pronta, já que ali é o único motivo de ter chamado.
 */
export function computeGroupVulnMatches(
  config: GroupConfig,
  repos: RepoAnalysisResult[],
  dbPathOverride?: string,
): GroupVulnCheckResult {
  if (!config.vulnerabilityCheck?.enabled) {
    return { status: "disabled", dependenciesChecked: 0, byRepo: [] };
  }

  const dbPath = dbPathOverride ?? config.vulnerabilityCheck.dbPath ?? DEFAULT_VULN_DB_PATH;
  const ecosystems = relevantEcosystems(repos);
  const db = loadLocalDb(dbPath, ecosystems);
  if (db.size === 0) {
    return { status: "empty-db", dbPath, dependenciesChecked: 0, byRepo: [] };
  }

  const byRepo: RepoVulnMatches[] = [];
  let dependenciesChecked = 0;
  for (const repo of repos) {
    const dependencies = filterInternalDependencies(extractPackageDependencies(repo), repos);
    dependenciesChecked += dependencies.length;
    const matches = matchDependenciesAgainstDb(dependencies, db);
    if (matches.length > 0) byRepo.push({ repoId: repo.repoId, matches });
  }
  return { status: "ok", dbPath, dependenciesChecked, byRepo };
}
