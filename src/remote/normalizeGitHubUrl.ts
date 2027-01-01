import type { GitHubRepoRef } from "./types.js";

/** Formato aceito pro campo `repository` dos registries de pacote — ou a string crua (forma mais
 * antiga/simples do campo), ou o objeto `{ url, type?, directory? }` (forma moderna, a única que
 * carrega `directory` pra pacotes publicados de dentro de um monorepo). */
export type RawRepositoryField = string | { url?: string; directory?: string; [extra: string]: unknown } | undefined | null;

/**
 * Normaliza o campo `repository` (como aparece em registry.npmjs.org, pypi.org/pypi/.../json, etc.)
 * pra `{owner, repo, directory?}` — só aceita github.com, todo o resto (GitLab, Bitbucket, URL
 * inválida, campo ausente) retorna `undefined` de propósito: a fronteira de segurança desta
 * feature (`allowedOwners`) só faz sentido se a gente sequer TENTAR seguir um host que não seja o
 * GitHub. Cobre os formatos reais observados em pacotes públicos reais (testado contra
 * registry.npmjs.org: lodash, express, axios, react, left-pad, @types/node, chalk, is-odd):
 * `git+https://`, `git+ssh://git@`, `https://` puro (sem prefixo `git+`), a forma curta
 * `github:owner/repo`, e a forma scp-like `git@github.com:owner/repo.git`.
 */
export function normalizeGitHubRepo(repository: RawRepositoryField): GitHubRepoRef | undefined {
  if (!repository) return undefined;
  const raw = typeof repository === "string" ? repository : repository.url;
  const directory = typeof repository === "object" ? repository.directory : undefined;
  if (!raw) return undefined;

  const shorthand = /^github:([\w.-]+)\/([\w.-]+?)(?:\.git)?$/.exec(raw);
  if (shorthand) return { owner: shorthand[1], repo: shorthand[2], directory };

  const normalized = raw
    .replace(/^git\+/, "")
    .replace(/^git@([\w.-]+):/, "https://$1/")
    .replace(/^ssh:\/\/git@/, "https://");

  let url: URL;
  try {
    url = new URL(normalized);
  } catch {
    return undefined;
  }
  if (url.hostname !== "github.com") return undefined;

  const match = /^\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(url.pathname);
  if (!match) return undefined;
  return { owner: match[1], repo: match[2], directory };
}
