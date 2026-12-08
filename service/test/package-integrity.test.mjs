import assert from "node:assert/strict";
import { beforeEach, afterEach, test } from "node:test";
import { generateKeyPairSync, sign, createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PDFDocument } from "pdf-lib";
import {
  Repository,
  verifyChain,
} from "../../packages/nest-common/dist/index.js";
import { DocumentsService } from "../dist/documents.service.js";
import { SigningService } from "../dist/signing.service.js";

const actor = {
  id: "u-owner",
  role: "CONTRACT_OWNER",
  organizationId: "B010",
  displayName: "Owner",
  email: "owner@example.test",
  partyId: "B010",
  roleChipOrganization: "Nova An Business JSC",
  title: "",
  permissions: [],
};
const id = "C-PACKAGE-INTEGRITY";
const terms = () => ({
  contract: {
    id,
    code: id,
    title: "Reviewed goods agreement",
    type: "GOODS_SUPPLY",
    valueVnd: "1234567890",
    start: "2026-12-01",
    end: "2027-06-30",
    approvalPolicy: "SINGLE_BUYER_APPROVAL",
  },
  parties: {
    buyer: { id: "B010", name: "Nova An Business JSC", taxCode: "0100000001" },
    supplier: { id: "S015", name: "Phú Minh Technology JSC" },
  },
  milestones: [
    {
      sequence: 1,
      type: "DELIVERY",
      due: "2027-01-01",
      percent: "100.00",
      plannedVnd: "1234567890",
      requiredEvents: ["DELIVERY", "INVOICE"],
      approvalRoles: ["CONTRACT_OWNER"],
    },
  ],
  members: [{ userId: actor.id, side: "BUYER", duty: "REPRESENTATIVE" }],
  ruleSet: { id: "R_GOODS_STD", version: "1.0.0", sha256: "a".repeat(64) },
});
let dir,
  repo,
  documents,
  signing,
  server,
  pkg,
  state,
  calls,
  unlockAvailable,
  packageReads,
  changeAfterLock,
  caPrivateKey,
  caPublicKey;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "signing-package-"));
  Object.assign(process.env, {
    DATA_DIR: dir,
    SIGNING_CONTRACT_KEY: "test-signing-contract-key-00000000001",
    STORAGE_DRIVER: "file",
    REPO_ROOT: fileURLToPath(new URL("../..", import.meta.url)),
    TRUST_DIR: join(dir, "trust"),
  });
  delete process.env.SIGNER_URL;
  delete process.env.SIGNER_KEY_FINGERPRINT;
  caPrivateKey = undefined;
  caPublicKey = undefined;
  let providerTransaction;
  delete process.env.SIGNING_DEMO_MODE;
  pkg = terms();
  state = "AGREED";
  calls = [];
  unlockAvailable = true;
  packageReads = 0;
  changeAfterLock = undefined;
  server = createServer(async (req, res) => {
    const send = (status, data) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(
        JSON.stringify(status < 400 ? { success: true, data } : { code: data }),
      );
    };
    if (req.method === "GET" && req.url.endsWith("/package")) {
      packageReads++;
      return send(200, pkg);
    }
    if (req.method === "GET" && req.url === "/api/v1/signatures/provider-tx")
      return providerTransaction
        ? send(200, providerTransaction)
        : send(404, "TRANSACTION_NOT_FOUND");
    if (req.method === "GET")
      return send(200, {
        id,
        title: pkg.contract.title,
        state,
        version: 1,
        organizationId: "B010",
        supplierId: "S015",
        signers: [{ party: "BUYER", userId: actor.id }],
        members: [],
      });
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    if (req.url === "/api/v1/signatures" && caPrivateKey) {
      if (!body.requiresConfirmation || body.confirmationMode !== "TOKEN_PIN")
        return send(400, "CONFIRMATION_REQUIRED");
      providerTransaction = {
        id: "provider-tx",
        status: "PENDING",
        hash: body.hash,
      };
      return send(202, providerTransaction);
    }
    if (
      req.url === "/api/v1/signatures/provider-tx/approve" &&
      providerTransaction
    ) {
      if (body.decision !== "APPROVE" || body.code !== "1234")
        return send(422, "DEVICE_CODE_INVALID");
      providerTransaction.status = "SIGNED";
      providerTransaction.result = {
        algorithm: "Ed25519",
        publicKey: caPublicKey,
        keyFingerprint: process.env.SIGNER_KEY_FINGERPRINT,
        signature: sign(
          null,
          Buffer.from(providerTransaction.hash),
          caPrivateKey,
        ).toString("base64"),
      };
      return send(200, { status: "SIGNED" });
    }
    calls.push(body.action);
    if (body.action === "LOCK") {
      state = "SIGNING";
      changeAfterLock?.();
    }
    if (body.action === "UNLOCK") {
      if (!unlockAvailable) return send(503, "UNAVAILABLE");
      state = "AGREED";
    }
    if (body.action === "ACTIVATE") state = "ACTIVE";
    return send(200, { id, state, version: 1 });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  process.env.CONTRACT_URL = `http://127.0.0.1:${server.address().port}`;
  repo = new Repository();
  await repo.init();
  documents = new DocumentsService(repo);
  signing = new SigningService(repo, documents);
});
afterEach(async () => {
  signing.onModuleDestroy();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await repo.onModuleDestroy();
  await rm(dir, { recursive: true, force: true });
});
async function incomplete(promise, field) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.getStatus(), 409);
    assert.equal(error.getResponse().message, "CONTRACT_PACKAGE_INCOMPLETE");
    assert.ok(
      error.getResponse().errors.some((issue) => issue.field === field),
    );
    return true;
  });
}

