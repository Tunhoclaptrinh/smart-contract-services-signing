import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import test from "node:test";
import { canonical, sha256, verifyLocalProof } from "../dist/crypto.js";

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
  assert.equal(verifyLocalProof(proof), true);
  assert.equal(
    verifyLocalProof({ ...proof, payload: { ...payload, stepNo: 2 } }),
    false,
  );
  assert.equal(verifyLocalProof({ ...proof, signature: "ZmFrZQ==" }), false);
  assert.equal(verifyLocalProof(proof, "untrusted-provider"), false);
});
