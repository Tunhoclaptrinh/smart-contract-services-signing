import { test } from "node:test";
import assert from "node:assert/strict";
import {
  randomBytes,
  randomUUID,
  generateKeyPairSync,
  verify,
} from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DocumentBlobStore } from "../dist/document-blob-store.js";
import { createLocalProof, verifySignerProof } from "../dist/crypto.js";
import { AuditAttestationsService } from "../dist/audit-attestations.service.js";

const restore = (before) => {
  for (const [key, value] of Object.entries(before)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
};

test("file document store keeps immutable bytes and rejects path traversal", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cloud-blobs-"));
  const before = {
    DATA_DIR: process.env.DATA_DIR,
    DOCUMENT_STORAGE_DRIVER: process.env.DOCUMENT_STORAGE_DRIVER,
  };
  Object.assign(process.env, {
    DATA_DIR: dir,
    DOCUMENT_STORAGE_DRIVER: "file",
  });
  const store = new DocumentBlobStore(),
    id = randomUUID(),
    bytes = Buffer.from("%PDF-1.4 cloud fixture");
  try {
    await store.put(id, bytes);
    assert.deepEqual(await store.get(id), bytes);
    await assert.rejects(store.put(id, Buffer.from("changed")), /EEXIST/);
    await assert.rejects(store.get("../outside"), /INVALID_DOCUMENT_ID/);
  } finally {
    await store.close();
    restore(before);
    await rm(dir, { recursive: true, force: true });
  }
});

test("stable environment signer keys survive an empty disk and remain distinct per signer", async () => {
  const before = {
    SIGNING_LOCAL_MASTER_KEY: process.env.SIGNING_LOCAL_MASTER_KEY,
    TRUST_DIR: process.env.TRUST_DIR,
  };
  process.env.SIGNING_LOCAL_MASTER_KEY = randomBytes(32).toString("base64");
  try {
    const proof = createLocalProof("signer:alice", {
      documentSha256: "a".repeat(64),
    });
    process.env.TRUST_DIR = "/path-that-must-not-be-written/cloud-test";
    assert.equal(verifySignerProof(proof, "alice"), true);
    assert.equal(verifySignerProof(proof, "bob"), false);
    assert.equal(
      createLocalProof("signer:alice", proof.payload).keyFingerprint,
      proof.keyFingerprint,
    );
    process.env.SIGNING_LOCAL_MASTER_KEY = "invalid";
    assert.throws(
      () => createLocalProof("signer:alice", {}),
      /INVALID_SIGNING_LOCAL_MASTER_KEY/,
    );
  } finally {
    restore(before);
  }
});

test("environment audit key verifies after its public key cache is lost", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cloud-attest-"));
  const before = {
    AUDIT_ATTESTATION_PRIVATE_KEY: process.env.AUDIT_ATTESTATION_PRIVATE_KEY,
    AUDIT_ATTESTATION_PUBLIC_KEY_DIR:
      process.env.AUDIT_ATTESTATION_PUBLIC_KEY_DIR,
  };
  const pair = generateKeyPairSync("ed25519");
  Object.assign(process.env, {
    AUDIT_ATTESTATION_PRIVATE_KEY: pair.privateKey
      .export({ type: "pkcs8", format: "pem" })
      .toString()
      .replace(/\n/g, "\\n"),
    AUDIT_ATTESTATION_PUBLIC_KEY_DIR: directory,
  });
  try {
    const signature = await new AuditAttestationsService().attest(
      "a".repeat(64),
    );
    await rm(directory, { recursive: true, force: true });
    const key = await new AuditAttestationsService().publicKey(signature.keyId);
    assert.equal(
      verify(
        null,
        Buffer.from("a".repeat(64), "hex"),
        key.publicKeyPem,
        Buffer.from(signature.signature, "base64"),
      ),
      true,
    );
  } finally {
    restore(before);
    await rm(directory, { recursive: true, force: true });
  }
});

test(
  "PostgreSQL document bytes survive store and filesystem replacement",
  { skip: !process.env.DATABASE_URL },
  async () => {
    const pg = await import("pg");
    const schema = `signing_blobs_${process.pid}`;
    const before = {
      DOCUMENT_STORAGE_DRIVER: process.env.DOCUMENT_STORAGE_DRIVER,
      PG_SCHEMA: process.env.PG_SCHEMA,
      DATA_DIR: process.env.DATA_DIR,
    };
    Object.assign(process.env, {
      DOCUMENT_STORAGE_DRIVER: "postgres",
      PG_SCHEMA: schema,
      DATA_DIR: "/unused-ephemeral-path",
    });
    const id = randomUUID(),
      bytes = randomBytes(4096);
    const first = new DocumentBlobStore();
    let second;
    try {
      await first.put(id, bytes);
      await first.close();
      second = new DocumentBlobStore();
      assert.deepEqual(await second.get(id), bytes);
      await assert.rejects(
        second.put(id, Buffer.from("overwrite")),
        /duplicate key/,
      );
      assert.deepEqual(await second.get(id), bytes);
      const client = new pg.default.Client({
        connectionString: process.env.DATABASE_URL,
      });
      await client.connect();
      try {
        await client.query(
          `ALTER SCHEMA "${schema}" RENAME TO "${schema}_archive"`,
        );
        await client.query(`CREATE SCHEMA "${schema}"`);
        const newId = randomUUID();
        await second.put(newId, Buffer.from("new store"));
        assert.equal((await second.get(newId)).toString(), "new store");
        const { rows } = await client.query(
          `SELECT body FROM "${schema}_archive".document_blobs WHERE id=$1`,
          [id],
        );
        assert.deepEqual(rows[0].body, bytes);
      } finally {
        await client.end();
      }
    } finally {
      await second?.close();
      const client = new pg.default.Client({
        connectionString: process.env.DATABASE_URL,
      });
      await client.connect();
      await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await client.query(`DROP SCHEMA IF EXISTS "${schema}_archive" CASCADE`);
      await client.end();
      restore(before);
    }
  },
);