for (const [label, invalidate, field] of [
  [
    "buyer name",
    (pkg) => {
      delete pkg.parties.buyer.name;
    },
    "parties.buyer.name",
  ],
  [
    "supplier name",
    (pkg) => {
      pkg.parties.supplier.name = " ";
    },
    "parties.supplier.name",
  ],
  [
    "organization code used as a name",
    (pkg) => {
      pkg.parties.buyer.name = pkg.parties.buyer.id;
    },
    "parties.buyer.name",
  ],
  [
    "rule set",
    (pkg) => {
      delete pkg.ruleSet;
    },
    "ruleSet",
  ],
  [
    "rule version",
    (pkg) => {
      delete pkg.ruleSet.version;
    },
    "ruleSet.version",
  ],
  [
    "legacy placeholder release",
    (pkg) => {
      pkg.ruleSet.id = "default";
    },
    "ruleSet.id",
  ],
])
  test(`missing ${label} is rejected before document creation or contract LOCK`, async () => {
    invalidate(pkg);
    await incomplete(
      signing.generateDocument(id, actor, "caller-token"),
      field,
    );
    await incomplete(
      signing.createSession({ contractId: id }, actor, "caller-token"),
      field,
    );
    assert.deepEqual(calls, []);
    assert.equal(state, "AGREED");
    assert.equal((await repo.list("documents")).length, 0);
    assert.equal((await repo.list("signing")).length, 0);
  });

test("complete contract terms pass unchanged into the PDF, frozen session and activation package", async () => {
  const document = await signing.generateDocument(id, actor, "caller-token");
  const pdf = await PDFDocument.load(
    (await documents.readVerifiedContent(document.id)).bytes,
  );
  assert.equal(
    pdf.getSubject(),
    "Nova An Business JSC — Phú Minh Technology JSC · R_GOODS_STD@1.0.0",
  );
  const session = await signing.createSession(
    { contractId: id, documentId: document.id },
    actor,
    "caller-token",
  );
  assert.deepEqual(session.contractSnapshot, pkg);
  await confirmTokenSigning(session.id, "sign-valid");
  assert.equal((await signing.getSession(session.id)).status, "COMPLETED");
  assert.equal(state, "ACTIVE");
  const events = (await repo.list("outbox")).filter(
    (row) => row.event?.type === "contract.activated",
  );
  assert.equal(events.length, 1);
  const activated = events[0].event.data.package;
  for (const field of [
    "contract",
    "parties",
    "milestones",
    "members",
    "ruleSet",
  ])
    assert.deepEqual(activated[field], pkg[field]);
  assert.equal(activated.ruleSet.id, "R_GOODS_STD");
  assert.equal("paymentTermDays" in activated.contract, false);
  assert.ok(activated.milestones.every((milestone) => !("name" in milestone)));
});

test("a package that becomes incomplete after LOCK still runs the S1 reverse compensation", async () => {
  changeAfterLock = () => {
    delete pkg.ruleSet;
  };
  await incomplete(
    signing.createSession({ contractId: id }, actor, "caller-token"),
    "ruleSet",
  );
  assert.deepEqual(calls, ["LOCK", "UNLOCK"]);
  assert.equal(state, "AGREED");
  assert.equal((await repo.list("documents")).length, 0);
  assert.ok(
    (await repo.list("saga-log")).some(
      (row) => row.step === "S1_RECOVERY" && row.status === "COMPENSATED",
    ),
  );
});

async function corruptFrozenSession() {
  const session = await signing.createSession(
    { contractId: id },
    actor,
    "caller-token",
  );
  await repo.mutate("signing", (rows) => {
    delete rows.find((row) => row.id === session.id).contractSnapshot.ruleSet;
  });
  return session;
}

async function confirmTokenSigning(sessionId, key) {
  const request = await signing.signStep(
    sessionId,
    1,
    { method: "USB_TOKEN" },
    actor,
    key,
    "caller-token",
  );
  assert.equal(request.httpStatus, 202);
  const challenge = await signing.deviceChallenge(sessionId, 1, actor);
  assert.equal(challenge.confirmationMode, "TOKEN_PIN");
  await signing.approveDevice(
    sessionId,
    1,
    {
      transactionId: challenge.transactionId,
      decision: "APPROVE",
      code: "1234",
    },
    actor,
    "caller-token",
  );
  await signing.reconcileOnce();
}

