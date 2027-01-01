import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { assertSafeId } from "./safeId.js";
import type { RemoteDiscoveryConfig } from "../remote/types.js";

const DEFAULT_CONFIG_RELATIVE_PATH = path.join(".traceability", "config.json");
const REGISTRY_PATH = path.join(os.homedir(), ".traceability-agent", "registry.json");

export interface GroupRepoConfig {
  id: string;
  /** Caminho absoluto ou relativo ao diretório do arquivo de config — obrigatório SÓ se `manifestPath`
   * não for informado (o repo então é re-escaneado agora); com `manifestPath`, é opcional. */
  path?: string;
  /** Resolve este repo a partir de um manifesto pré-gerado (`writeManifest`/CLI `scan`) em vez de
   * re-escanear agora — permite descrever um grupo sem checkout local de todos os repos. Relativo
   * ao diretório do config, como `path`. */
  manifestPath?: string;
  language?: string;
  buildSystem?: string;
  coordinates: string[];
  /** Base URLs/hosts que este repo expõe — usado para resolver sinais outbound_http de outros repos do grupo. */
  endpoints?: string[];
  /** Nome a usar no lugar de `id` para o ARQUIVO da nota deste repositório no vault (`Repos/<groupId>/
   * <displayName>.md`) — e, por consequência, o que o Graph View NATIVO do Obsidian exibe (ele sempre
   * usa o nome do arquivo, nunca um alias). `id` continua sendo usado em TODO o resto (frontmatter,
   * conteúdo da nota, diagramas Mermaid, grafo/cascata, snapshot/diff entre scans) — só o nome do
   * arquivo muda. Útil quando `id`/o nome real do repositório é muito longo (ex: convenção de nome
   * corporativa) e deixa os nós do Graph View nativo enormes/ilegíveis. Validado com a mesma regra de
   * `id` (vira nome de arquivo). Se não informado, usa `maxRepoNameLength` do grupo (abaixo) como
   * fallback automático; sem nenhum dos dois, usa `id` sem alteração (comportamento de sempre). */
  displayName?: string;
}

export interface GroupConfig {
  groupId: string;
  /** Caminho absoluto do arquivo de config carregado — usado para localizar o state/ ao lado dele. */
  configPath: string;
  repos: GroupRepoConfig[];
  /** Auto-descobre `.traceability/manifest.json` em cada subpasta imediata deste diretório —
   * mesclado com `repos[]` (entradas explícitas em `repos[]` vencem quando o mesmo repoId aparece
   * nos dois, já que só elas podem carregar `endpoints`). Relativo ao diretório do config. */
  manifestsDir?: string;
  /** Vault do Obsidian DEDICADO deste grupo — se informado, `update_obsidian_graph`/
   * `generate_html_report` gravam aqui em vez do vault compartilhado padrão
   * (`DEFAULT_VAULT_PATH`), e a visão macro (`index.md`) deste vault só lista grupos que também
   * apontam pra ele (nunca mistura com grupos do vault compartilhado ou de outro vault dedicado).
   * Só perde efeito se a tool receber `vaultPath` explícito na chamada (esse sempre vence). Relativo
   * ao diretório do config, como `path`/`manifestPath`. */
  vaultPath?: string;
  /** Limite de caracteres (default: sem limite) para o nome do ARQUIVO de nota de repositório —
   * qualquer `id` de repo mais longo que isso, sem `displayName` explícito, é truncado nesse tamanho
   * e recebe um sufixo hash curto e estável (ex: "payments-platform-checkout-servi~a1b2c3.md") pra
   * nunca colidir com outro repo cujo id só diverge DEPOIS do limite — comum quando todos os repos de
   * uma empresa compartilham um prefixo longo. Só afeta o nome do arquivo/Graph View nativo; `id`
   * completo continua em todo o resto (ver `GroupRepoConfig.displayName`, que tem prioridade sobre
   * este limite quando ambos se aplicam ao mesmo repo). */
  maxRepoNameLength?: number;
  /** Checagem de vulnerabilidades conhecidas (CVE/GHSA) nas dependências de terceiro do grupo, via
   * espelho LOCAL da OSV (https://osv.dev) — nunca consulta rede no momento do scan. Opt-in de
   * propósito (ausente/`enabled: false` = desligado): precisa do espelho local já sincronizado via
   * `update-vuln-db` (comando CLI, nunca disparado automaticamente) antes de ativar. */
  vulnerabilityCheck?: {
    enabled: boolean;
    /** Caminho do espelho local (relativo ao diretório do config, como `path`/`vaultPath`) — default:
     * `~/.traceability-agent/vuln-db/` (compartilhado entre grupos, mesma filosofia do vault padrão). */
    dbPath?: string;
  };
  /** Descoberta remota de repositórios-irmão via GitHub — resolve uma dependência não encontrada
   * localmente (via registry público ou sondando a allowlist abaixo) e busca/escaneia o código dela
   * automaticamente, sem precisar que o repo esteja clonado nem listado em `repos[]`. Opt-in de
   * propósito: `allowedOwners` é OBRIGATÓRIO quando `enabled: true` (ver `src/remote/safety.ts`) —
   * sem essa allowlist explícita, um pacote com `repository.url` malicioso faria o agente clonar e
   * escanear código de origem não confiável. */
  remoteDiscovery?: RemoteDiscoveryConfig;
}

