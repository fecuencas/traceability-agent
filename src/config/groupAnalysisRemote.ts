import { analyzeRepository } from "../adapters/adapterRegistry.js";
import type { RepoAnalysisResult } from "../adapters/types.js";
import { buildGraph } from "../graph/graphBuilder.js";
import { discoverViaOwnerProbe } from "../remote/githubDiscovery.js";
import { expandRemoteGraph } from "../remote/expandRemoteGraph.js";
import { fetchGitHubRepo } from "../remote/fetchRepo.js";
import { resolveViaNpmRegistry } from "../remote/registryResolver.js";
import type { GitHubRepoRef } from "../remote/types.js";
import { analyzeGroup, type AnalyzedGroup } from "./groupAnalysis.js";
import type { GroupRepoConfig } from "./groupConfig.js";

export interface AnalyzeGroupWithRemoteDiscoveryDeps {
  resolveViaRegistry?: (coordinate: string) => Promise<GitHubRepoRef | undefined>;
  discoverViaOwnerProbe?: (coordinate: string, owners: string[]) => Promise<GitHubRepoRef | undefined>;
  fetchAndAnalyze?: (ref: GitHubRepoRef) => Promise<RepoAnalysisResult>;
}

function defaultFetchAndAnalyze(ref: GitHubRepoRef): Promise<RepoAnalysisResult> {
  // Usa o nome do repositório do GitHub como repoId, não a coordinate crua — uma coordinate Maven
  // ("com.acme:shared-lib") tem ":" e falharia a validação de id seguro que `obsidianWriter.ts`
  // exige (vira nome de arquivo/pasta no vault).
  return fetchGitHubRepo(ref).then((repoPath) => analyzeRepository(repoPath, ref.repo));
}

/**
 * Variante de `analyzeGroup` que, quando `remoteDiscovery.enabled` está ligado no config, expande
 * o grupo seguindo dependências não resolvidas localmente até repositórios do GitHub — sem exigir
 * que estejam clonados nem listados em `repos[]`. Separada de `analyzeGroup` (que continua 100%
 * síncrona e offline) de propósito: mudar `analyzeGroup` pra assíncrona afetaria toda superfície
 * que já a usa (`map_integrations`, `analyze_impact`, `generate_regression_tests`...) mesmo quando
 * a descoberta remota nunca é usada. Só `update_obsidian_graph`/`update-graph` chamam esta versão
 * por enquanto — o ponto de entrada natural de "montar o mapa completo".
 *
 * Quando `remoteDiscovery` está desligado/ausente, devolve exatamente o mesmo resultado de
 * `analyzeGroup`, sem nenhuma tentativa de rede — o opt-in é real, não só de nome. `deps` é
 * injetável só pra teste (evita rede real na suíte); em produção os 3 sempre usam a implementação
 * de verdade (`resolveViaNpmRegistry`/`discoverViaOwnerProbe`/busca+análise via tarball).
 */
export async function analyzeGroupWithRemoteDiscovery(
  configPath?: string,
  deps: AnalyzeGroupWithRemoteDiscoveryDeps = {},
): Promise<AnalyzedGroup> {
  const base = analyzeGroup(configPath);
  if (!base.config.remoteDiscovery?.enabled) return base;

  const expandedRepos = await expandRemoteGraph(base.repos, {
    config: base.config.remoteDiscovery,
    resolveViaRegistry: deps.resolveViaRegistry ?? resolveViaNpmRegistry,
    discoverViaOwnerProbe: deps.discoverViaOwnerProbe ?? discoverViaOwnerProbe,
    fetchAndAnalyze: deps.fetchAndAnalyze ?? defaultFetchAndAnalyze,
  });

  if (expandedRepos.length === base.repos.length) return base; // nada novo descoberto, nada a refazer

  const discovered = expandedRepos.slice(base.repos.length);
  const repoConfigs: GroupRepoConfig[] = [
    ...base.config.repos,
    ...discovered.map((repo) => ({ id: repo.repoId, coordinates: [], path: repo.repoPath })),
  ];
  const snapshot = buildGraph(base.config.groupId, expandedRepos, repoConfigs);
  return { config: base.config, repos: expandedRepos, snapshot };
}
