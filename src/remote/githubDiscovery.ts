const GITHUB_API_BASE = "https://api.github.com";

export interface GitHubApiOptions {
  fetchImpl?: typeof fetch;
  /** Token de autenticação — necessário pra repositórios privados, opcional pra públicos (com
   * limite de taxa bem menor sem ele). Default: variável de ambiente `GITHUB_TOKEN`, NUNCA lido de
   * `.traceability/config.json` — esse arquivo é feito pra ser versionado no projeto rastreado. */
  token?: string;
}

function resolveToken(options: GitHubApiOptions): string | undefined {
  return options.token ?? process.env.GITHUB_TOKEN;
}

function authHeaders(options: GitHubApiOptions): HeadersInit {
  const token = resolveToken(options);
  return token ? { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" } : { Accept: "application/vnd.github+json" };
}

interface GitHubRepoListEntry {
  name: string;
  owner: { login: string };
}

/**
 * Lista os repositórios de um dono — tenta `/orgs/{owner}/repos` primeiro (funciona quando
 * `owner` é uma organização, inclui privados que o token enxerga), e cai pra
 * `/user/repos?affiliation=owner` (filtrado pelo dono) quando `owner` é a própria conta pessoal
 * autenticada — essa segunda forma foi necessária na prática: `/users/{owner}/repos` (o endpoint
 * óbvio) só retorna repositórios PÚBLICOS, mesmo autenticado, então nunca acharia os privados.
 */
export async function listOwnerRepos(owner: string, options: GitHubApiOptions = {}): Promise<string[]> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const headers = authHeaders(options);

  const orgResponse = await fetchImpl(`${GITHUB_API_BASE}/orgs/${encodeURIComponent(owner)}/repos?per_page=100`, { headers });
  if (orgResponse.ok) {
    const repos = (await orgResponse.json()) as GitHubRepoListEntry[];
    return repos.map((repo) => repo.name);
  }

  const userResponse = await fetchImpl(`${GITHUB_API_BASE}/user/repos?per_page=100&affiliation=owner`, { headers });
  if (!userResponse.ok) {
    throw new Error(`Falha ao listar repositórios de "${owner}": nem /orgs/${owner}/repos nem /user/repos funcionaram (HTTP ${userResponse.status}).`);
  }
  const repos = (await userResponse.json()) as GitHubRepoListEntry[];
  return repos.filter((repo) => repo.owner.login.toLowerCase() === owner.toLowerCase()).map((repo) => repo.name);
}

async function fetchFileContent(owner: string, repo: string, filePath: string, options: GitHubApiOptions): Promise<string | undefined> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const response = await fetchImpl(`${GITHUB_API_BASE}/repos/${owner}/${repo}/contents/${filePath}`, { headers: authHeaders(options) });
  if (!response.ok) return undefined;
  const body = (await response.json()) as { content?: string; encoding?: string };
  if (!body.content) return undefined;
  return Buffer.from(body.content, body.encoding === "base64" ? "base64" : "utf8").toString("utf8");
}

function extractMavenCoordinate(xml: string): string | undefined {
  const groupId = /<groupId>([^<]+)<\/groupId>/.exec(xml)?.[1];
  const artifactId = /<artifactId>([^<]+)<\/artifactId>/.exec(xml)?.[1];
  return groupId && artifactId ? `${groupId}:${artifactId}` : undefined;
}

function extractNpmCoordinate(json: string): string | undefined {
  try {
    const parsed = JSON.parse(json) as { name?: string };
    return parsed.name;
  } catch {
    return undefined;
  }
}

/** Manifesto + extrator por ecossistema — só Maven (`pom.xml`) e npm (`package.json`) por
 * enquanto, os dois únicos validados contra dados reais (registry do npm + repositórios privados
 * de teste no GitHub). Mesmo espírito dos gaps documentados no resto do projeto: Kotlin/Gradle
 * exigiria reaproveitar a extração de `kotlinGradleAdapter.ts` (fallback por
 * `settings.gradle.kts`), Python/Ruby/etc. não têm um campo de "nome do pacote" tão direto de
 * sondar sem o resto do parser do adapter — deixado pra quando a demanda real pedir. */
const MANIFEST_PROBES: Array<{ fileName: string; extract: (content: string) => string | undefined }> = [
  { fileName: "pom.xml", extract: extractMavenCoordinate },
  { fileName: "package.json", extract: extractNpmCoordinate },
];

/**
 * Sonda um ÚNICO arquivo pequeno por manifesto conhecido (não o repositório inteiro) — o ponto
 * central de eficiência desta descoberta: pra achar 1 repositório certo entre N, custa N chamadas
 * pequenas à Contents API, não N downloads de tarball inteiro. Retorna todas as coordinates
 * encontradas (pode ter mais de um manifesto reconhecido, ou nenhum).
 */
export async function probeRepoCoordinates(owner: string, repo: string, options: GitHubApiOptions = {}): Promise<string[]> {
  const found: string[] = [];
  for (const probe of MANIFEST_PROBES) {
    const content = await fetchFileContent(owner, repo, probe.fileName, options);
    if (!content) continue;
    const coordinate = probe.extract(content);
    if (coordinate) found.push(coordinate);
  }
  return found;
}

/**
 * Descoberta sem registry nenhum — o caso real de empresa: lista os repositórios do(s) dono(s)
 * permitido(s) e sonda cada um até achar a coordinate procurada. Para no primeiro match (ordem de
 * listagem da API do GitHub, não alfabética nem garantida).
 */
export async function discoverViaOwnerProbe(
  coordinate: string,
  owners: string[],
  options: GitHubApiOptions = {},
): Promise<{ owner: string; repo: string } | undefined> {
  for (const owner of owners) {
    const repoNames = await listOwnerRepos(owner, options);
    for (const repoName of repoNames) {
      const coordinates = await probeRepoCoordinates(owner, repoName, options);
      if (coordinates.includes(coordinate)) return { owner, repo: repoName };
    }
  }
  return undefined;
}
