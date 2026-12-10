import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { blueprint, prepare } from "./prepare-cloud.mjs";
import { provision } from "./provision-neon.mjs";
import { validateKeys } from "./check-cloud-inputs.mjs";
import { parseEnv } from "node:util";
import { Script } from "node:vm";
const { Client } = createRequire(
  new URL("../packages/nest-common/package.json", import.meta.url),
)("pg");

test("free Blueprint keeps all seven service databases, HTTPS routing and durable signing settings", () => {
  const config = blueprint("scw-test");
  assert.equal(config.services.length, 8);
  for (const service of config.services) {
    assert.equal(service.plan, "free");
    assert.equal(service.type, "web");
    assert.equal(service.disk, undefined);
    assert.equal(service.autoDeployTrigger, "off");
    for (const env of service.envVars) {
      if (env.key.endsWith("_URL") && env.fromService && env.key !== "BUS_URL")
        assert.equal(env.fromService.envVarKey, "RENDER_EXTERNAL_URL");
      assert.notEqual(env.value?.includes("password="), true);
    }
  }
  const signing = config.services.find((s) => s.name.endsWith("-signing"));
  assert.equal(
    signing.envVars.find((v) => v.key === "DOCUMENT_STORAGE_DRIVER").value,
    "postgres",
  );
  assert.equal(
    signing.envVars.find((v) => v.key === "SIGNING_LOCAL_MASTER_KEY").sync,
    false,
  );
  assert.deepEqual(
    signing.envVars.find((v) => v.key === "EXECUTION_URL").fromService,
    {
      type: "web",
      name: "scw-test-execution",
      envVarKey: "RENDER_EXTERNAL_URL",
    },
  );
  const payment = config.services.find((s) => s.name.endsWith("-payment"));
  assert.equal(
    payment.envVars.find((v) => v.key === "BANK_SIMULATOR_STORAGE").value,
    "postgres",
  );
  assert.ok(payment.dockerCommand.startsWith("node -e '"));
  assert.ok(payment.dockerCommand.endsWith("'"));
  new Script(payment.dockerCommand.slice("node -e '".length, -1));
  assert.throws(() => blueprint("bad/../name"));
});

test("preparation creates private keys once and never overwrites them on retry", async () => {
  const dir = await mkdtemp(join(tmpdir(), "hosting-private-"));
  try {
    const first = await prepare(dir),
      before = await readFile(first.destination, "utf8");
    const second = await prepare(dir);
    assert.equal(first.created, true);
    assert.equal(second.created, false);
    assert.equal(await readFile(first.destination, "utf8"), before);
    assert.equal((await stat(first.destination)).mode & 0o777, 0o600);
    assert.match(before, /JWT_PRIVATE_KEY=/);
    assert.match(before, /SIGNING_LOCAL_MASTER_KEY=/);
    const env = parseEnv(before);
    assert.equal(validateKeys(env), true);
    assert.throws(
      () => validateKeys({ ...env, JWT_PUBLIC_KEY: "wrong" }),
      /same RSA/,
    );
    assert.throws(
      () => validateKeys({ ...env, SIGNING_LOCAL_MASTER_KEY: "short" }),
      /32 base64/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Neon provisioning defaults to a local plan, requires direct TLS URL and protects plan scope", async () => {
  const dir = await mkdtemp(join(tmpdir(), "neon-plan-"));
  try {
    const url =
      "postgres://owner:fixture@ep-fixture.neon.tech/neondb?sslmode=require";
    const plan = await provision(url, dir);
    assert.equal(plan.applied, false);
    assert.equal(plan.databases.length, 7);
    await assert.rejects(
      provision(url.replace("ep-fixture", "ep-fixture-pooler"), dir),
      /direct/,
    );
    await assert.rejects(
      provision(url.replace("ep-fixture", "ep-other"), dir),
      /another host/,
    );
    await assert.rejects(
      provision(url.replace("?sslmode=require", ""), dir),
      /sslmode/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test(
  "real provisioning isolates database roles and safely resumes without rotating passwords",
  {
    skip: !(process.env.HOSTING_TEST_DATABASE_URL ?? process.env.DATABASE_URL),
  },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "neon-live-"));
    const prefix = `cloud_${randomUUID().replaceAll("-", "").slice(0, 10)}`;
    const url =
      process.env.HOSTING_TEST_DATABASE_URL ?? process.env.DATABASE_URL;
    const admin = new Client({ connectionString: url });
    await admin.connect();
    try {
      const first = await provision(url, dir, {
        apply: true,
        prefix,
        allowLocal: true,
      });
      const credentials = await readFile(first.output, "utf8");
      await provision(url, dir, { apply: true, prefix, allowLocal: true });
      assert.equal(await readFile(first.output, "utf8"), credentials);
      const identity = new URL(
        credentials
          .split("\n")
          .find((line) => line.startsWith("IDENTITY_DATABASE_URL="))
          .split("=")
          .slice(1)
          .join("="),
      );
      identity.pathname = `/${prefix}_contract`;
      const cross = new Client({ connectionString: identity.href });
      try {
        await assert.rejects(cross.connect(), /permission denied/);
      } finally {
        await cross.end();
      }
      const roles = await admin.query(
        "SELECT rolname, rolsuper, rolcreatedb, rolcreaterole FROM pg_roles WHERE rolname LIKE $1",
        [prefix + "_%"],
      );
      assert.equal(roles.rows.length, 7);
      for (const role of roles.rows)
        assert.equal(
          role.rolsuper || role.rolcreatedb || role.rolcreaterole,
          false,
        );
    } finally {
      for (const name of [
        "identity",
        "contract",
        "signing",
        "execution",
        "decision",
        "payment",
        "audit",
      ]) {
        await admin.query(
          `DROP DATABASE IF EXISTS "${prefix}_${name}" WITH (FORCE)`,
        );
        await admin.query(`DROP ROLE IF EXISTS "${prefix}_${name}"`);
      }
      await admin.end();
      await rm(dir, { recursive: true, force: true });
    }
  },
);
