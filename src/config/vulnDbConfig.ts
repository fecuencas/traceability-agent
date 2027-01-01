import os from "node:os";
import path from "node:path";

/** Mesma filosofia do vault padrão (`vaultConfig.ts`): um local fixo fora de qualquer repositório
 * rastreado, compartilhado por todos os grupos da máquina — o espelho local da OSV não é algo que
 * precise (ou deva) ficar versionado dentro de um projeto. */
export const DEFAULT_VULN_DB_PATH = path.join(os.homedir(), ".traceability-agent", "vuln-db");
