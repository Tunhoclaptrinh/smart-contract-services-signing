import assert from "node:assert/strict";
import {
  createHash,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  verify,
} from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  bootstrapService,
  canonical,
} from "../../packages/nest-common/dist/index.js";
import { ServiceModule } from "../dist/main.js";

const example = JSON.parse(
  await readFile(
    new URL("./fixtures/audit-attestation.example.json", import.meta.url),
    "utf8",
  ),
);

function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

function verifies(digestSha256, attestation, publicKeyPem) {
  return verify(
    null,
    Buffer.from(digestSha256, "hex"),
    publicKeyPem,
    Buffer.from(attestation.signature, "base64"),
  );
}

test("the published example verifies against the published test key", () => {
  const {
    request,
    response: { data: response },
    keyResponse: { data: key },
  } = example;
  assert.equal(response.algorithm, "Ed25519");
  assert.equal(response.keyId, key.keyId);
  assert.equal(
    digest(
      createPublicKey(key.publicKeyPem).export({ type: "spki", format: "der" }),
    ),
    key.keyId,
  );
  assert.ok(verifies(request.digestSha256, response, key.publicKeyPem));
});

test("Audit can sign a batch digest, verify it and retrieve its key after rotation", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "audit-attestations-test-"));
  const auditKey = randomBytes(32).toString("hex");
  Object.assign(process.env, {
    REPO_ROOT: fileURLToPath(new URL("../..", import.meta.url)),
    API_HOST: "127.0.0.1",
    API_PORT: "0",
    STORAGE_DRIVER: "file",
    DATA_DIR: dir,
    AUDIT_SIGNING_KEY: auditKey,
    AUDIT_ATTESTATION_PUBLIC_KEY_DIR: join(dir, "keys"),
  });
  delete process.env.PORT;
  delete process.env.BUS_URL;
  delete process.env.AUDIT_ATTESTATION_PRIVATE_KEY_FILE;

  let app;
  t.after(async () => {
    await app?.close();
    await rm(dir, { recursive: true, force: true });
  });

  const start = async () => {
    app = await bootstrapService({ module: ServiceModule, name: "signing" });
    return `${await app.getUrl()}/api/v1/internal/audit/attestations`;
  };
  async function rotateSigningKey(name) {
    const { privateKey } = generateKeyPairSync("ed25519");
    const file = join(dir, name);
    await writeFile(file, privateKey.export({ type: "pkcs8", format: "pem" }));
    process.env.AUDIT_ATTESTATION_PRIVATE_KEY_FILE = file;
  }

  let url = await start();
  const headers = {
    "x-audit-key": auditKey,
    "content-type": "application/json",
  };
  const post = (body, requestHeaders = headers) =>
    fetch(url, {
      method: "POST",
      headers: requestHeaders,
      body: JSON.stringify(body),
    });

  delete process.env.AUDIT_SIGNING_KEY;
  assert.equal((await post(example.request)).status, 503);
  process.env.AUDIT_SIGNING_KEY = auditKey;
  assert.equal(
    (await post(example.request, { "content-type": "application/json" }))
      .status,
    401,
  );
  assert.equal(
    (await post(example.request, { ...headers, "x-audit-key": "wrong" }))
      .status,
    401,
  );
  assert.equal(
    (await post({ digestSha256: "a".repeat(63) + "\n" })).status,
    400,
  );
  assert.equal(
    (await post({ ...example.request, documentId: "contract" })).status,
    400,
  );
  assert.equal((await post(example.request)).status, 503);

  await rotateSigningKey("first.pem");
  const anchor = {
    id: "neo-demo-001",
    createdAt: new Date("2026-12-04T15:30:00+07:00").toISOString(),
    heads: [
      { source: "signing", seq: 2, hash: "b".repeat(64) },
      { source: "audit", seq: 1, hash: "a".repeat(64) },
    ],
  };
  anchor.heads.sort((a, b) => (a.source < b.source ? -1 : 1));
  const auditDigest = digest(canonical(anchor));
  const signResponse = await post({ digestSha256: auditDigest });
  assert.equal(signResponse.status, 200, await signResponse.clone().text());
  const { data: first } = await signResponse.json();
  assert.equal(first.algorithm, "Ed25519");
  assert.match(first.keyId, /^[a-f0-9]{64}$/);

  const lookup = (keyId, requestHeaders = headers) =>
    fetch(`${url}/keys/${keyId}`, { headers: requestHeaders });
  assert.equal((await lookup(first.keyId, {})).status, 401);
  assert.equal((await lookup("0".repeat(64))).status, 404);
  assert.equal((await lookup("bad-key")).status, 400);
  const { data: firstKey } = await (await lookup(first.keyId)).json();
  assert.equal(firstKey.keyId, first.keyId);
  assert.ok(verifies(auditDigest, first, firstKey.publicKeyPem));
  const tampered = {
    ...anchor,
    heads: [{ ...anchor.heads[0], seq: 7 }, anchor.heads[1]],
  };
  assert.equal(
    verifies(digest(canonical(tampered)), first, firstKey.publicKeyPem),
    false,
  );
  const invalidSignature = Buffer.from(first.signature, "base64");
  invalidSignature[0] ^= 1;
  assert.equal(
    verifies(
      auditDigest,
      { ...first, signature: invalidSignature.toString("base64") },
      firstKey.publicKeyPem,
    ),
    false,
  );
  assert.equal(
    verify(
      null,
      Buffer.from(auditDigest, "utf8"),
      firstKey.publicKeyPem,
      Buffer.from(first.signature, "base64"),
    ),
    false,
  );

  await app.close();
  app = undefined;
  await rm(join(dir, "first.pem"));
  await rotateSigningKey("second.pem");
  url = await start();
  const { data: second } = await (
    await post({ digestSha256: auditDigest })
  ).json();
  assert.notEqual(second.keyId, first.keyId);
  const { data: secondKey } = await (await lookup(second.keyId)).json();
  assert.ok(verifies(auditDigest, second, secondKey.publicKeyPem));
  assert.equal(verifies(auditDigest, first, secondKey.publicKeyPem), false);
  const { data: retiredKey } = await (await lookup(first.keyId)).json();
  assert.deepEqual(retiredKey, firstKey);
  assert.ok(verifies(auditDigest, first, retiredKey.publicKeyPem));
});
