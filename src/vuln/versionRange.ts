import type { OsvAffected, OsvRangeEvent } from "./types.js";

/** Separa uma versão em tokens numéricos/textuais por fronteira de "." e de dígito/não-dígito —
 * ex: "1.0.0-rc1" -> [1, 0, 0, "-rc", 1]. NÃO é um parser semver/PEP440 completo (não entende epoch
 * do PEP440, nem a precedência oficial de identificadores de pre-release do semver) — cobre o caso
 * comum dotted-numeric de todos os ecossistemas suportados; versões com sufixo de pre-release
 * incomum podem comparar diferente da ferramenta oficial daquele ecossistema. Suficiente pra decidir
 * "essa versão está dentro da faixa afetada?", que é sempre uma comparação de ORDEM, não igualdade exata. */
function tokenize(version: string): Array<string | number> {
  return version
    .split(".")
    .flatMap((segment) => segment.match(/\d+|[^\d]+/g) ?? [segment])
    .map((token) => (/^\d+$/.test(token) ? Number(token) : token));
}

/** Compara duas versões; retorna negativo se `a < b`, positivo se `a > b`, zero se equivalentes.
 * Segmento numérico sempre vence um segmento textual na mesma posição (ex: "1.0.0" > "1.0.0-rc1" —
 * mesma convenção do semver: pre-release vem antes do release). Segmentos faltantes são tratados
 * como `0` (ex: "1.2" == "1.2.0"). */
export function compareVersions(a: string, b: string): number {
  if (a === b) return 0;
  const ta = tokenize(a);
  const tb = tokenize(b);
  const len = Math.max(ta.length, tb.length);
  for (let i = 0; i < len; i++) {
    const xa = ta[i] ?? 0;
    const xb = tb[i] ?? 0;
    if (typeof xa === "number" && typeof xb === "number") {
      if (xa !== xb) return xa < xb ? -1 : 1;
    } else if (typeof xa === "number" && typeof xb === "string") {
      return 1;
    } else if (typeof xa === "string" && typeof xb === "number") {
      return -1;
    } else if (xa !== xb) {
      return xa < (xb as string) ? -1 : 1;
    }
  }
  return 0;
}

/**
 * Avalia se `version` cai dentro da faixa afetada descrita por uma sequência de eventos OSV —
 * algoritmo oficial do schema (https://ossf.github.io/osv-schema/#severity): percorre os eventos NA
 * ORDEM EM QUE FORAM PUBLICADOS (o schema garante que já vêm ordenados; não reordena aqui, pra não
 * arriscar inverter um empate exato entre dois eventos na mesma versão), ligando/desligando um estado
 * "afetado" conforme cada marcador é alcançado:
 * - `introduced` (ou o sentinela `"0"`, que significa "desde sempre"): liga o estado afetado.
 * - `fixed`: desliga a partir dessa versão (inclusive — a própria versão corrigida NÃO é afetada).
 * - `last_affected`: desliga IMEDIATAMENTE APÓS essa versão (inclusive — ela própria AINDA é afetada).
 * - `limit`: fronteira imprecisa declarada pela OSV (dados incompletos dali pra frente) — tratado de
 *   forma conservadora, desligando o estado (mesmo espírito de "não afirmar o que não se sabe").
 */
export function isVersionInRange(version: string, events: OsvRangeEvent[]): boolean {
  let affected = false;
  for (const event of events) {
    if (event.introduced !== undefined) {
      if (event.introduced === "0" || compareVersions(version, event.introduced) >= 0) affected = true;
    } else if (event.fixed !== undefined) {
      if (compareVersions(version, event.fixed) >= 0) affected = false;
    } else if (event.last_affected !== undefined) {
      if (compareVersions(version, event.last_affected) > 0) affected = false;
    } else if (event.limit !== undefined) {
      if (compareVersions(version, event.limit) >= 0) affected = false;
    }
  }
  return affected;
}

/** Checa uma versão contra UMA entrada `affected` de um registro OSV — via lista explícita de
 * versões (`versions`, igualdade direta) ou via faixas (`ranges`, `isVersionInRange`). */
export function isVersionAffected(version: string, affected: OsvAffected): boolean {
  if (affected.versions?.includes(version)) return true;
  if (!affected.ranges) return false;
  return affected.ranges.some((range) => isVersionInRange(version, range.events));
}