test("a corrupt activation snapshot records saga failure, cancels activation and unlocks", async () => {
  const session = await corruptFrozenSession();
  await confirmTokenSigning(session.id, "sign-invalid");
  assert.equal(state, "AGREED");
  assert.deepEqual(calls, ["LOCK", "UNLOCK"]);
  assert.equal((await signing.getSession(session.id)).status, "CANCELLED");
  assert.equal((await repo.list("signing-activations")).length, 0);
  assert.ok(
    !(await repo.list("outbox")).some(
      (row) => row.event?.type === "contract.activated",
    ),
  );
  const journal = await repo.list("saga-log");
  assert.ok(
    journal.some(
      (row) =>
        row.step === "S2_BUILD_PACKAGE" &&
        row.status === "FAILED" &&
        row.detail.includes("ruleSet"),
    ),
  );
  assert.ok(
    journal.some(
      (row) =>
        row.step === "COMPENSATE_S2" &&
        row.status === "COMPENSATED" &&
        row.token === undefined,
    ),
  );
  assert.equal(verifyChain(await repo.list("audit")).ok, true);
  await signing.reconcileOnce();
  assert.deepEqual(calls, ["LOCK", "UNLOCK"]);
});

test("failed S2 unlock persists across restart and retries compensation, never activation", async () => {
  const session = await corruptFrozenSession();
  unlockAvailable = false;
  await confirmTokenSigning(session.id, "sign-retry");
  assert.equal(state, "SIGNING");
  assert.ok(
    (await repo.list("saga-log")).some(
      (row) => row.step === "COMPENSATE_S2" && row.status === "PENDING",
    ),
  );
  assert.deepEqual(
    (await repo.list("signing-requests")).map((row) => row.status),
    ["FAILED"],
  );
  await repo.onModuleDestroy();
  unlockAvailable = true;
  const reopened = new Repository();
  await reopened.init();
  const restarted = new SigningService(
    reopened,
    new DocumentsService(reopened),
  );
  await restarted.reconcileOnce();
  assert.equal(state, "AGREED");
  assert.ok(!calls.includes("ACTIVATE"));
  assert.ok(
    (await reopened.list("saga-log")).some(
      (row) =>
        row.step === "COMPENSATE_S2" &&
        row.status === "COMPENSATED" &&
        row.token === undefined,
    ),
  );
  assert.ok(
    !(await reopened.list("outbox")).some(
      (row) => row.event?.type === "contract.activated",
    ),
  );
  assert.equal((await restarted.getSession(session.id)).status, "CANCELLED");
  restarted.onModuleDestroy();
  await reopened.onModuleDestroy();
});

test("remote signing does not turn a pending S2 compensation into a provider request", async () => {
  const pair = generateKeyPairSync("ed25519");
  caPrivateKey = pair.privateKey;
  caPublicKey = pair.publicKey
    .export({ type: "spki", format: "pem" })
    .toString();
  process.env.SIGNER_URL = process.env.CONTRACT_URL;
  process.env.SIGNER_KEY_FINGERPRINT = createHash("sha256")
    .update(caPublicKey)
    .digest("hex");
  signing = new SigningService(repo, documents);
  const session = await corruptFrozenSession();
  unlockAvailable = false;
  await confirmTokenSigning(session.id, "remote-sign-invalid");
  assert.deepEqual(
    (await repo.list("signing-requests")).map((row) => row.status),
    ["FAILED"],
  );
  assert.equal(state, "SIGNING");
  unlockAvailable = true;
  await signing.reconcileOnce();
  assert.equal(state, "AGREED");
  assert.ok(!calls.includes("ACTIVATE"));
});

test("missing pair key keeps activation durable without persisting user tokens, then restart completes it", async () => {
  const session = await signing.createSession(
    {
      contractId: id,
      signers: [
        {
          stepNo: 1,
          signerUserId: actor.id,
          party: "BUYER",
          organizationId: "B010",
        },
      ],
    },
    actor,
    "caller-token",
  );
  const key = process.env.SIGNING_CONTRACT_KEY;
  delete process.env.SIGNING_CONTRACT_KEY;
  try {
    await confirmTokenSigning(session.id, "pending-no-key");
    assert.equal(state, "SIGNING");
    const pending = await repo.list("signing-activations");
    assert.equal(pending.length, 1);
    for (const collection of [
      "saga-log",
      "signing-activations",
      "signing-requests",
    ])
      assert.ok(
        (await repo.list(collection)).every((row) => row.token === undefined),
      );
  } finally {
    process.env.SIGNING_CONTRACT_KEY = key;
  }
  const restartedRepo = new Repository();
  await restartedRepo.init();
  const restarted = new SigningService(
    restartedRepo,
    new DocumentsService(restartedRepo),
  );
  await restarted.reconcileOnce();
  assert.equal(state, "ACTIVE");
  assert.equal((await restartedRepo.list("signing-activations")).length, 0);
  await restartedRepo.onModuleDestroy();
});
