import {
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
  verify,
} from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

export interface LocalProof {
  provider: "LOCAL_ED25519" | "REMOTE_CA";
  payload: Record<string, unknown>;
  publicKey: string;
  keyFingerprint: string;
  signature: string;
  transactionId?: string;
}

export function sha256(bytes: Buffer | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Deterministic JSON stringification for cryptographic signing and hashing. */
export function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(obj[k])}`).join(",")}}`;
}

function localKeyPath(subject: string): string {
  const root = process.env.REPO_ROOT || process.cwd();
  return resolve(
    root,
    process.env.TRUST_DIR ?? `${process.env.DATA_DIR ?? ".data"}-trust`,
    "keys",
    `${sha256(subject)}.pem`,
  );
}

/** Demo key store, separate from the workflow database. Exported proofs contain public keys only. */
export function localKey(subject: string) {
  const master = process.env.SIGNING_LOCAL_MASTER_KEY;
  if (master) {
    const bytes = Buffer.from(master, "base64");
    if (bytes.length !== 32)
      throw new Error("INVALID_SIGNING_LOCAL_MASTER_KEY");
    // A stable, domain-separated seed gives each demo signer a distinct key across redeploys.
    const seed = createHmac("sha256", bytes)
      .update(`scw:local-ed25519:v1:${subject}`)
      .digest();
    const key = createPrivateKey({
      key: Buffer.concat([
        Buffer.from("302e020100300506032b657004220420", "hex"),
        seed,
      ]),
      type: "pkcs8",
      format: "der",
    });
    const privateKey = key.export({ type: "pkcs8", format: "pem" }).toString();
    const publicKey = createPublicKey(key)
      .export({ type: "spki", format: "pem" })
      .toString();
    return { privateKey, publicKey, keyFingerprint: sha256(publicKey) };
  }
  const keyPath = localKeyPath(subject);
  mkdirSync(dirname(keyPath), { recursive: true, mode: 0o700 });
  let privateKey: string;
  try {
    privateKey = readFileSync(keyPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    const generated = generateKeyPairSync("ed25519")
      .privateKey.export({ type: "pkcs8", format: "pem" })
      .toString();
    try {
      writeFileSync(keyPath, generated, { flag: "wx", mode: 0o600 });
    } catch (writeError) {
      if ((writeError as NodeJS.ErrnoException).code !== "EEXIST") {
        throw writeError;
      }
    }
    privateKey = readFileSync(keyPath, "utf8");
  }
  const publicKey = createPublicKey(privateKey)
    .export({ type: "spki", format: "pem" })
    .toString();
  return { privateKey, publicKey, keyFingerprint: sha256(publicKey) };
}

export function createLocalProof(
  subject: string,
  payload: Record<string, unknown>,
): LocalProof {
  const key = localKey(subject);
  return {
    provider: "LOCAL_ED25519",
    payload,
    publicKey: key.publicKey,
    keyFingerprint: key.keyFingerprint,
    signature: sign(
      null,
      Buffer.from(canonical(payload)),
      key.privateKey,
    ).toString("base64"),
  };
}

export function verifyLocalProof(
  proof: LocalProof,
  expectedFingerprint: string | undefined,
): boolean {
  try {
    return (
      (proof.provider === "LOCAL_ED25519" || proof.provider === "REMOTE_CA") &&
      expectedFingerprint !== undefined &&
      expectedFingerprint === proof.keyFingerprint &&
      sha256(proof.publicKey) === expectedFingerprint &&
      verify(
        null,
        Buffer.from(
          proof.provider === "REMOTE_CA"
            ? sha256(canonical(proof.payload))
            : canonical(proof.payload),
        ),
        proof.publicKey,
        Buffer.from(proof.signature, "base64"),
      )
    );
  } catch {
    return false;
  }
}

export function verifySignerProof(proof: LocalProof, signerUserId: string) {
  if (proof.provider === "REMOTE_CA") {
    return verifyLocalProof(proof, process.env.SIGNER_KEY_FINGERPRINT);
  }
  if (proof.provider !== "LOCAL_ED25519") return false;
  try {
    const registeredKey = process.env.SIGNING_LOCAL_MASTER_KEY
      ? localKey(`signer:${signerUserId}`).privateKey
      : readFileSync(localKeyPath(`signer:${signerUserId}`), "utf8");
    const publicKey = createPublicKey(registeredKey)
      .export({ type: "spki", format: "pem" })
      .toString();
    return verifyLocalProof(proof, sha256(publicKey));
  } catch {
    return false;
  }
}

type SignedSession = import("./signing.service").SigningSessionRecord;

export function validStepProof(
  session: SignedSession,
  step: SignedSession["steps"][number],
) {
  const proof = step.proof;
  return Boolean(
    proof &&
    proof.payload.sessionId === session.id &&
    proof.payload.documentSha256 === session.documentSha256 &&
    proof.payload.signerUserId === step.signerUserId &&
    proof.payload.stepNo === step.stepNo &&
    verifySignerProof(proof, step.signerUserId),
  );
}
