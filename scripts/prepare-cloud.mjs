// Generate public Render configuration and private, restart-stable cloud credentials.
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import yaml from "js-yaml";
import { copySheet } from "./hosting-copy-sheet.mjs";
import { format, resolveConfig } from "prettier";

export const services = [
  "identity",
  "contract",
  "signing",
  "execution",
  "decision",
  "payment",
  "audit",
];
const repo = (name = "") =>
  `https://github.com/Tunhoclaptrinh/smart-contract-services${name ? `-${name}` : ""}`;
const input = (key) => ({ key, sync: false });
const value = (key, data) => ({ key, value: String(data) });
export function blueprint(prefix = "scw") {
  if (!/^[a-z][a-z0-9-]{2,30}$/.test(prefix))
    throw new Error(
      "Prefix must contain 3–31 lowercase letters, numbers or hyphens",
    );
  const ref = (key, service, envVarKey = key) => ({
    key,
    fromService: { type: "web", name: `${prefix}-${service}`, envVarKey },
  });
  const generated = (key) => ({ key, generateValue: true });
  const common = [
    value("API_HOST", "0.0.0.0"),
    value("API_PORT", 10000),
    value("NODE_ENV", "production"),
    value("STORAGE_DRIVER", "postgres"),
    value("DATA_DIR", "/data"),
    value("TRUST_DIR", "/data/trust"),
    value("OUTBOX_INTERVAL_MS", 5000),
    generated("AUDIT_PERSONAL_KEY"),
  ];
  const pairs = {
    contract: [generated("SIGNING_CONTRACT_KEY")],
    signing: [
      ref("SIGNING_CONTRACT_KEY", "contract"),
      generated("AUDIT_SIGNING_KEY"),
    ],
    execution: [
      generated("EXECUTION_DECISION_KEY"),
      generated("EXECUTION_PAYMENT_KEY"),
    ],
    decision: [ref("EXECUTION_DECISION_KEY", "execution")],
    payment: [ref("EXECUTION_PAYMENT_KEY", "execution")],
    audit: [ref("AUDIT_SIGNING_KEY", "signing")],
  };
  const dependencies = {
    signing: ["contract", "identity", "execution"],
    execution: ["decision", "signing"],
    payment: ["execution", "decision"],
    audit: ["signing"],
  };
  const specs = services.map((name) => ({
    type: "web",
    name: `${prefix}-${name}`,
    runtime: "docker",
    plan: "free",
    region: "singapore",
    repo: repo(name),
    branch: "main",
    dockerContext: ".",
    dockerfilePath:
      name === "decision" ? "./Dockerfile" : "./service/Dockerfile",
    healthCheckPath: "/api/v1/health",
    autoDeployTrigger: "off",
    envVars: [
      ...common,
      value("SERVICE_NAME", name),
      value("PG_SCHEMA", name),
      input("DATABASE_URL"),
      ...(name === "identity"
        ? [
            input("BUS_URL"),
            input("WEB_ORIGIN"),
            input("JWT_PRIVATE_KEY"),
            input("JWT_PUBLIC_KEY"),
            input("SEED_PASSWORD"),
            value("DEMO_LOGIN", false),
            value("JWT_GENERATE_KEY", false),
            value("AUTH_RATE_LIMIT", 60),
          ]
        : [
            ref("BUS_URL", "identity"),
            ref("WEB_ORIGIN", "identity"),
            ref("JWT_PUBLIC_KEY", "identity"),
          ]),
      ...(pairs[name] ?? []),
      ...(dependencies[name] ?? []).map((target) =>
        ref(`${target.toUpperCase()}_URL`, target, "RENDER_EXTERNAL_URL"),
      ),
      ...(name === "signing"
        ? [
            value("DOCUMENT_STORAGE_DRIVER", "postgres"),
            input("SIGNING_LOCAL_MASTER_KEY"),
            input("AUDIT_ATTESTATION_PRIVATE_KEY"),
          ]
        : []),
      ...(name === "audit" ? [input("AUDIT_RABBITMQ_MANAGEMENT_URL")] : []),
      ...(name === "payment"
        ? [
            value("BANK_PROVIDER", "SIMULATOR"),
            value("BANK_SIMULATOR_STORAGE", "postgres"),
            value("BANK_SIMULATOR_DELAY_MS", 2000),
            value("BANK_SIMULATOR_FAILURE_RATE", 0),
          ]
        : []),
    ],
    ...(name === "payment"
      ? {
          dockerCommand: `node -e 'const b=require("./service/dist/bank-simulator/bank-simulator.js"),r=require("./service/dist/bank-simulator/bank-simulator-repository.js");const c=b.bankSimulatorConfigFromEnv(),s=b.createBankSimulator(c,r.createBankSimulatorRepositoryFromEnv());s.init().then(()=>s.server.listen(c.port,"127.0.0.1",()=>require("./service/dist/main.js"))).catch(()=>{console.error("Bank simulator startup failed");process.exit(1)});for(const signal of ["SIGTERM","SIGINT"])process.once(signal,()=>s.close().finally(()=>process.exit(0)))'`,
        }
      : {}),
  }));
  specs.push({
    type: "web",
    name: `${prefix}-gateway`,
    runtime: "docker",
    plan: "free",
    region: "singapore",
    repo: repo(),
    branch: "main",
    dockerContext: ".",
    dockerfilePath: "./gateway/Dockerfile",
    healthCheckPath: "/healthz",
    autoDeployTrigger: "off",
    envVars: [
      value("NODE_ENV", "production"),
      value("PORT", 10000),
      value("GATEWAY_HOST", "0.0.0.0"),
      value("GATEWAY_TIMEOUT_MS", 110000),
      value("GATEWAY_RATE_LIMIT", 600),
      ref("WEB_ORIGIN", "identity"),
      ref("JWT_PUBLIC_KEY", "identity"),
      ...services.map((name) =>
        ref(`${name.toUpperCase()}_URL`, name, "RENDER_EXTERNAL_URL"),
      ),
    ],
  });
  return { services: specs };
}

