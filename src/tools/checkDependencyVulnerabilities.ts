import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { analyzeGroup } from "../config/groupAnalysis.js";
import { loadGroupConfig } from "../config/groupConfig.js";
import { DEFAULT_VULN_DB_PATH } from "../config/vulnDbConfig.js";
import { computeGroupVulnMatches } from "../vuln/groupVulnCheck.js";
import { relevantEcosystems } from "../vuln/extractDependencies.js";
import type { RepoVulnMatches } from "../vuln/types.js";

export interface CheckDependencyVulnerabilitiesOptions {
  configPath?: string;
  dbPath?: string;
}

export interface CheckDependencyVulnerabilitiesResult {
  dbPath: string;
  dependenciesChecked: number;
  totalMatches: number;
  byRepo: RepoVulnMatches[];
}

/**
 * Núcleo de "cruzar dependências do grupo contra o espelho LOCAL da OSV" — a única parte de todo o
 * subsistema de vulnerabilidades exposta como tool MCP, porque é a única 100% livre de rede: só lê
 * o que `update-vuln-db` (comando CLI separado, nunca chamado por aqui) já deixou salvo em disco.
 * `update-vuln-db`/`vuln-db-status` ficam de propósito FORA do MCP — são as duas únicas operações
 * que tocam rede neste subsistema, e expor isso como tool deixaria uma IA decidir sozinha quando
 * sincronizar; melhor que seja sempre uma ação deliberada de quem opera a máquina.
 *
 * Fino sobre `computeGroupVulnMatches` (`vuln/groupVulnCheck.ts`) — a diferença é só que AQUI, onde
 * checar vulnerabilidade é o único propósito da chamada, "não está pronto" vira erro alto em vez de
 * uma seção vazia (que é o comportamento certo pra `generate_html_report`/`update_obsidian_graph`,
 * onde isso é mais uma seção do resultado, não o motivo de ter chamado).
 */
export function runCheckDependencyVulnerabilities(
  options: CheckDependencyVulnerabilitiesOptions,
): CheckDependencyVulnerabilitiesResult {
  const config = loadGroupConfig(options.configPath);
  const { repos } = analyzeGroup(options.configPath);
  const result = computeGroupVulnMatches(config, repos, options.dbPath);

  if (result.status === "disabled") {
    throw new Error(
      'Checagem de vulnerabilidades desativada para este grupo. Adicione "vulnerabilityCheck": { "enabled": true } ' +
        'no .traceability/config.json, e rode "update-vuln-db" (CLI) pelo menos uma vez antes de ativar.',
    );
  }
  if (result.status === "empty-db") {
    const ecosystems = relevantEcosystems(repos);
    throw new Error(
      `Espelho local de vulnerabilidades vazio ou não encontrado em "${result.dbPath}" para os ecossistemas ` +
        `deste grupo (${ecosystems.join(", ") || "nenhum detectado"}). Rode "update-vuln-db" antes de checar — ` +
        "esta tool nunca acessa rede sozinha.",
    );
  }

  return {
    dbPath: result.dbPath as string,
    dependenciesChecked: result.dependenciesChecked,
    totalMatches: result.byRepo.reduce((sum, entry) => sum + entry.matches.length, 0),
    byRepo: result.byRepo,
  };
}

export function registerCheckDependencyVulnerabilitiesTool(server: McpServer): void {
  server.registerTool(
    "check_dependency_vulnerabilities",
    {
      title: "Check Dependency Vulnerabilities",
      description:
        "Cruza as dependências de terceiro de cada repositório do grupo contra o espelho LOCAL de vulnerabilidades " +
        "conhecidas (CVE/GHSA, via OSV) — nunca faz nenhuma chamada de rede. Exige 2 pré-condições: (1) " +
        '"vulnerabilityCheck": { "enabled": true } no .traceability/config.json, e (2) o espelho local já ' +
        'sincronizado via "update-vuln-db" (comando do CLI standalone, fora do MCP de propósito — essa é a ' +
        "ÚNICA operação deste subsistema que acessa rede, e precisa ser sempre deliberada, nunca disparada por uma " +
        "IA). Sem as duas, a tool falha com uma mensagem explicando o que falta — nunca tenta buscar nada sozinha. " +
        "Dependências internas da empresa (que resolvem pra outro repo do mesmo grupo) nunca entram na checagem.",
      inputSchema: {
        configPath: z
          .string()
          .optional()
          .describe("Caminho do .traceability/config.json (default: <cwd>/.traceability/config.json)"),
        dbPath: z
          .string()
          .optional()
          .describe(
            `Caminho do espelho local da OSV. Se omitido: usa "vulnerabilityCheck.dbPath" do config, se ` +
              `presente; senão o padrão compartilhado (${DEFAULT_VULN_DB_PATH}).`,
          ),
      },
    },
    async ({ configPath, dbPath }) => {
      const result = runCheckDependencyVulnerabilities({ configPath, dbPath });
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    },
  );
}
