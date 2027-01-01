#!/usr/bin/env node
import path from "node:path";
import { analyzeGroup } from "../config/groupAnalysis.js";
import { loadGroupConfig } from "../config/groupConfig.js";
import { DEFAULT_VULN_DB_PATH } from "../config/vulnDbConfig.js";
import { writeManifest } from "../config/manifest.js";
import { runUpdateObsidianGraph } from "../tools/updateObsidianGraph.js";
import { runGenerateHtmlReport } from "../tools/generateHtmlReport.js";
import { runGenerateImpactReport } from "../tools/generateImpactReport.js";
import { runImpactCheck } from "../impact/impactCheck.js";
import { runCheckDependencyVulnerabilities } from "../tools/checkDependencyVulnerabilities.js";
import { checkVulnDbStatus, downloadOsvMirror } from "../vuln/dbMirror.js";
import { relevantEcosystems } from "../vuln/extractDependencies.js";
import type { PackageEcosystem } from "../vuln/types.js";

/**
 * CLI standalone — não passa pelo protocolo MCP. Duas razões de existir: (1) rodar de dentro do
 * próprio CI/pre-commit de UM repositório, sem cliente MCP disponível (ver Fase 8 do plano de
 * produtização: git hook e gate de CI vão reaproveitar este binário); (2) dar a quem não usa um
 * cliente MCP (ou só quer rodar do terminal mesmo) acesso ao mesmo fluxo de dia a dia que a tool MCP
 * oferece pra uma IA — scan, grafo/vault, relatório HTML, análise de impacto. Cada subcomando abaixo
 * chama exatamente a mesma função `runX` que a tool MCP correspondente usa (`src/tools/*.ts`), pra
 * nunca divergir do que o agente faz quando chamado por uma IA.
 *
 * `vuln-db-status`/`update-vuln-db` ficam DE PROPÓSITO só aqui, sem tool MCP equivalente — são as
 * duas únicas operações de todo o agente que acessam rede, e devem ser sempre um comando deliberado
 * de quem opera a máquina, nunca algo que uma IA decida disparar sozinha.
 */

