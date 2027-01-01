import assert from "node:assert/strict";
import { test } from "node:test";
import { isOwnerAllowed } from "./safety.js";

test("isOwnerAllowed: permite quando o dono está na allowlist", () => {
  const config = { enabled: true, allowedOwners: ["my-company"] };
  assert.equal(isOwnerAllowed({ owner: "my-company", repo: "shared-lib" }, config), true);
});

test("isOwnerAllowed: rejeita dono fora da allowlist (o caso central de segurança)", () => {
  const config = { enabled: true, allowedOwners: ["my-company"] };
  assert.equal(isOwnerAllowed({ owner: "attacker-fork", repo: "shared-lib" }, config), false);
});

test("isOwnerAllowed: comparação não é sensível a maiúsculas/minúsculas", () => {
  const config = { enabled: true, allowedOwners: ["My-Company"] };
  assert.equal(isOwnerAllowed({ owner: "my-company", repo: "shared-lib" }, config), true);
});

test("isOwnerAllowed: allowlist vazia rejeita tudo (nunca um default permissivo)", () => {
  const config = { enabled: true, allowedOwners: [] };
  assert.equal(isOwnerAllowed({ owner: "my-company", repo: "shared-lib" }, config), false);
});

test("isOwnerAllowed: aceita qualquer um dos múltiplos donos permitidos", () => {
  const config = { enabled: true, allowedOwners: ["org-a", "org-b"] };
  assert.equal(isOwnerAllowed({ owner: "org-b", repo: "x" }, config), true);
  assert.equal(isOwnerAllowed({ owner: "org-c", repo: "x" }, config), false);
});
