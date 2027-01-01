import type { Language, RepoAnalysisResult } from "../adapters/types.js";
import type { PackageDependency, PackageEcosystem } from "./types.js";

/** Ecossistema OSV correspondente a cada linguagem suportada — `cpp`/`unknown` ficam de fora de
 * propósito (ver comentário em `types.ts`: CMake não tem equivalente de registro público versionado). */
const ECOSYSTEM_BY_LANGUAGE: Partial<Record<Language, PackageEcosystem>> = {
  java: "Maven",
  kotlin: "Maven",
  node: "npm",
  python: "PyPI",
  ruby: "RubyGems",
  go: "Go",
  csharp: "NuGet",
  php: "Packagist",
  rust: "crates.io",
};

/** Ecossistemas OSV realmente usados por um grupo (deduplicado) — usado pra sincronizar/checar só o
 * que o projeto de fato precisa, em vez de todo ecossistema que a OSV publica. */
export function relevantEcosystems(repos: RepoAnalysisResult[]): PackageEcosystem[] {
  const ecosystems = new Set<PackageEcosystem>();
  for (const repo of repos) {
    const ecosystem = ECOSYSTEM_BY_LANGUAGE[repo.language];
    if (ecosystem) ecosystems.add(ecosystem);
  }
  return Array.from(ecosystems);
}

/**
 * Vários ecossistemas declaram uma FAIXA no manifesto (`^4.17.15` no npm/Cargo, `~> 1.2` no Bundler,
 * `~7.0` no Composer), não a versão exata que fica instalada — isso só existe no lockfile
 * (`package-lock.json`/`Cargo.lock`/`Gemfile.lock`/`composer.lock`), que nenhum adapter lê hoje.
 * Aproximação CONSERVADORA aceita aqui: usa o menor número da faixa como "a versão" pra cruzar
 * contra a base de vulnerabilidades — tende a SUPERESTIMAR o risco (o resolvido de verdade pode ser
 * mais novo e já corrigido), nunca a escondê-lo silenciosamente por causa de uma faixa mais nova no
 * manifesto. Para Maven/Gradle/Go/NuGet, que normalmente já fixam versão exata no manifesto, isso é
 * um no-op (o próprio número já é o primeiro match do regex). Não entende faixa composta
 * (`">=1.0 <2.0"` só pega o "1.0") — limitação conhecida, mesmo espírito das outras aproximações já
 * aceitas no projeto (ex: parser de Cargo.toml linha-a-linha em vez de um parser TOML completo).
 */
function extractConstraintFloor(rawVersion: string): string {
  return /\d+(\.\d+)*/.exec(rawVersion)?.[0] ?? rawVersion;
}

/**
 * Deriva a lista de dependências de terceiros de um repositório já analisado — sem reabrir nenhum
 * manifesto: todo adapter já emite um `IntegrationSignal` do tipo `published_artifact_dependency`
 * para CADA dependência que encontra (o filtro "resolve pra um repo-irmão do grupo" só acontece
 * depois, em `graphBuilder.ts`), então a lista completa já existe em `repo.signals`.
 *
 * Descarta sinais sem versão resolvida (`version` ausente ou `"unknown"`) — sem uma versão real não
 * há o que cruzar contra as faixas afetadas de uma vulnerabilidade, e um falso "match" contra
 * qualquer versão seria pior que não checar aquela dependência.
 */
export function extractPackageDependencies(repo: RepoAnalysisResult): PackageDependency[] {
  const ecosystem = ECOSYSTEM_BY_LANGUAGE[repo.language];
  if (!ecosystem) return [];

  const dependencies: PackageDependency[] = [];
  for (const signal of repo.signals) {
    if (signal.type !== "published_artifact_dependency") continue;
    if (signal.target.kind !== "repo_coordinate") continue;
    if (!signal.version || signal.version === "unknown") continue;
    dependencies.push({
      ecosystem,
      name: signal.target.value,
      version: extractConstraintFloor(signal.version),
      evidence: signal.evidence,
    });
  }
  return dependencies;
}

/** Identidade de um repositório do próprio grupo, no mesmo formato usado por `target.value` nos
 * sinais `published_artifact_dependency` (ver `buildCoordinateIndex` em `graphBuilder.ts`) — usado
 * pra nunca mandar o nome de uma biblioteca INTERNA da empresa pra checagem externa. */
function ownCoordinateKeys(repo: RepoAnalysisResult): string[] {
  const keys: string[] = [];
  const { groupId, artifactId, packageName } = repo.coordinates;
  if (groupId && artifactId) keys.push(`${groupId}:${artifactId}`);
  if (packageName) keys.push(packageName);
  return keys;
}

/**
 * Garantia de privacidade central desta feature: remove qualquer dependência cujo nome bate com a
 * identidade de ALGUM repositório do próprio grupo rastreado — essas nunca são "de terceiro", são um
 * repo interno da empresa, e não devem ser incluídas em nenhuma checagem que toque um banco de dados
 * externo. Verifica identidade direta (não depende de `resolvedRepoId` do grafo já ter sido
 * calculado), então funciona mesmo antes de `buildGraph` rodar.
 */
export function filterInternalDependencies(
  dependencies: PackageDependency[],
  allRepos: RepoAnalysisResult[],
): PackageDependency[] {
  const internalNames = new Set(allRepos.flatMap(ownCoordinateKeys));
  return dependencies.filter((dep) => !internalNames.has(dep.name));
}
