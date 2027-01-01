import { normalizeGitHubRepo } from "./normalizeGitHubUrl.js";
import type { RawRepositoryField } from "./normalizeGitHubUrl.js";
import type { GitHubRepoRef } from "./types.js";

/**
 * Resolve uma coordinate de dependência via registry público — só npm (`registry.npmjs.org`) por
 * enquanto. Mesmo espírito dos outros gaps já documentados no projeto (ex: o adapter Go não cobre
 * `sarama`): PyPI/Maven Central/crates.io/etc. ficam pra um incremento futuro, quando o primeiro
 * ecossistema provar que o desenho aguenta o uso real.
 *
 * Só serve pra dependências OPEN SOURCE de verdade publicadas num registry público — pacotes
 * internos de uma empresa nunca aparecem aqui (ver `githubDiscovery.ts` pro caso sem registry).
 */
export async function resolveViaNpmRegistry(packageName: string, fetchImpl: typeof fetch = fetch): Promise<GitHubRepoRef | undefined> {
  const response = await fetchImpl(`https://registry.npmjs.org/${encodeURIComponent(packageName)}`);
  if (!response.ok) return undefined;
  const body = (await response.json()) as {
    repository?: RawRepositoryField;
    "dist-tags"?: { latest?: string };
    versions?: Record<string, { repository?: RawRepositoryField }>;
  };
  const latest = body["dist-tags"]?.latest;
  // O campo `repository` às vezes só existe dentro da versão mais recente, não na raiz do
  // documento — confirmado contra dados reais do registry (todos os 8 pacotes testados tinham os
  // dois, mas não há garantia disso pra todo pacote publicado).
  const repository = (latest ? body.versions?.[latest]?.repository : undefined) ?? body.repository;
  return normalizeGitHubRepo(repository);
}
