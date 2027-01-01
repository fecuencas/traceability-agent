import { buildCoordinateIndex } from "../graph/graphBuilder.js";
import type { RepoAnalysisResult } from "../adapters/types.js";
import { isOwnerAllowed } from "./safety.js";
import type { GitHubRepoRef, RemoteDiscoveryConfig } from "./types.js";

export interface ExpandRemoteGraphOptions {
  config: RemoteDiscoveryConfig;
  /** Resolve uma coordinate via registry público (ex: `resolveViaNpmRegistry`). */
  resolveViaRegistry: (coordinate: string) => Promise<GitHubRepoRef | undefined>;
  /** Descoberta sem registry, sondando os donos da allowlist (ex: `discoverViaOwnerProbe`,
   * adaptado pra devolver `GitHubRepoRef`). */
  discoverViaOwnerProbe: (coordinate: string, owners: string[]) => Promise<GitHubRepoRef | undefined>;
  /** Busca + analisa um repositório já resolvido (ex: `fetchGitHubRepo` seguido de
   * `analyzeRepository`). Recebe a própria coordinate como `repoId` do resultado. */
  fetchAndAnalyze: (ref: GitHubRepoRef, coordinate: string) => Promise<RepoAnalysisResult>;
}

/**
 * Expansão BFS a partir de um conjunto de repositórios já analisados (locais ou de manifesto) —
 * pra cada sinal `published_artifact_dependency` cuja coordinate não bate com NENHUM repo já
 * conhecido (local, descoberto antes, ou nesta mesma rodada), tenta resolver e buscar o
 * repositório remoto correspondente: primeiro via registry público, e só se isso falhar (caso
 * comum de dependência interna de empresa, nunca publicada num registry), via sondagem direta na
 * allowlist de donos do GitHub.
 *
 * Profundidade controlada por `config.maxDepth` (default 1 — só os vizinhos diretos dos repos
 * originais, não os vizinhos dos vizinhos) e um conjunto de coordinates já vistas, pra nunca
 * processar a mesma duas vezes nem entrar em loop se dois repos dependerem um do outro.
 *
 * Desativada (`config.enabled: false`) devolve a lista original sem nenhuma tentativa de rede.
 */
export async function expandRemoteGraph(
  seedRepos: RepoAnalysisResult[],
  options: ExpandRemoteGraphOptions,
): Promise<RepoAnalysisResult[]> {
  if (!options.config.enabled) return seedRepos;

  const maxDepth = options.config.maxDepth ?? 1;
  const discovered: RepoAnalysisResult[] = [];
  const visitedCoordinates = new Set<string>();
  let frontier = seedRepos;

  for (let depth = 0; depth < maxDepth && frontier.length > 0; depth++) {
    // Recalculado a cada nível: repos descobertos no nível anterior também contam como "já
    // conhecidos" pro próximo — evita buscar de novo algo que acabou de ser resolvido.
    const knownCoordinates = buildCoordinateIndex([...seedRepos, ...discovered]);
    const nextFrontier: RepoAnalysisResult[] = [];

    for (const repo of frontier) {
      const unresolvedCoordinates = new Set(
        repo.signals
          .filter((signal) => signal.type === "published_artifact_dependency" && signal.target.kind === "repo_coordinate")
          .map((signal) => signal.target.value)
          .filter((coordinate) => !knownCoordinates.has(coordinate) && !visitedCoordinates.has(coordinate)),
      );

      for (const coordinate of unresolvedCoordinates) {
        visitedCoordinates.add(coordinate);

        const ref = (await options.resolveViaRegistry(coordinate)) ?? (await options.discoverViaOwnerProbe(coordinate, options.config.allowedOwners));
        if (!ref) continue;
        // Segunda checagem defensiva: mesmo que `discoverViaOwnerProbe` só devesse sondar donos
        // da allowlist, `resolveViaRegistry` não tem como saber disso sozinho — a allowlist só é
        // de fato respeitada aqui, no único ponto em que um `GitHubRepoRef` vira uma busca real.
        if (!isOwnerAllowed(ref, options.config)) continue;

        const analyzed = await options.fetchAndAnalyze(ref, coordinate);
        discovered.push(analyzed);
        nextFrontier.push(analyzed);
      }
    }

    frontier = nextFrontier;
  }

  return [...seedRepos, ...discovered];
}
