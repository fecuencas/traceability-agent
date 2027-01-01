import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeGitHubRepo } from "./normalizeGitHubUrl.js";

// Casos reais, coletados de registry.npmjs.org (sessão 2027-01) contra lodash, express, axios,
// react, left-pad, @types/node, chalk, is-odd — cobre toda a variação de formato observada.
test("normalizeGitHubRepo: git+https:// (formato mais comum)", () => {
  assert.deepEqual(normalizeGitHubRepo({ url: "git+https://github.com/lodash/lodash.git", type: "git" }), {
    owner: "lodash",
    repo: "lodash",
    directory: undefined,
  });
});

test("normalizeGitHubRepo: git+ssh://git@ (left-pad)", () => {
  assert.deepEqual(normalizeGitHubRepo({ url: "git+ssh://git@github.com/stevemao/left-pad.git" }), {
    owner: "stevemao",
    repo: "left-pad",
    directory: undefined,
  });
});

test("normalizeGitHubRepo: https:// puro, sem prefixo git+", () => {
  assert.deepEqual(normalizeGitHubRepo({ url: "https://github.com/chalk/chalk.git" }), {
    owner: "chalk",
    repo: "chalk",
    directory: undefined,
  });
});

test("normalizeGitHubRepo: preserva 'directory' (pacote publicado de dentro de um monorepo)", () => {
  assert.deepEqual(
    normalizeGitHubRepo({ url: "https://github.com/DefinitelyTyped/DefinitelyTyped.git", directory: "types/node" }),
    { owner: "DefinitelyTyped", repo: "DefinitelyTyped", directory: "types/node" },
  );
});

test("normalizeGitHubRepo: forma curta github:owner/repo", () => {
  assert.deepEqual(normalizeGitHubRepo("github:sindresorhus/chalk"), {
    owner: "sindresorhus",
    repo: "chalk",
    directory: undefined,
  });
});

test("normalizeGitHubRepo: forma scp-like git@github.com:owner/repo.git", () => {
  assert.deepEqual(normalizeGitHubRepo("git@github.com:owner/repo.git"), {
    owner: "owner",
    repo: "repo",
    directory: undefined,
  });
});

test("normalizeGitHubRepo: rejeita host que não seja github.com", () => {
  assert.equal(normalizeGitHubRepo({ url: "git+https://gitlab.com/somegroup/somerepo.git" }), undefined);
});

test("normalizeGitHubRepo: retorna undefined quando não há campo repository", () => {
  assert.equal(normalizeGitHubRepo(undefined), undefined);
  assert.equal(normalizeGitHubRepo(null), undefined);
  assert.equal(normalizeGitHubRepo({}), undefined);
});

test("normalizeGitHubRepo: retorna undefined pra URL mal formada", () => {
  assert.equal(normalizeGitHubRepo({ url: "isso não é uma URL" }), undefined);
});