function parseFlags(args: string[]): { positional: string[]; flags: Record<string, string> } {
  const positional: string[] = [];
  const flags: Record<string, string> = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      flags[key] = args[i + 1];
      i++;
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

function runScan(args: string[]): void {
  const { positional, flags } = parseFlags(args);
  const repoPath = path.resolve(positional[0] ?? process.cwd());
  const repoId = flags["repo-id"] ?? path.basename(repoPath);
  const outPath = flags["out"] ? path.resolve(flags["out"]) : undefined;

  const manifest = writeManifest(repoPath, repoId, outPath);
  console.log(JSON.stringify(manifest, null, 2));
}

async function runUpdateGraph(args: string[]): Promise<void> {
  const { flags } = parseFlags(args);
  const result = await runUpdateObsidianGraph({ configPath: flags["config"], vaultPath: flags["vault"] });
  console.log(JSON.stringify(result, null, 2));
}

function runHtmlReport(args: string[]): void {
  const { flags } = parseFlags(args);
  const result = runGenerateHtmlReport({ configPath: flags["config"], vaultPath: flags["vault"] });
  console.log(JSON.stringify(result, null, 2));
}

function runImpact(args: string[]): void {
  const { flags } = parseFlags(args);
  if (!flags["repo-id"]) throw new Error("--repo-id é obrigatório (o repositório alterado cujo impacto quer ver).");
  const diff = runImpactCheck({
    configPath: flags["config"],
    repoId: flags["repo-id"],
    persist: flags["no-persist"] === undefined,
  });
  console.log(JSON.stringify(diff, null, 2));
}

function runImpactReport(args: string[]): void {
  const { flags } = parseFlags(args);
  if (!flags["repo-id"]) throw new Error("--repo-id é obrigatório (o repositório cujo impacto está sendo reportado).");
  const result = runGenerateImpactReport({
    configPath: flags["config"],
    repoId: flags["repo-id"],
    vaultPath: flags["vault"],
  });
  console.log(JSON.stringify(result, null, 2));
}

const VALID_ECOSYSTEMS = new Set<PackageEcosystem>(["Maven", "npm", "PyPI", "RubyGems", "Go", "NuGet", "Packagist", "crates.io"]);

function parseEcosystemsFlag(raw: string): PackageEcosystem[] {
  const values = raw
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  for (const value of values) {
    if (!VALID_ECOSYSTEMS.has(value as PackageEcosystem)) {
      throw new Error(`Ecossistema desconhecido: "${value}". Válidos: ${Array.from(VALID_ECOSYSTEMS).join(", ")}.`);
    }
  }
  return values as PackageEcosystem[];
}

/** `--ecosystems` explícito nunca precisa de um `.traceability/config.json` (útil pra sincronizar o
 * espelho ANTES de ter um projeto configurado); omitido, deriva da linguagem dos repos do grupo. */
function resolveEcosystemsAndDbPath(flags: Record<string, string>): { ecosystems: PackageEcosystem[]; dbPath: string } {
  if (flags["ecosystems"]) {
    return {
      ecosystems: parseEcosystemsFlag(flags["ecosystems"]),
      dbPath: flags["db-path"] ? path.resolve(flags["db-path"]) : DEFAULT_VULN_DB_PATH,
    };
  }
  const config = loadGroupConfig(flags["config"]);
  const { repos } = analyzeGroup(flags["config"]);
  const ecosystems = relevantEcosystems(repos);
  if (ecosystems.length === 0) {
    throw new Error(
      "Nenhum ecossistema com equivalente na OSV detectado nos repositórios do grupo. Informe --ecosystems " +
        "explicitamente (ex: --ecosystems npm,Maven).",
    );
  }
  return { ecosystems, dbPath: flags["db-path"] ? path.resolve(flags["db-path"]) : (config.vulnerabilityCheck?.dbPath ?? DEFAULT_VULN_DB_PATH) };
}

async function runVulnDbStatus(args: string[]): Promise<void> {
  const { flags } = parseFlags(args);
  const { ecosystems, dbPath } = resolveEcosystemsAndDbPath(flags);
  const statuses = await checkVulnDbStatus(dbPath, ecosystems);
  console.log(JSON.stringify({ dbPath, statuses }, null, 2));
}

async function runUpdateVulnDb(args: string[]): Promise<void> {
  const { flags } = parseFlags(args);
  const { ecosystems, dbPath } = resolveEcosystemsAndDbPath(flags);
  const synced = await downloadOsvMirror(dbPath, ecosystems);
  console.log(JSON.stringify({ dbPath, synced }, null, 2));
}

function runVulnCheck(args: string[]): void {
  const { flags } = parseFlags(args);
  const result = runCheckDependencyVulnerabilities({
    configPath: flags["config"],
    dbPath: flags["db-path"] ? path.resolve(flags["db-path"]) : undefined,
  });
  console.log(JSON.stringify(result, null, 2));
}

function printUsage(): void {
  console.error(
    [
      "Uso: traceability-agent <comando> [opções]",
      "",
      "  scan [repoPath] [--repo-id <id>] [--out <path>]",
      "      Analisa repoPath (default: diretório atual) sozinho, sem conhecer nenhum repositório",
      "      irmão, e grava o manifesto em <repoPath>/.traceability/manifest.json (ou em --out).",
      "",
      "  update-graph [--config <path>] [--vault <path>]",
      "      Escaneia o grupo inteiro (.traceability/config.json do diretório atual, ou --config) e",
      "      grava/atualiza as notas do vault Obsidian, incluindo a visão macro (index.md). Com",
      "      \"remoteDiscovery.enabled\": true no config, também busca repositórios-irmão direto no",
      "      GitHub (via registry público ou sondando a allowlist de donos) — único comando que acessa",
      "      rede pra isso, só pra donos explicitamente autorizados.",
      "",
      "  html-report [--config <path>] [--vault <path>]",
      "      Gera o relatório HTML autocontido do grupo em Reports/html-report__<groupId>.html.",
      "",
      "  impact --repo-id <id> [--config <path>] [--no-persist]",
      "      Compara o grafo atual do grupo contra o snapshot salvo, pro repositório informado.",
      "      --no-persist não recalibra o snapshot salvo (útil pra checagem exploratória repetida).",
      "",
      "  impact-report --repo-id <id> [--config <path>] [--vault <path>]",
      "      Recalcula o impacto (somente leitura) e grava o relatório markdown + anota as notas de",
      "      integração afetadas no vault.",
      "",
      "  vuln-db-status [--ecosystems npm,Maven,...] [--config <path>] [--db-path <path>]",
      "      ÚNICA requisição de rede desta checagem: compara o md5Hash que a OSV reporta AGORA contra",
      "      o do último 'update-vuln-db' — não baixa o dump, não envia nada sobre o projeto. Sem",
      "      --ecosystems, deriva automaticamente das linguagens dos repos do grupo.",
      "",
      "  update-vuln-db [--ecosystems npm,Maven,...] [--config <path>] [--db-path <path>]",
      "      Baixa/sincroniza o espelho LOCAL de vulnerabilidades (OSV) pros ecossistemas informados —",
      "      único comando de todo o agente que baixa conteúdo de terceiro. Sempre manual, nunca",
      "      disparado por 'update-graph'/'vuln-check' nem pela tool MCP equivalente.",
      "",
      "  vuln-check [--config <path>] [--db-path <path>]",
      "      Cruza as dependências de terceiro do grupo contra o espelho JÁ SINCRONIZADO (zero rede) —",
      "      exige 'vulnerabilityCheck.enabled: true' no config e 'update-vuln-db' já ter rodado antes.",
      "",
      "--config default: <cwd>/.traceability/config.json. --vault default: campo vaultPath do config,",
      "ou o vault compartilhado padrão se nenhum dos dois for informado.",
    ].join("\n"),
  );
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  try {
    switch (command) {
      case "scan":
        runScan(rest);
        break;
      case "update-graph":
        await runUpdateGraph(rest);
        break;
      case "html-report":
        runHtmlReport(rest);
        break;
      case "impact":
        runImpact(rest);
        break;
      case "impact-report":
        runImpactReport(rest);
        break;
      case "vuln-db-status":
        await runVulnDbStatus(rest);
        break;
      case "update-vuln-db":
        await runUpdateVulnDb(rest);
        break;
      case "vuln-check":
        runVulnCheck(rest);
        break;
      default:
        printUsage();
        process.exitCode = command ? 1 : 0;
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

main();
