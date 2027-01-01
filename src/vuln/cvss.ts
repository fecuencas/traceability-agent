import type { VulnSeverityTier } from "./types.js";

/** Pesos oficiais do CVSS v3.1 Base Score (https://www.first.org/cvss/v3.1/specification-document#Scoring). */
const AV_WEIGHT: Record<string, number> = { N: 0.85, A: 0.62, L: 0.55, P: 0.2 };
const AC_WEIGHT: Record<string, number> = { L: 0.77, H: 0.44 };
const UI_WEIGHT: Record<string, number> = { N: 0.85, R: 0.62 };
const CIA_WEIGHT: Record<string, number> = { H: 0.56, L: 0.22, N: 0 };
/** Privileges Required tem peso diferente quando o Scope muda (S:C) — primeira posição = Scope
 * Unchanged, segunda = Scope Changed. */
const PR_WEIGHT: Record<string, [unchanged: number, changed: number]> = {
  N: [0.85, 0.85],
  L: [0.62, 0.68],
  H: [0.27, 0.5],
};

function parseVector(vector: string): Record<string, string> | undefined {
  if (!vector.startsWith("CVSS:3")) return undefined;
  const metrics: Record<string, string> = {};
  for (const part of vector.split("/").slice(1)) {
    const [key, value] = part.split(":");
    if (key && value) metrics[key] = value;
  }
  return metrics;
}

/**
 * Calcula o CVSS v3.1 Base Score a partir do vetor textual que a OSV publica em
 * `severity[].score` (ex: `"CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H"` -> `9.8`) — fórmula
 * oficial do FIRST, não uma aproximação. Retorna `undefined` se o vetor não for CVSS v3/v3.1 ou
 * faltar alguma métrica base obrigatória (ex: um vetor com métricas temporais/ambientais extras que
 * não afetam o Base Score são simplesmente ignoradas, já que só lemos as 8 chaves base).
 *
 * A função `Roundup` do padrão oficial lida com um caso de borda de ponto flutuante que
 * `Math.ceil(x*10)/10` não cobre perfeitamente — aceito aqui porque a diferença só aparece numa
 * casa decimal específica de pontuação, nunca muda o balde de severidade (`severityTierFromCvssScore`).
 */
export function cvssV3BaseScore(vector: string): number | undefined {
  const metrics = parseVector(vector);
  if (!metrics) return undefined;
  const { AV: av, AC: ac, PR: pr, UI: ui, S: scope, C: c, I: i, A: a } = metrics;
  if (!av || !ac || !pr || !ui || !scope || !c || !i || !a) return undefined;

  const scopeChanged = scope === "C";
  const avW = AV_WEIGHT[av];
  const acW = AC_WEIGHT[ac];
  const prW = PR_WEIGHT[pr]?.[scopeChanged ? 1 : 0];
  const uiW = UI_WEIGHT[ui];
  const cW = CIA_WEIGHT[c];
  const iW = CIA_WEIGHT[i];
  const aW = CIA_WEIGHT[a];
  if ([avW, acW, prW, uiW, cW, iW, aW].some((weight) => weight === undefined)) return undefined;

  const iss = 1 - (1 - cW) * (1 - iW) * (1 - aW);
  const impact = scopeChanged ? 7.52 * (iss - 0.029) - 3.25 * (iss - 0.02) ** 15 : 6.42 * iss;
  const exploitability = 8.22 * avW * acW * prW * uiW;

  if (impact <= 0) return 0;
  const raw = scopeChanged ? 1.08 * (impact + exploitability) : impact + exploitability;
  return Math.ceil(Math.min(raw, 10) * 10) / 10;
}

/** Baldes oficiais de qualificação de severidade do CVSS v3.1 (seção "Qualitative Severity Rating
 * Scale" do padrão), reduzidos pros 4 que o agente já usa em todo o resto (`VulnSeverityTier`) —
 * "None" (score 0) cai em "low" por não existir um quinto balde/cor pra isso hoje. */
export function severityTierFromCvssScore(score: number): VulnSeverityTier {
  if (score >= 9) return "critical";
  if (score >= 7) return "high";
  if (score >= 4) return "medium";
  return "low";
}