async function inputArtifacts(directory, contents) {
  const names = {
    JWT_PRIVATE_KEY: "jwt-private.pem",
    JWT_PUBLIC_KEY: "jwt-public.pem",
    AUDIT_ATTESTATION_PRIVATE_KEY: "audit-attestation-private.pem",
  };
  for (const [key, file] of Object.entries(names)) {
    const line = contents.split("\n").find((row) => row.startsWith(`${key}=`));
    if (!line) throw new Error(`Missing ${key} in existing private input file`);
    const bytes = JSON.parse(line.slice(key.length + 1));
    const path = resolve(directory, file);
    try {
      await writeFile(path, bytes, { flag: "wx", mode: 0o600 });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      if ((await readFile(path, "utf8")) !== bytes)
        throw new Error(
          "Private key artifacts differ; resolve the saved inputs before rotating keys",
        );
    }
  }
  try {
    await writeFile(
      resolve(directory, "neon-admin.env"),
      "# PRIVATE: paste your direct Neon admin URL here, with sslmode=require\nNEON_ADMIN_URL=\n",
      { flag: "wx", mode: 0o600 },
    );
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
}

export async function prepare(directory = ".hosting") {
  const dir = resolve(directory);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const destination = resolve(dir, "render-inputs.env");
  try {
    const contents = await readFile(destination, "utf8");
    await inputArtifacts(dir, contents);
    await copySheet(dir);
    return { destination, created: false };
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const jwt = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const audit = generateKeyPairSync("ed25519");
  const pem = (key, type) =>
    JSON.stringify(key.export({ type, format: "pem" }).toString());
  const contents = [
    "# PRIVATE: paste into the matching Render Blueprint prompts; do not publish this file.",
    `JWT_PRIVATE_KEY=${pem(jwt.privateKey, "pkcs8")}`,
    `JWT_PUBLIC_KEY=${pem(jwt.publicKey, "spki")}`,
    `SIGNING_LOCAL_MASTER_KEY=${randomBytes(32).toString("base64")}`,
    `AUDIT_ATTESTATION_PRIVATE_KEY=${pem(audit.privateKey, "pkcs8")}`,
    `SEED_PASSWORD=Aa1!${randomBytes(24).toString("base64url")}`,
    "WEB_ORIGIN=https://YOUR-APP.vercel.app",
    "BUS_URL=amqps://USER:PASSWORD@YOUR-BROKER/VHOST",
    "AUDIT_RABBITMQ_MANAGEMENT_URL=https://YOUR-BROKER-MANAGEMENT",
    "",
  ].join("\n");
  await writeFile(destination, contents, { flag: "wx", mode: 0o600 });
  await inputArtifacts(dir, contents);
  await copySheet(dir);
  return { destination, created: true };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = process.argv.slice(2),
    prefix =
      args.find((v) => v.startsWith("--prefix="))?.split("=")[1] ?? "scw";
  const result = await prepare(
    args.find((v) => v.startsWith("--out="))?.slice(6) ?? ".hosting",
  );
  await writeFile(
    "render.yaml",
    await format(
      "# Free-tier demo: read docs/hosting/RENDER_NEON_VERCEL.md before applying.\n" +
        yaml.dump(blueprint(prefix), { lineWidth: 110, noRefs: true }),
      {
        ...(await resolveConfig("render.yaml")),
        parser: "yaml",
      },
    ),
  );
  console.log(
    `Public Blueprint: render.yaml. Private inputs: ${result.destination} (${result.created ? "created" : "kept unchanged"}).`,
  );
  console.log(
    "Next: add your Neon admin connection to .hosting/neon-admin.env; never paste credentials into Git.",
  );
}
