import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

const SCRIPT = path.resolve(import.meta.dirname, "check-docs-updated.mjs");

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function makeRepo({ withOriginBase }) {
  const root = mkdtempSync(path.join(tmpdir(), "check-docs-"));
  const remote = path.join(root, "origin.git");
  const work = path.join(root, "work");
  git(root, "init", "--bare", remote);
  git(root, "clone", remote, work);
  git(work, "config", "user.email", "test@example.com");
  git(work, "config", "user.name", "Test");
  git(work, "checkout", "-b", "main");
  writeFileSync(path.join(work, "README.md"), "init\n");
  git(work, "add", "README.md");
  git(work, "commit", "-m", "init");
  git(work, "push", "-u", "origin", "main");
  if (withOriginBase) {
    git(work, "branch", "base", "main");
    git(work, "push", "-u", "origin", "base");
  }
  return { root, work };
}

function runCheck(cwd, extraEnv = {}) {
  const env = { ...process.env, ...extraEnv };
  delete env.GITHUB_HEAD_REF;
  delete env.GITHUB_BASE_REF;
  delete env.GITHUB_REF_NAME;
  delete env.GITHUB_EVENT_NAME;
  Object.assign(env, extraEnv);
  return spawnSync(process.execPath, [SCRIPT], {
    cwd,
    env,
    encoding: "utf8",
  });
}

test("skips when branch is core/sync-base even without origin/base", () => {
  const { root, work } = makeRepo({ withOriginBase: false });
  try {
    git(work, "checkout", "-b", "core/sync-base");
    const res = runCheck(work, {
      GITHUB_EVENT_NAME: "push",
      GITHUB_REF_NAME: "core/sync-base",
    });
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /docs check skipped: core\/sync-base/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("skips when origin/base does not exist in a service repository", () => {
  const { root, work } = makeRepo({ withOriginBase: false });
  try {
    git(work, "checkout", "-b", "core/other-sync");
    mkdirSync(path.join(work, "packages/nest-common/src"), { recursive: true });
    writeFileSync(
      path.join(work, "packages/nest-common/src/bus.ts"),
      "export const x = 1;\n",
    );
    git(work, "add", "packages/nest-common/src/bus.ts");
    git(work, "commit", "-m", "chore: test");

    const res = runCheck(work, {
      GITHUB_EVENT_NAME: "push",
      GITHUB_REF_NAME: "core/other-sync",
    });
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /docs check skipped: no origin\/base/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("enforces MODULES.md on core/* branch when origin/base exists", () => {
  const { root, work } = makeRepo({ withOriginBase: true });
  try {
    git(work, "checkout", "-b", "core/chassis-change", "origin/base");
    mkdirSync(path.join(work, "packages/nest-common/src"), { recursive: true });
    writeFileSync(
      path.join(work, "packages/nest-common/src/demo.ts"),
      "export const demo = 1;\n",
    );
    git(work, "add", "packages/nest-common/src/demo.ts");
    git(work, "commit", "-m", "feat(nest-common): add demo");

    const fail = runCheck(work, {
      GITHUB_EVENT_NAME: "push",
      GITHUB_REF_NAME: "core/chassis-change",
    });
    assert.equal(fail.status, 1);
    assert.match(fail.stderr, /packages\/nest-common\/MODULES\.md/);

    writeFileSync(
      path.join(work, "packages/nest-common/MODULES.md"),
      "# Modules\n",
    );
    git(work, "add", "packages/nest-common/MODULES.md");
    git(work, "commit", "-m", "docs(nest-common): document demo");

    const pass = runCheck(work, {
      GITHUB_EVENT_NAME: "push",
      GITHUB_REF_NAME: "core/chassis-change",
    });
    assert.equal(pass.status, 0, pass.stderr);
    assert.match(pass.stdout, /docs check passed/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
