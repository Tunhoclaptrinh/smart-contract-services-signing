import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import test from "node:test";
import { canonical, sha256 } from "../dist/crypto.js";
import { VerificationsService } from "../dist/verifications.service.js";

function verifyWithKey(fingerprint, pair, { publicLookup = false } = {}) {
  const document = {
    id: "doc-1",
    contractId: "C-1",
    sha256: "a".repeat(64),
  };
  const payload = {
    sessionId: "session-1",
    signerUserId: "buyer",
    stepNo: 1,
    documentSha256: document.sha256,
  };
  const publicKey = pair.publicKey.export({ format: "pem", type: "spki" });
  const session = {
    id: payload.sessionId,
    documentId: document.id,
    documentSha256: document.sha256,
    status: "COMPLETED",
    steps: [
      {
        stepNo: payload.stepNo,
        signerUserId: payload.signerUserId,
        status: "SIGNED",
        proof: {
          provider: "REMOTE_CA",
          publicKey,
          keyFingerprint: sha256(publicKey),
          payload,
          signature: sign(
            null,
            Buffer.from(sha256(canonical(payload))),
            pair.privateKey,
          ).toString("base64"),
        },
      },
    ],
  };
  const job = {
    id: "verification-1",
    documentId: document.id,
    signingSessionId: session.id,
    organizationId: "ORG",
    kind: "SIGNATURE",
    status: "VERIFYING",
    version: 1,
  };
  const service = new VerificationsService(
    {
      list: async (collection) =>
        collection === "signing" ? [session] : [job],
      transact: async (_names, change) =>
        change({ verifications: [job], outbox: [] }),
    },
    {
      readVerifiedContent: async () => ({ record: document }),
      findBySealedHash: async () => [document],
    },
    { getSession: async () => session },
  );
  const previous = process.env.SIGNER_KEY_FINGERPRINT;
  if (fingerprint === undefined) delete process.env.SIGNER_KEY_FINGERPRINT;
  else process.env.SIGNER_KEY_FINGERPRINT = fingerprint;
  return (async () => {
    try {
      if (publicLookup) return await service.publicVerify(document.sha256);
      await service.executeVerification(job.id);
      return job;
    } finally {
      if (previous === undefined) delete process.env.SIGNER_KEY_FINGERPRINT;
      else process.env.SIGNER_KEY_FINGERPRINT = previous;
    }
  })();
}

test("verification rejects a valid payload signed by an untrusted Ed25519 key", async () => {
  const trusted = generateKeyPairSync("ed25519");
  const foreign = generateKeyPairSync("ed25519");
  const fingerprint = sha256(
    trusted.publicKey.export({ format: "pem", type: "spki" }),
  );

  assert.equal((await verifyWithKey(fingerprint, trusted)).status, "VERIFIED");
  const tampered = await verifyWithKey(fingerprint, foreign);
  assert.equal(tampered.status, "REJECTED");
  assert.equal(tampered.reason, "INVALID_SIGNATURE_PROOF");
  assert.equal(tampered.evidence.signatures[0].cryptoValid, false);
  const lookup = await verifyWithKey(fingerprint, foreign, {
    publicLookup: true,
  });
  assert.equal(lookup.status, "INVALID");
  assert.equal(lookup.reason, "INVALID_SIGNATURE_PROOF");
});

test("remote verification rejects a proof when no fingerprint is configured", async () => {
  const result = await verifyWithKey(undefined, generateKeyPairSync("ed25519"));
  assert.equal(result.status, "REJECTED");
  assert.equal(result.reason, "INVALID_SIGNATURE_PROOF");
});
