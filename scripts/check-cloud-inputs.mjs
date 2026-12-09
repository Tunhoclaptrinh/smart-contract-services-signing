import { createPrivateKey, createPublicKey } from "node:crypto";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { services } from "./prepare-cloud.mjs";
const require = createRequire(
  new URL("../packages/nest-common/package.json", import.meta.url),
);
const pem = (value) => (value ?? "").replace(/\\n/g, "\n");
export function validateKeys(env) {
  try {
    const privateKey = createPrivateKey(pem(env.JWT_PRIVATE_KEY));
    if (
      privateKey.asymmetricKeyType !== "rsa" ||
      privateKey.asymmetricKeyDetails.modulusLength < 2048
    )
      throw new Error();
    const expected = createPublicKey(privateKey).export({
      type: "spki",
      format: "der",
    });
    const provided = createPublicKey(pem(env.JWT_PUBLIC_KEY)).export({
      type: "spki",
      format: "der",
    });
    if (!expected.equals(provided)) throw new Error();
  } catch {
    throw new Error(
      "JWT_PRIVATE_KEY and JWT_PUBLIC_KEY must be the same RSA 2048+ key pair",
    );
  }
  try {
    if (
      createPrivateKey(pem(env.AUDIT_ATTESTATION_PRIVATE_KEY))
        .asymmetricKeyType !== "ed25519"
    )
      throw new Error();
  } catch {
    throw new Error(
      "AUDIT_ATTESTATION_PRIVATE_KEY must be an Ed25519 private key",
    );
  }
  if (Buffer.from(env.SIGNING_LOCAL_MASTER_KEY ?? "", "base64").length !== 32)
    throw new Error(
      "SIGNING_LOCAL_MASTER_KEY must contain 32 base64-encoded bytes",
    );
  if ((env.SEED_PASSWORD ?? "").length < 12)
    throw new Error("SEED_PASSWORD must have at least 12 characters");
  return true;
}
async function probe(env) {
  validateKeys(env);
  const bus = new URL(env.BUS_URL);
  if (bus.protocol !== "amqps:" || !bus.username || !bus.password)
    throw new Error("BUS_URL must be the full CloudAMQP AMQPS URL");
  for (const field of ["WEB_ORIGIN", "AUDIT_RABBITMQ_MANAGEMENT_URL"]) {
    const url = new URL(env[field]);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      /YOUR-/i.test(url.hostname)
    )
      throw new Error(`Configure ${field} with your HTTPS origin`);
  }
  const { Client } = require("pg");
  for (const name of services) {
    const input = env[`${name.toUpperCase()}_DATABASE_URL`];
    const url = new URL(input);
    if (
      !url.hostname.endsWith(".neon.tech") ||
      !["require", "verify-full"].includes(url.searchParams.get("sslmode"))
    )
      throw new Error(`Use the scoped Neon TLS URL for ${name}`);
    const client = new Client({
      connectionString: input,
      connectionTimeoutMillis: 30000,
    });
    try {
      await client.connect();
      const { rows } = await client.query(
        "SELECT rolsuper, rolcreatedb, rolcreaterole, EXISTS (SELECT 1 FROM pg_roles nr WHERE nr.rolname='neon_superuser' AND pg_has_role(nr.oid, 'MEMBER')) AS neon_admin FROM pg_roles WHERE rolname=current_user",
      );
      if (
        !rows[0] ||
        rows[0].rolsuper ||
        rows[0].rolcreatedb ||
        rows[0].rolcreaterole ||
        rows[0].neon_admin
      )
        throw new Error("Use an unprivileged application role");
      console.log(`READY database ${name}`);
    } catch {
      throw new Error(
        `Database probe failed for ${name}; check its scoped URL and role`,
      );
    } finally {
      await client.end();
    }
  }
  const connection = await require("amqplib").connect(env.BUS_URL, {
    timeout: 30000,
  });
  connection.on("error", () => {});
  try {
    const channel = await connection.createChannel();
    await channel.close();
  } finally {
    await connection.close();
  }
  console.log(
    "READY AMQPS connection and channel. No messages were consumed or deleted.",
  );
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    if (process.argv.includes("--keys-only")) {
      validateKeys(process.env);
      console.log("READY stable signing/authentication keys");
    } else await probe(process.env);
  } catch {
    console.error(
      "Cloud preflight failed. Check the private input files, scoped Neon URLs, keys and broker dashboard; credentials were not printed.",
    );
    process.exitCode = 1;
  }
}
