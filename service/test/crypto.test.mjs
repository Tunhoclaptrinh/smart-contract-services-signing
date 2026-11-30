import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  canonical,
  createLocalProof,
  sha256,
  verifyLocalProof,
  verifySignerProof,
} from "../dist/crypto.js";

test("remote simulator proof verifies the payload digest and rejects tampering", () => {
  const pair = generateKeyPairSync("ed25519");
  const publicKey = pair.publicKey
    .export({ type: "spki", format: "pem" })
    .toString();
  const payload = {
    documentSha256: "a".repeat(64),
    signerUserId: "buyer",
    stepNo: 1,
  };
  const proof = {
    provider: "REMOTE_CA",
    payload,
    publicKey,
    keyFingerprint: sha256(publicKey),
    signature: sign(
      null,
      Buffer.from(sha256(canonical(payload))),
      pair.privateKey,
    ).toString("base64"),
  };
  assert.equal(verifyLocalProof(proof, proof.keyFingerprint), true);
  assert.equal(verifyLocalProof(proof, undefined), false);
  assert.equal(
    verifyLocalProof(
      { ...proof, payload: { ...payload, stepNo: 2 } },
      proof.keyFingerprint,
    ),
    false,
  );
  assert.equal(
    verifyLocalProof({ ...proof, signature: "ZmFrZQ==" }, proof.keyFingerprint),
    false,
  );
  assert.equal(verifyLocalProof(proof, "untrusted-provider"), false);
});

test("local verification uses the registered key of the assigned signer", () => {
  const dir = mkdtempSync(join(tmpdir(), "signer-trust-"));
  const previous = process.env.TRUST_DIR;
  process.env.TRUST_DIR = dir;
  try {
    const payload = { signerUserId: "buyer", documentSha256: "a".repeat(64) };
    const trusted = createLocalProof("signer:buyer", payload);
    const other = createLocalProof("signer:other", payload);
    assert.equal(verifySignerProof(trusted, "buyer"), true);
    assert.equal(verifySignerProof(other, "buyer"), false);
    assert.equal(verifySignerProof(trusted, "unregistered"), false);
  } finally {
    if (previous === undefined) delete process.env.TRUST_DIR;
    else process.env.TRUST_DIR = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});
