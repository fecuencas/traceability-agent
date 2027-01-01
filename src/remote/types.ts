/** Referência normalizada a um repositório do GitHub — o formato comum que tanto a resolução via
 * registry público (campo `repository` de npm/PyPI/etc.) quanto a descoberta direta (sondar
 * manifestos de uma organização) produzem. */
export interface GitHubRepoRef {
  owner: string;
  repo: string;
  /** Presente quando o pacote/coordinate vem de dentro de um monorepo (ex: um pacote do
   * DefinitelyTyped publicado a partir de `types/node`) — só essa subpasta deve ser escaneada,
   * nunca o repositório inteiro. */
  directory?: string;
}

/**
 * Config de descoberta remota — opt-in, por grupo. `allowedOwners` é OBRIGATÓRIO e não tem
 * default: é a fronteira de segurança central desta feature (ver `isOwnerAllowed` em
 * `safety.ts`) — sem ela, um pacote malicioso poderia declarar um `repository.url` apontando pra
 * qualquer lugar e o agente seguiria cegamente, virando um vetor de ataque de supply-chain (mesmo
 * tema já tratado na checagem de vulnerabilidades, só que aqui o risco é "clonar/escanear código
 * de um atacante" em vez de "vazar nome de dependência").
 */
export interface RemoteDiscoveryConfig {
  enabled: boolean;
  allowedOwners: string[];
  /** Profundidade máxima da expansão BFS a partir do(s) repo(s) semente — default 1 (só os
   * vizinhos diretos, não os vizinhos dos vizinhos) pra não arriscar "escanear a internet inteira"
   * por engano num grupo com muitas dependências transitivas. */
  maxDepth?: number;
}
