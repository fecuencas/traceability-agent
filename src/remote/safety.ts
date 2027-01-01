import type { GitHubRepoRef, RemoteDiscoveryConfig } from "./types.js";

/**
 * A fronteira de segurança central de toda a feature de descoberta remota: um `GitHubRepoRef`
 * resolvido (de um campo `repository` de registry público, ou de qualquer outra fonte futura)
 * só é seguido se o dono do repositório estiver EXPLICITAMENTE na allowlist do grupo. Comparação
 * case-insensitive (donos do GitHub não diferenciam maiúsculas/minúsculas).
 *
 * Sem isso, um pacote com nome parecido mas `repository.url` apontando pra um fork/typosquat de
 * um atacante faria o agente clonar e escanear código não confiável automaticamente — o mesmo
 * vetor de supply-chain já considerado na checagem de vulnerabilidades (lá o risco era vazar
 * informação; aqui é executar/processar conteúdo de origem não verificada).
 */
export function isOwnerAllowed(ref: GitHubRepoRef, config: RemoteDiscoveryConfig): boolean {
  return config.allowedOwners.some((owner) => owner.toLowerCase() === ref.owner.toLowerCase());
}
