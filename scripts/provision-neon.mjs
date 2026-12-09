// Prepare seven isolated databases/roles on one Neon project; no destructive reset or password rotation.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { copySheet } from "./hosting-copy-sheet.mjs";
import { services } from "./prepare-cloud.mjs";
const { Client } = createRequire(
  new URL("../packages/nest-common/package.json", import.meta.url),
)("pg");
const identifier = (name) => {
  if (!/^[a-z][a-z0-9_]{1,50}$/.test(name))
    throw new Error("Invalid database/role name");
  return `"${name}"`;
};
const literal = (value) => "'" + value.replace(/'/g, "''") + "'";
export async function provision(
  adminUrl,
  directory,
  { apply = false, prefix = "scw", allowLocal = false } = {},
) {
  const admin = new URL(adminUrl);
  if (
    !["postgres:", "postgresql:"].includes(admin.protocol) ||
    admin.hostname.includes("-pooler")
  )
    throw new Error("Use a direct, unpooled PostgreSQL admin URL");
  if (
    !allowLocal &&
    (!admin.hostname.endsWith(".neon.tech") ||
      !["require", "verify-full"].includes(admin.searchParams.get("sslmode")))
  )
    throw new Error(
      "Use a direct Neon URL with sslmode=require (local tests need --allow-local)",
    );
  const dir = resolve(directory);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const file = resolve(dir, "neon-plan.json");
  let plan;
  try {
    plan = JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    plan = {
      host: admin.host,
      prefix,
      databases: services.map((name) => ({
        service: name,
        name: `${prefix}_${name}`,
        password: randomBytes(32).toString("base64url"),
      })),
    };
    await writeFile(file, JSON.stringify(plan, null, 2) + "\n", {
      mode: 0o600,
      flag: "wx",
    });
  }
  if (plan.host !== admin.host || plan.prefix !== prefix)
    throw new Error(
      "Existing plan belongs to another host/prefix; choose a separate output directory",
    );
  for (const row of plan.databases) identifier(row.name);
  if (!apply)
    return { applied: false, databases: plan.databases.map((row) => row.name) };
  const client = new Client({
    connectionString: adminUrl,
    connectionTimeoutMillis: 30000,
  });
  await client.connect();
  const urls = [];
  try {
    for (const row of plan.databases) {
      const name = identifier(row.name);
      const role = await client.query(
        "SELECT 1 FROM pg_roles WHERE rolname=$1",
        [row.name],
      );
      if (!role.rowCount) {
        await client.query(
          `CREATE ROLE ${name} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT PASSWORD ${literal(row.password)}`,
        );
        // Neon admins have CREATEROLE, not true superuser. SET membership permits assigning DB ownership.
        await client.query(`GRANT ${name} TO CURRENT_USER WITH SET TRUE`);
      }
      const existing = await client.query(
        "SELECT pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname=$1",
        [row.name],
      );
      if (existing.rowCount && existing.rows[0].owner !== row.name)
        throw new Error(
          `Database ${row.name} has another owner; refusing to modify it`,
        );
      if (!existing.rowCount)
        await client.query(`CREATE DATABASE ${name} OWNER ${name}`);
      await client.query(`REVOKE CONNECT ON DATABASE ${name} FROM PUBLIC`);
      await client.query(`GRANT CONNECT ON DATABASE ${name} TO ${name}`);
      const url = new URL(adminUrl);
      url.username = row.name;
      url.password = row.password;
      url.pathname = `/${row.name}`;
      const scoped = new Client({
        connectionString: url.href,
        connectionTimeoutMillis: 30000,
      });
      await scoped.connect();
      try {
        await scoped.query("SELECT 1");
      } finally {
        await scoped.end();
      }
      urls.push(`${row.service.toUpperCase()}_DATABASE_URL=${url.href}`);
    }
  } finally {
    await client.end();
  }
  const output = resolve(dir, "neon-services.env");
  await writeFile(
    output,
    "# PRIVATE: one scoped URL per Render service\n" + urls.join("\n") + "\n",
    { mode: 0o600 },
  );
  await copySheet(dir);
  return {
    applied: true,
    databases: plan.databases.map((row) => row.name),
    output,
  };
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  if (!process.env.NEON_ADMIN_URL)
    throw new Error(
      "Set NEON_ADMIN_URL in .hosting/neon-admin.env; use node --env-file to read it",
    );
  try {
    const args = process.argv.slice(2);
    const result = await provision(process.env.NEON_ADMIN_URL, ".hosting", {
      apply: args.includes("--apply"),
      prefix: args.find((v) => v.startsWith("--prefix="))?.slice(9) ?? "scw",
      allowLocal: args.includes("--allow-local"),
    });
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(
      `Neon preparation failed (${error.code ?? error.name}). Check the direct URL, privileges and .hosting plan; credentials were not printed.`,
    );
    process.exitCode = 1;
  }
}