interface RawGroupConfig {
  groupId: string;
  repos: GroupRepoConfig[];
  manifestsDir?: string;
  maxRepoNameLength?: number;
  vaultPath?: string;
  vulnerabilityCheck?: { enabled: boolean; dbPath?: string };
  remoteDiscovery?: RemoteDiscoveryConfig;
}

/**
 * Resolve o caminho do arquivo de config: se `configPath` for informado, usa ele (relativo ao cwd se
 * não for absoluto); senão, procura `.traceability/config.json` a partir do diretório atual — o
 * projeto que quiser ser rastreado pelo traceability-agent cria esse arquivo na própria raiz.
 */
export function resolveConfigPath(configPath?: string): string {
  if (configPath) return path.isAbsolute(configPath) ? configPath : path.resolve(process.cwd(), configPath);
  return path.resolve(process.cwd(), DEFAULT_CONFIG_RELATIVE_PATH);
}

export function loadGroupConfig(configPath?: string): GroupConfig {
  const resolvedPath = resolveConfigPath(configPath);
  if (!fs.existsSync(resolvedPath)) {
    throw new Error(
      `Config de rastreabilidade não encontrada em ${resolvedPath}. Crie um arquivo .traceability/config.json ` +
        `na raiz do projeto (ou passe configPath explicitamente) com { "groupId": "...", "repos": [...] }.`,
    );
  }
  const raw = JSON.parse(fs.readFileSync(resolvedPath, "utf8")) as RawGroupConfig;
  // groupId/repos[].id viram nome de arquivo/pasta dentro do vault (obsidianWriter.ts) — validados
  // aqui, na fronteira de leitura do config, para que um id malicioso ("../../../etc/algo") seja
  // rejeitado com um erro claro em vez de escrever fora do vault mais adiante.
  assertSafeId(raw.groupId, `groupId em ${resolvedPath}`);
  for (const repo of raw.repos) {
    assertSafeId(repo.id, `repos[].id em ${resolvedPath}`);
    if (repo.displayName !== undefined) assertSafeId(repo.displayName, `repos[].displayName do repositório "${repo.id}" em ${resolvedPath}`);
  }
  if (raw.remoteDiscovery?.enabled && (raw.remoteDiscovery.allowedOwners ?? []).length === 0) {
    throw new Error(
      `"remoteDiscovery.enabled": true em ${resolvedPath} exige "allowedOwners" não-vazio — é a ` +
        'allowlist que impede o agente de seguir cegamente um repositório malicioso. Ex: "allowedOwners": ["minha-empresa"].',
    );
  }
  // resolvedPath = <projectRoot>/.traceability/config.json -> paths relativos são relativos a <projectRoot>,
  // não à própria pasta .traceability (senão "./order-service" resolveria para dentro de .traceability/).
  const projectRoot = path.dirname(path.dirname(resolvedPath));
  const resolveRelative = (value: string): string => (path.isAbsolute(value) ? value : path.resolve(projectRoot, value));

  return {
    groupId: raw.groupId,
    configPath: resolvedPath,
    repos: raw.repos.map((repo) => ({
      ...repo,
      path: repo.path ? resolveRelative(repo.path) : undefined,
      manifestPath: repo.manifestPath ? resolveRelative(repo.manifestPath) : undefined,
    })),
    manifestsDir: raw.manifestsDir ? resolveRelative(raw.manifestsDir) : undefined,
    vaultPath: raw.vaultPath ? resolveRelative(raw.vaultPath) : undefined,
    maxRepoNameLength: raw.maxRepoNameLength,
    vulnerabilityCheck: raw.vulnerabilityCheck
      ? { enabled: raw.vulnerabilityCheck.enabled, dbPath: raw.vulnerabilityCheck.dbPath ? resolveRelative(raw.vulnerabilityCheck.dbPath) : undefined }
      : undefined,
    remoteDiscovery: raw.remoteDiscovery,
  };
}

interface RegistryEntry {
  groupId: string;
  configPath: string;
  lastUpdatedAt: string;
}

interface Registry {
  entries: RegistryEntry[];
}

function loadRegistry(): Registry {
  if (!fs.existsSync(REGISTRY_PATH)) return { entries: [] };
  return JSON.parse(fs.readFileSync(REGISTRY_PATH, "utf8")) as Registry;
}

/** Registra (ou atualiza) este config no índice leve usado para montar a visão macro entre projetos. */
export function recordGroupInRegistry(groupId: string, configPath: string, timestamp: string): void {
  const registry = loadRegistry();
  const existingIndex = registry.entries.findIndex((entry) => entry.configPath === configPath);
  const entry: RegistryEntry = { groupId, configPath, lastUpdatedAt: timestamp };
  if (existingIndex === -1) {
    registry.entries.push(entry);
  } else {
    registry.entries[existingIndex] = entry;
  }
  fs.mkdirSync(path.dirname(REGISTRY_PATH), { recursive: true });
  fs.writeFileSync(REGISTRY_PATH, JSON.stringify(registry, null, 2), "utf8");
}

export function listRegisteredGroups(): RegistryEntry[] {
  return loadRegistry().entries;
}

export function removeGroupFromRegistry(configPath: string): void {
  const registry = loadRegistry();
  registry.entries = registry.entries.filter((entry) => entry.configPath !== configPath);
  fs.mkdirSync(path.dirname(REGISTRY_PATH), { recursive: true });
  fs.writeFileSync(REGISTRY_PATH, JSON.stringify(registry, null, 2), "utf8");
}
