process.env.SIGNING_CONTRACT_KEY = "test-signing-contract-key-00000000001";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { PDFDocument } from "pdf-lib";
import { can, signActorToken } from "../../packages/nest-common/dist/index.js";
import { evidenceFixtures, evidenceSamples } from "./verification-fixtures.mjs";

const dataDir = mkdtempSync(join(tmpdir(), "signing-test-"));
const trustDir = mkdtempSync(join(tmpdir(), "signing-trust-"));
const simulatorKey = generateKeyPairSync("ed25519");
const simulatorKeyFile = join(trustDir, "simulator.pem");
const simulatorFingerprint = createHash("sha256")
  .update(simulatorKey.publicKey.export({ format: "pem", type: "spki" }))
  .digest("hex");
writeFileSync(
  simulatorKeyFile,
  simulatorKey.privateKey.export({ format: "pem", type: "pkcs8" }),
  { mode: 0o600 },
);

// Mock contract service to verify S1 lock, S1 reverse compensation, and S2 activation.
const contractStates = new Map([
  ["C-NOT-AGREED", "DRAFT"],
  ["C-AGREED-1", "AGREED"],
  ["C-AGREED-SIM", "AGREED"],
  ["C-AGREED-DEVICE", "AGREED"],
  ["C-AGREED-CORRECT", "AGREED"],
  ["C-AGREED-DUPLICATE", "AGREED"],
  ["C-AGREED-RECOVERY", "AGREED"],
]);
const compensationTimers = new Map();
const deviceContractId = "C-AGREED-DEVICE";
const deviceSetup = {
  title: "Bàn giao và lắp đặt thiết bị",
  signers: [
    {
      stepNo: 1,
      signerUserId: "u-buyer",
      signerName: "Buyer",
      party: "BUYER",
      organizationId: "ORG-BUYER",
    },
  ],
  snapshot: {
    contract: {
      id: deviceContractId,
      code: deviceContractId,
      title: "Bàn giao và lắp đặt thiết bị",
      type: "GOODS_SUPPLY",
      valueVnd: "1000000",
      start: "2026-11-01",
      end: "2026-12-31",
      approvalPolicy: "SINGLE_BUYER_APPROVAL",
    },
    parties: {
      buyer: { id: "ORG-BUYER", name: "Nova An Business JSC" },
      supplier: { id: "ORG-SUPPLIER", name: "Phú Minh Technology JSC" },
    },
    milestones: [
      {
        sequence: 1,
        type: "DELIVERY",
        due: "2026-12-01",
        percent: "100",
        plannedVnd: "1000000",
        requiredEvents: ["DELIVERY_NOTE"],
        approvalRoles: ["CONTRACT_OWNER"],
      },
    ],
    members: [{ userId: "u-buyer", side: "BUYER", duty: "REPRESENTATIVE" }],
    ruleSet: { id: "R_GOODS_STD", version: "1.0.0" },
  },
};
let allowDeviceActivation = false;
let pauseRecoveryLock;
let recoveryLockOwner;
const contractVersions = new Map();
const contractFixtures = new Map();
const transitionRequests = [];
const forcedVersionConflicts = new Map();

let contractServer;
let contractPort;
let simChild;
let simPort;
let signingChild;
let signingPort;
let base;
let directoryReads = 0;

function tokenFor(id, role = "CONTRACT_OWNER", org = "ORG-BUYER") {
  return signActorToken({
    id,
    email: `${id}@example.test`,
    displayName: id,
    role,
    organizationId: org,
    roleChipOrganization: org,
    partyId: null,
    title: "",
    permissions: [
      "signing:sign",
      "signing:verify",
      "documents:read",
      "documents:upload",
      "documents:download",
    ],
  });
}

async function waitForHealth(url, label) {
  for (let i = 0; i < 60; i++) {
    const ok = await fetch(url).then(
      (r) => r.ok,
      () => false,
    );
    if (ok) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`${label} did not become healthy`);
}

const PACKAGE_STATES = new Set(["AGREED", "SIGNING", "ACTIVE"]);

function mockContractRecord(id) {
  const fixture = contractFixtures.get(id);
  const state = contractStates.get(id);
  const version = contractVersions.get(id) ?? 1;
  if (fixture) {
    return {
      contract: {
        id,
        code: id,
        title: fixture.title ?? `Contract ${id}`,
        state,
        version,
        organizationId: fixture.organizationId ?? "ORG-BUYER",
        supplierId: fixture.supplierId ?? "ORG-SUPPLIER",
        ...(fixture.documentId ? { documentId: fixture.documentId } : {}),
        ...(fixture.signers !== undefined ? { signers: fixture.signers } : {}),
        members: fixture.members ?? [],
      },
      packageTerms: fixture.packageTerms ?? {
        ...deviceSetup.snapshot,
        contract: {
          ...deviceSetup.snapshot.contract,
          id,
          code: id,
          title: fixture.title ?? id,
        },
        parties: {
          buyer: {
            id: fixture.organizationId ?? "ORG-BUYER",
            name: "Nova An Business JSC",
          },
          supplier: {
            id: fixture.supplierId ?? "ORG-SUPPLIER",
            name: "Phú Minh Technology JSC",
          },
        },
        ruleSet: deviceSetup.snapshot.ruleSet,
      },
    };
  }
  if (id === deviceContractId) {
    return {
      contract: {
        id,
        code: id,
        title: deviceSetup.title,
        state,
        version,
        organizationId: "ORG-BUYER",
        supplierId: "ORG-SUPPLIER",
        signers: [{ party: "BUYER", userId: "u-buyer" }],
        members: [
          { userId: "u-buyer", party: "BUYER", role: "CONTRACT_OWNER" },
        ],
      },
      packageTerms: {
        ...deviceSetup.snapshot,
        parties: {
          buyer: { id: "ORG-BUYER", name: "Nova An Business JSC" },
          supplier: { id: "ORG-SUPPLIER", name: "Phú Minh Technology JSC" },
        },
        ruleSet: deviceSetup.snapshot.ruleSet,
      },
    };
  }
  return {
    contract: {
      id,
      code: id,
      title: `Contract ${id}`,
      state,
      version,
      organizationId: "ORG-BUYER",
      supplierId: "ORG-SUPPLIER",
      members: [{ userId: "u-buyer", party: "BUYER", role: "CONTRACT_OWNER" }],
    },
    packageTerms: {
      contract: {
        ...deviceSetup.snapshot.contract,
        id,
        code: id,
        title: `Contract ${id}`,
      },
      parties: {
        buyer: { id: "ORG-BUYER", name: "Nova An Business JSC" },
        supplier: { id: "ORG-SUPPLIER", name: "Phú Minh Technology JSC" },
      },
      milestones: deviceSetup.snapshot.milestones,
      ruleSet: deviceSetup.snapshot.ruleSet,
      members: [
        { userId: "u-buyer", side: "BUYER", duty: "REPRESENTATIVE" },
        { userId: "u-supplier", side: "SUPPLIER", duty: "REPRESENTATIVE" },
      ],
    },
  };
}

test.before(async () => {
  contractServer = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const parsed = body ? JSON.parse(body) : {};
    let urlPath = (req.url ?? "").split("?")[0];

    if (req.method === "GET" && urlPath === "/api/v1/directory/people") {
      directoryReads++;
      const organization = new URL(
        req.url,
        "http://localhost",
      ).searchParams.get("organizationId");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          success: true,
          data: {
            items:
              organization === "ORG-SUPPLIER"
                ? [{ userId: "u-supplier", name: "Vũ Thanh Hà" }]
                : [],
          },
        }),
      );
      return;
    }

    // Whether the call came on the contract service's internal route (pair key, no token).
    const viaKey = urlPath.startsWith("/api/v1/internal/signing/contracts/");
    if (viaKey) {
      assert.equal(
        req.headers["x-signing-key"],
        process.env.SIGNING_CONTRACT_KEY,
      );
      assert.equal(req.headers.authorization, undefined);
      if (req.method === "POST")
        assert.ok(["ACTIVATE", "UNLOCK"].includes(parsed.action));
      urlPath = urlPath.replace("/internal/signing", "");
    }
    const getMatch = /^\/api\/v1\/contracts\/([^/]+)$/.exec(urlPath);
    if (req.method === "GET" && getMatch) {
      const id = decodeURIComponent(getMatch[1]);
      if (!contractStates.has(id)) {
        res.writeHead(404, { "Content-Type": "application/problem+json" });
        res.end(JSON.stringify({ status: 404, code: "CONTRACT_NOT_FOUND" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          success: true,
          data: mockContractRecord(id).contract,
        }),
      );
      return;
    }

    const pkgMatch = /^\/api\/v1\/contracts\/([^/]+)\/package$/.exec(urlPath);
    if (req.method === "GET" && pkgMatch) {
      const id = decodeURIComponent(pkgMatch[1]);
      if (!contractStates.has(id)) {
        res.writeHead(404, { "Content-Type": "application/problem+json" });
        res.end(JSON.stringify({ status: 404, code: "CONTRACT_NOT_FOUND" }));
        return;
      }
      if (!PACKAGE_STATES.has(contractStates.get(id))) {
        res.writeHead(409, { "Content-Type": "application/problem+json" });
        res.end(JSON.stringify({ status: 409, code: "CONTRACT_NOT_AGREED" }));
        return;
      }
      const packageError = contractFixtures.get(id)?.packageError;
      if (packageError) {
        res.writeHead(409, { "Content-Type": "application/problem+json" });
        res.end(JSON.stringify({ status: 409, code: packageError }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          success: true,
          data: mockContractRecord(id).packageTerms,
        }),
      );
      return;
    }

    const m = /^\/api\/v1\/contracts\/([^/]+)\/transitions$/.exec(urlPath);
    if (req.method === "POST" && m) {
      const id = decodeURIComponent(m[1]);
      const allowedKeys = new Set(["action", "version", "reason"]);
      const unknownKey = Object.keys(parsed).find((k) => !allowedKeys.has(k));
      if (unknownKey) {
        res.writeHead(400, { "Content-Type": "application/problem+json" });
        res.end(
          JSON.stringify({ status: 400, code: `UNKNOWN_FIELD:${unknownKey}` }),
        );
        return;
      }
      if (
        typeof parsed.version !== "number" ||
        !Number.isInteger(parsed.version)
      ) {
        res.writeHead(400, { "Content-Type": "application/problem+json" });
        res.end(JSON.stringify({ status: 400, code: "VERSION_REQUIRED" }));
        return;
      }
      const idempotencyKey = String(req.headers["idempotency-key"] ?? "");
      const sagaId = idempotencyKey.split(":")[0] ?? "";
      transitionRequests.push({
        id,
        action: parsed.action,
        version: parsed.version,
        bodyKeys: Object.keys(parsed).sort(),
        idempotencyKey,
        viaKey,
      });
      // The contract service refuses ACTIVATE and UNLOCK on a member's token (403
      // SIGNING_ACTION_FORBIDDEN): this stand-in does too, so a regression fails here.
      if (!viaKey && parsed.action !== "LOCK") {
        res.writeHead(403, { "Content-Type": "application/problem+json" });
        res.end(
          JSON.stringify({ status: 403, code: "SIGNING_ACTION_FORBIDDEN" }),
        );
        return;
      }

      const remainingConflicts = forcedVersionConflicts.get(id) ?? 0;
      if (remainingConflicts > 0) {
        forcedVersionConflicts.set(id, remainingConflicts - 1);
        contractVersions.set(id, (contractVersions.get(id) ?? 1) + 1);
        res.writeHead(409, { "Content-Type": "application/problem+json" });
        res.end(JSON.stringify({ status: 409, code: "VERSION_CONFLICT" }));
        return;
      }
      const expectedVersion = contractVersions.get(id) ?? 1;
      if (parsed.version !== expectedVersion) {
        res.writeHead(409, { "Content-Type": "application/problem+json" });
        res.end(JSON.stringify({ status: 409, code: "VERSION_CONFLICT" }));
        return;
      }

      const current = contractStates.get(id) ?? "DRAFT";
      if (parsed.action === "LOCK") {
        if (current !== "AGREED") {
          res.writeHead(409, { "Content-Type": "application/problem+json" });
          res.end(JSON.stringify({ status: 409, code: "CONTRACT_NOT_AGREED" }));
          return;
        }
        contractStates.set(id, "SIGNING");
        if (id === "C-AGREED-RECOVERY") {
          recoveryLockOwner = sagaId;
          if (pauseRecoveryLock) {
            pauseRecoveryLock();
            return;
          }
        }
      } else if (parsed.action === "UNLOCK") {
        if (id.startsWith("F3-BEFORE-")) {
          res.writeHead(503, { "Content-Type": "application/problem+json" });
          res.end(
            JSON.stringify({ status: 503, code: "FAKE_COMPENSATION_DISABLED" }),
          );
          return;
        }
        if (compensationTimers.has(id)) {
          const timer = compensationTimers.get(id);
          timer.compensatedAt = performance.now();
        }
        if (
          current === "SIGNING" &&
          (id !== "C-AGREED-RECOVERY" || recoveryLockOwner === sagaId)
        ) {
          contractStates.set(id, "AGREED");
        }
      } else if (parsed.action === "ACTIVATE") {
        if (id === deviceContractId && !allowDeviceActivation) {
          res.writeHead(503, { "Content-Type": "application/problem+json" });
          res.end(
            JSON.stringify({ status: 503, code: "CONTRACT_UNAVAILABLE" }),
          );
          return;
        }
        contractStates.set(id, "ACTIVE");
      } else {
        res.writeHead(400, { "Content-Type": "application/problem+json" });
        res.end(JSON.stringify({ status: 400, code: "INVALID_OPTION:action" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          success: true,
          data: mockContractRecord(id).contract,
        }),
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) =>
    contractServer.listen(0, "127.0.0.1", resolve),
  );
  contractPort = contractServer.address().port;

  simPort = 3950 + Math.floor(Math.random() * 40);
  simChild = spawn(process.execPath, ["dist/simulator/main.js"], {
    env: {
      ...process.env,
      SIGNER_PORT: String(simPort),
      SIMULATOR_PRIVATE_KEY_FILE: simulatorKeyFile,
      SIMULATOR_MODE: "sync",
    },
    stdio: "ignore",
  });
  await waitForHealth(`http://127.0.0.1:${simPort}/health`, "simulator");

  signingPort = 3910 + Math.floor(Math.random() * 40);
  signingChild = spawn(process.execPath, ["dist/main.js"], {
    env: {
      ...process.env,
      STORAGE_DRIVER: "file",
      SIGNING_DEMO_MODE: "1",
      DATA_DIR: dataDir,
      TRUST_DIR: trustDir,
      API_PORT: String(signingPort),
      CONTRACT_URL: `http://127.0.0.1:${contractPort}`,
      IDENTITY_URL: `http://127.0.0.1:${contractPort}`,
      SIGNER_URL: `http://127.0.0.1:${simPort}`,
      SIGNER_KEY_FINGERPRINT: simulatorFingerprint,
      RECONCILE_INTERVAL_MS: "500",
      VERIFICATION_FIXTURES_JSON: JSON.stringify(evidenceFixtures),
      SIGNING_VERIFY_SIMULATED_SESSIONS: "1",
    },
    stdio: "ignore",
  });
  base = `http://127.0.0.1:${signingPort}/api/v1`;
  await waitForHealth(`${base}/health`, "signing");
});

test.after(() => {
  signingChild?.kill();
  simChild?.kill();
  contractServer?.close();
  rmSync(dataDir, { recursive: true, force: true });
  rmSync(trustDir, { recursive: true, force: true });
});

test("BR-A11: upload PDF succeeds, .exe disguised as .pdf returns 415, >20MB returns 413", async () => {
  const tok = tokenFor("u-buyer");

  // 1. Valid PDF
  const pdfBytes = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n");
  const form1 = new FormData();
  form1.append("file", new Blob([pdfBytes]), "contract.pdf");
  form1.append("contractId", "C-AGREED-1");
  const res1 = await fetch(`${base}/documents`, {
    method: "POST",
    headers: { authorization: `Bearer ${tok}` },
    body: form1,
  });
  assert.equal(res1.status, 201);
  const body1 = await res1.json();
  assert.equal(
    body1.data.sha256,
    createHash("sha256").update(pdfBytes).digest("hex"),
  );

  // 2. .exe disguised as .pdf -> 415
  const exeBytes = Buffer.from("MZ\x90\x00This is an executable");
  const form2 = new FormData();
  form2.append("file", new Blob([exeBytes]), "malware.pdf");
  const res2 = await fetch(`${base}/documents`, {
    method: "POST",
    headers: { authorization: `Bearer ${tok}` },
    body: form2,
  });
  assert.equal(res2.status, 415);
  assert.equal((await res2.json()).code, "UNSUPPORTED_MEDIA_TYPE");

  // 3. Oversized (> 20MB) -> 413
  const big = Buffer.alloc(20 * 1024 * 1024 + 1024, 0x25);
  big.write("%PDF-", 0);
  const form3 = new FormData();
  form3.append("file", new Blob([big]), "huge.pdf");
  const res3 = await fetch(`${base}/documents`, {
    method: "POST",
    headers: { authorization: `Bearer ${tok}` },
    body: form3,
  });
  assert.equal(res3.status, 413);
  assert.equal((await res3.json()).code, "FILE_TOO_LARGE");
});

test("S1: contract not AGREED returns 409 CONTRACT_NOT_AGREED", async () => {
  const tok = tokenFor("u-buyer");
  const res = await fetch(`${base}/signing-sessions`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${tok}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ contractId: "C-NOT-AGREED" }),
  });
  assert.equal(res.status, 409);
  assert.equal((await res.json()).code, "CONTRACT_NOT_AGREED");
});

test("S1 restarts after TV2 locked the contract and before its reply reaches signing", async () => {
  const recoveryData = mkdtempSync(join(tmpdir(), "signing-recovery-"));
  const apiPort = String(signingPort + 100);
  const api = `http://127.0.0.1:${apiPort}/api/v1`;
  const startSigning = () =>
    spawn(process.execPath, ["dist/main.js"], {
      env: {
        ...process.env,
        STORAGE_DRIVER: "file",
        SIGNING_DEMO_MODE: "1",
        DATA_DIR: recoveryData,
        TRUST_DIR: trustDir,
        API_PORT: apiPort,
        CONTRACT_URL: `http://127.0.0.1:${contractPort}`,
        RECONCILE_INTERVAL_MS: "100",
        S1_RECOVERY_DELAY_MS: "1000",
      },
      stdio: "ignore",
    });
  const create = () =>
    fetch(`${api}/signing-sessions`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${tokenFor("u-buyer")}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ contractId: "C-AGREED-RECOVERY" }),
      signal: AbortSignal.timeout(5000),
    });
  let child = startSigning();
  async function stopSigning(signal = "SIGTERM") {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, "exit");
    child.kill(signal);
    await exited;
  }
  try {
    await waitForHealth(`${api}/health`, "recovery signing");
    const locked = new Promise((resolve) => {
      pauseRecoveryLock = resolve;
    });
    const result = create().catch((error) => error);
    await Promise.race([
      locked,
      result.then(() => assert.fail("TV2 was not locked")),
    ]);
    // Bypass graceful shutdown so only a restart can recover the locked contract.
    await stopSigning("SIGKILL");
    assert.ok((await result) instanceof Error);
    assert.equal(contractStates.get("C-AGREED-RECOVERY"), "SIGNING");
    pauseRecoveryLock = undefined;
    child = startSigning();
    await waitForHealth(`${api}/health`, "restarted recovery signing");
    await waitForSigningState(
      () => contractStates.get("C-AGREED-RECOVERY") === "AGREED",
    );
    const retried = await create();
    assert.equal(retried.status, 201, await retried.clone().text());
    const journal = JSON.parse(
      readFileSync(join(recoveryData, "records.json"), "utf8"),
    )["saga-log"];
    const recovered = journal.find(
      (row) => row.step === "S1_RECOVERY" && row.status === "COMPENSATED",
    );
    assert.ok(recovered);
    assert.equal(recovered.token, undefined);
  } finally {
    pauseRecoveryLock = undefined;
    await stopSigning();
    rmSync(recoveryData, { recursive: true, force: true });
  }
});

test("read endpoints reject missing records and malformed public hashes", async () => {
  const authorization = `Bearer ${tokenFor("u-buyer")}`;
  for (const [path, code] of [
    ["/documents/missing", "DOCUMENT_NOT_FOUND"],
    ["/documents/missing/content", "DOCUMENT_NOT_FOUND"],
    ["/signing-sessions/missing", "SIGNING_NOT_FOUND"],
    ["/verifications/missing", "VERIFICATION_NOT_FOUND"],
  ]) {
    const response = await fetch(`${base}${path}`, {
      headers: { authorization },
    });
    assert.equal(response.status, 404);
    assert.equal((await response.json()).code, code);
  }
  const response = await fetch(`${base}/public/verify?hash=not-a-hash`);
  assert.equal(response.status, 400);
  assert.equal((await response.json()).code, "INVALID_HASH");
});

test("F3 / S1: 20 requests with unavailable compensation and 20 with successful compensation", async (context) => {
  // Spawn an isolated instance with SIMULATE_S1_FAIL_STEP=3
  const failPort = 3980 + Math.floor(Math.random() * 19);
  const failData = mkdtempSync(join(tmpdir(), "signing-f3-"));
  const failChild = spawn(process.execPath, ["dist/main.js"], {
    env: {
      ...process.env,
      STORAGE_DRIVER: "file",
      SIGNING_DEMO_MODE: "1",
      DATA_DIR: failData,
      TRUST_DIR: trustDir,
      API_PORT: String(failPort),
      CONTRACT_URL: `http://127.0.0.1:${contractPort}`,
      SIMULATE_S1_FAIL_STEP: "3",
    },
    stdio: "ignore",
  });
  try {
    await waitForHealth(`http://127.0.0.1:${failPort}/api/v1/health`, "f3");
    const tok = tokenFor("u-buyer");
    const timings = [];
    for (const phase of ["BEFORE", "AFTER"]) {
      for (let index = 0; index < 20; index++) {
        const contractId = `F3-${phase}-${index}`;
        contractStates.set(contractId, "AGREED");
        const timer = { startedAt: performance.now(), compensatedAt: null };
        compensationTimers.set(contractId, timer);
        const res = await fetch(
          `http://127.0.0.1:${failPort}/api/v1/signing-sessions`,
          {
            method: "POST",
            headers: {
              authorization: `Bearer ${tok}`,
              "content-type": "application/json",
            },
            body: JSON.stringify({ contractId }),
          },
        );
        assert.equal(res.status, 503);
        const stuck = phase === "BEFORE";
        assert.equal(
          (await res.json()).code,
          stuck ? "SAGA_COMPENSATION_PENDING" : "SAGA_COMPENSATED",
        );
        assert.equal(
          contractStates.get(contractId),
          stuck ? "SIGNING" : "AGREED",
        );
        if (!stuck) {
          assert.ok(timer.compensatedAt !== null);
          timings.push(timer.compensatedAt - timer.startedAt);
        }
      }
    }
    const records = JSON.parse(
      readFileSync(join(failData, "records.json"), "utf8"),
    );
    assert.equal(records.documents.length, 40);
    assert.ok(
      records.documents.every(({ cancelled, frozen }) => cancelled && !frozen),
    );
    timings.sort((a, b) => a - b);
    context.diagnostic(
      `F3: stuck BEFORE 20/20, AFTER 0/20. Request to confirmed compensation p50=${timings[9].toFixed(1)}ms p95=${timings[18].toFixed(1)}ms`,
    );
  } finally {
    failChild.kill();
    rmSync(failData, { recursive: true, force: true });
  }
});

test("BR-A09, BR-A10, Idempotency-Key, S2 activation, verifications, and public verify", async () => {
  const buyerTok = tokenFor("u-buyer", "CONTRACT_OWNER", "ORG-BUYER");
  const supplierTok = tokenFor("u-supplier", "SUPPLIER", "ORG-SUPPLIER");
  const outsiderTok = tokenFor("u-outsider", "LEGAL_REVIEWER", "ORG-BUYER");

  // Upload document
  const pdfBytes = Buffer.from("%PDF-1.4\n% Signed Contract\n%%EOF\n");
  const form = new FormData();
  form.append("file", new Blob([pdfBytes]), "deal.pdf");
  const docRes = await fetch(`${base}/documents`, {
    method: "POST",
    headers: { authorization: `Bearer ${buyerTok}` },
    body: form,
  });
  assert.equal(docRes.status, 201);
  const doc = (await docRes.json()).data;

  // Start signing session (S1)
  const sessRes = await fetch(`${base}/signing-sessions`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${buyerTok}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      contractId: "C-AGREED-1",
      documentId: doc.id,
      signers: [
        { stepNo: 1, signerUserId: "u-buyer", party: "BUYER" },
        { stepNo: 2, signerUserId: "u-supplier", party: "SUPPLIER" },
      ],
    }),
  });
  assert.equal(sessRes.status, 201);
  const session = (await sessRes.json()).data;
  assert.equal(session.createdByUserId, "u-buyer");
  const queued = JSON.parse(
    readFileSync(join(dataDir, "records.json"), "utf8"),
  ).outbox;
  const firstTurn = queued.find(
    ({ event }) =>
      event.type === "signing.step_ready" &&
      event.data.sessionId === session.id,
  );
  assert.deepEqual(firstTurn.event.data, {
    sessionId: session.id,
    step: 1,
    signerId: "u-buyer",
    recipientIds: ["u-buyer"],
  });
  const metadata = await signingRequest(`/documents/${doc.id}`, buyerTok);
  assert.equal(metadata.status, 200);
  assert.equal((await metadata.json()).data.sha256, doc.sha256);
  const fetched = await signingRequest(
    `/signing-sessions/${session.id}`,
    supplierTok,
  );
  assert.equal(fetched.status, 200);
  assert.equal((await fetched.json()).data.id, session.id);
  const forbiddenList = await fetch(`${base}/signing-sessions`, {
    headers: {
      authorization: `Bearer ${tokenFor("u-no-signing", "SYSTEM_ADMIN")}`,
    },
  });
  assert.equal(forbiddenList.status, 403);
  assert.equal((await forbiddenList.json()).code, "PERMISSION_DENIED");
  const creatorRejection = await signingRequest(
    `/signing-sessions/${session.id}/steps/1/reject`,
    buyerTok,
    "POST",
    { reason: "Should be blocked" },
    "creator-reject",
  );
  assert.equal(creatorRejection.status, 403);
  assert.equal(
    (await creatorRejection.json()).code,
    "SIGNING_REJECTION_NOT_ALLOWED",
  );
  assert.equal(contractStates.get("C-AGREED-1"), "SIGNING");
  const supplierDirectoryReads = directoryReads;
  assert.equal(
    session.steps.find(({ signerUserId }) => signerUserId === "u-supplier")
      .signerName,
    "Vũ Thanh Hà",
  );
  const supplierSession = await signingRequest(
    `/signing-sessions/${session.id}`,
    supplierTok,
  );
  assert.equal(supplierSession.status, 200);
  assert.equal(
    (await supplierSession.json()).data.steps.find(
      ({ signerUserId }) => signerUserId === "u-supplier",
    ).signerName,
    "Vũ Thanh Hà",
  );
  assert.equal(directoryReads, supplierDirectoryReads);
  const supplierDocument = await fetch(`${base}/documents/${doc.id}/content`, {
    headers: { authorization: `Bearer ${supplierTok}` },
  });
  if (can("SUPPLIER", "documents:download")) {
    assert.equal(supplierDocument.status, 200);
    assert.deepEqual(
      Buffer.from(await supplierDocument.arrayBuffer()),
      pdfBytes,
    );
  } else {
    assert.equal(supplierDocument.status, 403);
    assert.equal((await supplierDocument.json()).code, "PERMISSION_DENIED");
  }
  const assignedReader = tokenFor(
    "u-supplier",
    "CONTRACT_OWNER",
    "ORG-SUPPLIER",
  );
  const assignedDocument = await signingRequest(
    `/documents/${doc.id}/content`,
    assignedReader,
  );
  assert.equal(assignedDocument.status, 200);
  assert.deepEqual(Buffer.from(await assignedDocument.arrayBuffer()), pdfBytes);
  const foreignDocument = await fetch(`${base}/documents/${doc.id}/content`, {
    headers: {
      authorization: `Bearer ${tokenFor("u-foreign-supplier", "CONTRACT_OWNER", "ORG-OTHER")}`,
    },
  });
  assert.equal(foreignDocument.status, 403);
  assert.equal((await foreignDocument.json()).code, "DOCUMENT_ACCESS_DENIED");
  for (const token of [buyerTok, supplierTok]) {
    const response = await fetch(`${base}/signing-sessions`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(response.status, 200);
    const rows = (await response.json()).data;
    assert.ok(rows.some((row) => row.id === session.id));
    assert.equal(rows.find((row) => row.id === session.id).steps, undefined);
  }
  const foreign = await fetch(`${base}/signing-sessions`, {
    headers: {
      authorization: `Bearer ${tokenFor("u-foreign", "CONTRACT_OWNER", "ORG-FOREIGN")}`,
    },
  });
  assert.deepEqual((await foreign.json()).data, []);

  // 1. Outsider -> 403 NOT_ASSIGNED_SIGNER
  const r403 = await fetch(
    `${base}/signing-sessions/${session.id}/steps/1/sign`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${outsiderTok}`,
        "content-type": "application/json",
        "idempotency-key": "key-outsider-001",
      },
      body: JSON.stringify({ method: "VNPT_SMARTCA" }),
    },
  );
  assert.equal(r403.status, 403);
  assert.equal((await r403.json()).code, "NOT_ASSIGNED_SIGNER");

  // 2. Supplier signs before Buyer -> 409 NOT_YOUR_TURN
  const rTurn = await fetch(
    `${base}/signing-sessions/${session.id}/steps/2/sign`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${supplierTok}`,
        "content-type": "application/json",
        "idempotency-key": "key-supplier-early",
      },
      body: JSON.stringify({ method: "VNPT_SMARTCA" }),
    },
  );
  assert.equal(rTurn.status, 409);
  assert.equal((await rTurn.json()).code, "NOT_YOUR_TURN");

  // 3. Buyer requests step 1, then confirms on the device.
  const rSign1 = await fetch(
    `${base}/signing-sessions/${session.id}/steps/1/sign`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${buyerTok}`,
        "content-type": "application/json",
        "idempotency-key": "key-buyer-step1",
      },
      body: JSON.stringify({ method: "VNPT_SMARTCA" }),
    },
  );
  assert.equal(rSign1.status, 202);
  await approveAndWait(`/signing-sessions/${session.id}/steps/1`, buyerTok);
  const nextTurn = JSON.parse(
    readFileSync(join(dataDir, "records.json"), "utf8"),
  ).outbox.find(
    ({ event }) =>
      event.type === "signing.step_ready" &&
      event.data.sessionId === session.id &&
      event.data.step === 2,
  )?.event;
  assert.ok(nextTurn);
  assert.equal(nextTurn.version, 1);
  assert.equal(nextTurn.data.signerId, "u-supplier");
  assert.deepEqual(nextTurn.data.recipientIds, ["u-supplier"]);

  // 4. Replay same Idempotency-Key -> replayed 202
  const rReplay = await fetch(
    `${base}/signing-sessions/${session.id}/steps/1/sign`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${buyerTok}`,
        "content-type": "application/json",
        "idempotency-key": "key-buyer-step1",
      },
      body: JSON.stringify({ method: "VNPT_SMARTCA" }),
    },
  );
  assert.equal(rReplay.status, 202);
  assert.equal(rReplay.headers.get("idempotent-replayed"), "true");

  // 5. Buyer signs step 1 again with different key -> 409 ALREADY_SIGNED
  const rAgain = await fetch(
    `${base}/signing-sessions/${session.id}/steps/1/sign`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${buyerTok}`,
        "content-type": "application/json",
        "idempotency-key": "key-buyer-step1-dup",
      },
      body: JSON.stringify({ method: "VNPT_SMARTCA" }),
    },
  );
  assert.equal(rAgain.status, 409);
  assert.equal((await rAgain.json()).code, "ALREADY_SIGNED");

  // 6. Supplier confirms step 2 and the contract becomes ACTIVE.
  const rSign2 = await fetch(
    `${base}/signing-sessions/${session.id}/steps/2/sign`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${supplierTok}`,
        "content-type": "application/json",
        "idempotency-key": "key-supplier-step2",
      },
      body: JSON.stringify({ method: "USB_TOKEN" }),
    },
  );
  assert.equal(rSign2.status, 202);
  await approveAndWait(`/signing-sessions/${session.id}/steps/2`, supplierTok);
  assert.equal(contractStates.get("C-AGREED-1"), "ACTIVE");

  const outboxRows = JSON.parse(
    readFileSync(join(dataDir, "records.json"), "utf8"),
  ).outbox;
  const activations = outboxRows.filter(
    (row) =>
      row.event?.type === "contract.activated" &&
      row.event.subject.id === session.contractId,
  );
  assert.equal(activations.length, 1);
  assert.equal(activations[0].event.version, 1);
  assert.equal(
    activations[0].event.data.package.schema,
    "SCW_CONTRACT_PACKAGE_V1",
  );
  assert.deepEqual(activations[0].event.data.recipientIds, [
    "u-buyer",
    "u-supplier",
  ]);

  // 7. Public verify (no auth) -> VALID for sealed hash, UNKNOWN for random hash
  const pubValid = await fetch(`${base}/public/verify?hash=${doc.sha256}`);
  assert.equal(pubValid.status, 200);
  assert.equal((await pubValid.json()).data.status, "VALID");

  const pubUnknown = await fetch(
    `${base}/public/verify?hash=${"0".repeat(64)}`,
  );
  assert.equal(pubUnknown.status, 200);
  assert.equal((await pubUnknown.json()).data.status, "UNKNOWN");

  // 8. Verifications: 422 NOTHING_TO_VERIFY, 202 VERIFYING -> VERIFIED
  const v422 = await fetch(`${base}/verifications`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${buyerTok}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({}),
  });
  assert.equal(v422.status, 422);
  assert.equal((await v422.json()).code, "NOTHING_TO_VERIFY");

  const v202 = await fetch(`${base}/verifications`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${buyerTok}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ documentId: doc.id, signingSessionId: session.id }),
  });
  assert.equal(v202.status, 202);
  const vId = (await v202.json()).data.id;
  // The job runs in the background; poll instead of a fixed pause so a slow runner still passes.
  const vData = await waitForSigningState(async () => {
    const vGet = await fetch(`${base}/verifications/${vId}`, {
      headers: { authorization: `Bearer ${buyerTok}` },
    });
    assert.equal(vGet.status, 200);
    const { data } = await vGet.json();
    return data.status !== "VERIFYING" && data;
  });
  assert.equal(vData.status, "VERIFIED");
  assert.equal(vData.evidence.contentIntact, true);

  const byDocumentId = await signingRequest(
    "/verifications",
    supplierTok,
    "POST",
    {
      documentId: doc.id,
      kind: "SIGNATURE",
    },
  );
  assert.equal(byDocumentId.status, 202);
  const { data: requested } = await byDocumentId.json();
  assert.equal(requested.signingSessionId, session.id);
  const verified = await waitForSigningState(async () => {
    const { data } = await (
      await signingRequest(`/verifications/${requested.id}`, supplierTok)
    ).json();
    return data.status !== "VERIFYING" && data;
  });
  assert.equal(verified.status, "VERIFIED");
  assert.equal(verified.evidence.signatures.length, 2);
  assert.ok(verified.evidence.signatures.every((step) => step.cryptoValid));
  assert.equal(verified.evidence.revocationChecked, true);
  assert.equal(verified.evidence.timestampVerified, true);

  const certificate = await signingRequest(
    "/verifications",
    assignedReader,
    "POST",
    {
      documentId: doc.id,
      kind: "CERTIFICATE",
    },
  );
  assert.equal(certificate.status, 202);
  const { data: certificateJob } = await certificate.json();
  const certificateEvidence = await waitForSigningState(async () => {
    const { data } = await (
      await signingRequest(
        `/verifications/${certificateJob.id}`,
        assignedReader,
      )
    ).json();
    return data.status !== "VERIFYING" && data;
  });
  assert.equal(certificateEvidence.status, "VERIFIED");
  assert.equal(certificateEvidence.evidence.certificateStatus, "VALID");
  assert.equal(certificateEvidence.evidence.mode, "SIMULATED");
  assert.equal(certificateEvidence.evidence.timestampVerified, true);
  assert.ok(
    Number.isFinite(Date.parse(certificateEvidence.evidence.timestampAt)),
  );

  // 9. BR-A10: 1-byte tamper on disk causes GET /documents/:id/content -> 409 DOCUMENT_CHANGED
  const fileOnDisk = join(dataDir, "uploads", doc.id);
  const original = readFileSync(fileOnDisk);
  writeFileSync(fileOnDisk, Buffer.concat([original, Buffer.from("X")]));
  const tampered = await fetch(`${base}/documents/${doc.id}/content`, {
    headers: { authorization: `Bearer ${buyerTok}` },
  });
  assert.equal(tampered.status, 409);
  assert.equal((await tampered.json()).code, "DOCUMENT_CHANGED");
  const publicTampered = await fetch(
    `${base}/public/verify?hash=${doc.sha256}`,
  );
  assert.equal((await publicTampered.json()).data.status, "INVALID");
  writeFileSync(fileOnDisk, original);
  const duplicateForm = new FormData();
  duplicateForm.append("file", new Blob([original]), "same.pdf");
  const duplicate = await fetch(`${base}/documents`, {
    method: "POST",
    headers: { authorization: `Bearer ${buyerTok}` },
    body: duplicateForm,
  });
  const twin = (await duplicate.json()).data;
  assert.equal(twin.sha256, doc.sha256);
  const created = await signingRequest("/signing-sessions", buyerTok, "POST", {
    contractId: "C-AGREED-DUPLICATE",
    documentId: twin.id,
  });
  assert.equal(created.status, 201);
  const duplicateSession = (await created.json()).data;
  const signed = await signingRequest(
    `/signing-sessions/${duplicateSession.id}/steps/1/sign`,
    buyerTok,
    "POST",
    { method: "VNPT_SMARTCA" },
    "sign-duplicate-content",
  );
  assert.equal(signed.status, 202);
  await approveAndWait(
    `/signing-sessions/${duplicateSession.id}/steps/1`,
    buyerTok,
  );
  const ambiguous = await fetch(`${base}/public/verify?hash=${doc.sha256}`);
  assert.deepEqual((await ambiguous.json()).data, {
    status: "VALID",
    level: "SIMULATED",
    sha256: doc.sha256,
    multipleMatches: true,
  });
  writeFileSync(fileOnDisk, Buffer.concat([original, Buffer.from("X")]));
  const validCopy = await fetch(`${base}/public/verify?hash=${doc.sha256}`);
  assert.equal((await validCopy.json()).data.documentId, twin.id);
});

test("provider outage returns 202 and reconciliation completes after restart", async () => {
  const tok = tokenFor("u-buyer");
  const sessionResponse = await fetch(`${base}/signing-sessions`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${tok}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ contractId: "C-AGREED-SIM" }),
  });
  assert.equal(sessionResponse.status, 201);
  const session = (await sessionResponse.json()).data;
  const stopped = new Promise((resolve) => simChild.once("exit", resolve));
  simChild.kill();
  await stopped;
  const started = Date.now();
  const response = await fetch(
    `${base}/signing-sessions/${session.id}/steps/1/sign`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${tok}`,
        "content-type": "application/json",
        "idempotency-key": "outage-step",
      },
      body: JSON.stringify({ method: "USB_TOKEN" }),
    },
  );
  assert.equal(response.status, 202);
  assert.equal((await response.json()).data.status, "PENDING_PROVIDER");
  assert.ok(Date.now() - started < 5000);
  simChild = spawn(process.execPath, ["dist/simulator/main.js"], {
    env: {
      ...process.env,
      SIGNER_PORT: String(simPort),
      SIMULATOR_PRIVATE_KEY_FILE: simulatorKeyFile,
      SIMULATOR_MODE: "sync",
    },
    stdio: "ignore",
  });
  await waitForHealth(
    `http://127.0.0.1:${simPort}/health`,
    "restarted simulator",
  );
  await approveAndWait(`/signing-sessions/${session.id}/steps/1`, tok);
});

test("a simulator slower than the three-second timeout returns 202", async () => {
  const contractId = "C-AGREED-SLOW";
  contractStates.set(contractId, "AGREED");
  const token = tokenFor("u-buyer");
  const creation = await signingRequest("/signing-sessions", token, "POST", {
    contractId,
  });
  assert.equal(creation.status, 201);
  const session = (await creation.json()).data;
  async function restartSimulator(delay) {
    const stopped = once(simChild, "exit");
    simChild.kill();
    await stopped;
    simChild = spawn(process.execPath, ["dist/simulator/main.js"], {
      env: {
        ...process.env,
        SIGNER_PORT: String(simPort),
        SIMULATOR_PRIVATE_KEY_FILE: simulatorKeyFile,
        SIMULATOR_MODE: "sync",
        SIMULATOR_DELAY_MS: String(delay),
      },
      stdio: "ignore",
    });
    await waitForHealth(`http://127.0.0.1:${simPort}/health`, "simulator");
  }
  await restartSimulator(5000);
  try {
    const started = performance.now();
    const result = await signingRequest(
      `/signing-sessions/${session.id}/steps/1/sign`,
      token,
      "POST",
      { method: "USB_TOKEN" },
      "slow-provider-step",
    );
    assert.equal(result.status, 202);
    assert.equal((await result.json()).data.status, "PENDING_PROVIDER");
    assert.ok(performance.now() - started >= 2700);
  } finally {
    await restartSimulator(0);
  }
});

async function signingRequest(path, token, method = "GET", body, key) {
  return fetch(base + path, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body && !(body instanceof FormData)
        ? { "content-type": "application/json" }
        : {}),
      ...(key ? { "idempotency-key": key } : {}),
    },
    body:
      body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
  });
}

async function approveAndWait(stepPath, token) {
  const challengePath = stepPath + "/challenge";
  const challenge = await waitForSigningState(async () => {
    const { data } = await (await signingRequest(challengePath, token)).json();
    return data?.status === "PENDING" && data;
  });
  const approved = await signingRequest(challengePath, token, "POST", {
    transactionId: challenge.transactionId,
    decision: "APPROVE",
    code: challenge.confirmationMode === "TOKEN_PIN" ? "1234" : challenge.code,
  });
  assert.equal(approved.status, 201, await approved.clone().text());
  const [sessionPath, stepNo] = stepPath.split("/steps/");
  await waitForSigningState(async () => {
    const { data } = await (await signingRequest(sessionPath, token)).json();
    return (
      data.steps.find((step) => step.stepNo === Number(stepNo))?.status ===
        "SIGNED" &&
      (data.steps.some((step) => step.stepNo > Number(stepNo)) ||
        data.status === "COMPLETED")
    );
  });
}

async function requestAndApprove(stepPath, token, key) {
  const requested = await signingRequest(
    stepPath + "/sign",
    token,
    "POST",
    { method: "USB_TOKEN" },
    key,
  );
  assert.equal(requested.status, 202, await requested.clone().text());
  await approveAndWait(stepPath, token);
}

async function waitForSigningState(read) {
  for (let index = 0; index < 40; index++) {
    const value = await read();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail("Expected signing state was not reached");
}

test("corrects a declined session with a revised PDF, retains participants and positions, and starts at step one", async () => {
  const contractId = "C-AGREED-CORRECT";
  const buyer = tokenFor("u-buyer");
  const supplier = tokenFor("u-supplier", "SUPPLIER", "ORG-SUPPLIER");
  const pdf = readFileSync(
    new URL("./fixtures/FAKE-C-004.pdf", import.meta.url),
  );
  async function upload(bytes) {
    const form = new FormData();
    form.append(
      "file",
      new Blob([bytes], { type: "application/pdf" }),
      "contract.pdf",
    );
    form.append("contractId", contractId);
    const response = await signingRequest("/documents", buyer, "POST", form);
    assert.equal(response.status, 201, await response.clone().text());
    return (await response.json()).data;
  }
  const original = await upload(pdf);
  const corrected = await upload(
    Buffer.concat([pdf, Buffer.from("\n% corrected terms\n")]),
  );
  const positions = [
    {
      signerUserId: "u-buyer",
      page: 1,
      x: 0.1,
      y: 0.7,
      width: 0.2,
      height: 0.06,
    },
    {
      signerUserId: "u-supplier",
      page: 1,
      x: 0.5,
      y: 0.7,
      width: 0.2,
      height: 0.06,
    },
  ];
  assert.equal(
    (
      await signingRequest(
        `/documents/${original.id}/signature-positions`,
        buyer,
        "PUT",
        { positions },
      )
    ).status,
    200,
  );
  const created = await signingRequest("/signing-sessions", buyer, "POST", {
    contractId,
    documentId: original.id,
    signers: [
      {
        stepNo: 1,
        signerUserId: "u-buyer",
        party: "BUYER",
        organizationId: "ORG-BUYER",
      },
      {
        stepNo: 2,
        signerUserId: "u-supplier",
        party: "SUPPLIER",
        organizationId: "ORG-SUPPLIER",
      },
    ],
  });
  assert.equal(created.status, 201, await created.clone().text());
  const { data: old } = await created.json();
  const oldPath = `/signing-sessions/${old.id}`;
  assert.equal(
    (
      await signingRequest(
        oldPath + "/correct",
        buyer,
        "POST",
        { documentId: corrected.id },
        "correct-too-early",
      )
    ).status,
    409,
  );
  await requestAndApprove(oldPath + "/steps/1", buyer, "before-correction");
  const stepPath = oldPath + "/steps/2";
  const pending = await signingRequest(
    stepPath + "/sign",
    supplier,
    "POST",
    { method: "VNPT_SMARTCA", deviceApproval: true },
    "device-before-decline",
  );
  assert.equal(pending.status, 202);

  const declined = await signingRequest(
    stepPath + "/reject",
    supplier,
    "POST",
    { reason: "Please update terms" },
    "decline-before-correction",
  );
  assert.equal(declined.status, 201);
  assert.equal((await declined.json()).data.status, "CHANGES_REQUIRED");

  const signAgain = await signingRequest(
    stepPath + "/sign",
    supplier,
    "POST",
    { method: "USB_TOKEN" },
    "sign-declined-version",
  );
  assert.equal(signAgain.status, 409);
  assert.equal((await signAgain.json()).code, "SIGNING_CHANGES_REQUIRED");
  const declineAgain = await signingRequest(
    stepPath + "/reject",
    supplier,
    "POST",
    { reason: "Repeat decline" },
    "reject-declined-version",
  );
  assert.equal(declineAgain.status, 409);
  assert.equal(
    (await signingRequest(stepPath + "/challenge", supplier)).status,
    404,
  );

  const verify = await signingRequest("/verifications", buyer, "POST", {
    documentId: original.id,
    kind: "SIGNATURE",
  });
  assert.equal(verify.status, 202);
  const { data: job } = await verify.json();
  const verification = await waitForSigningState(async () => {
    const { data } = await (
      await signingRequest("/verifications/" + job.id, buyer)
    ).json();
    return data.status !== "VERIFYING" && data;
  });
  assert.equal(verification.status, "REJECTED");
  assert.equal(verification.reason, "SIGNING_SIGNATURES_VOID");
  assert.deepEqual(verification.evidence.signatures, []);

  const samePdf = await upload(pdf);
  const unchanged = await signingRequest(
    oldPath + "/correct",
    buyer,
    "POST",
    { documentId: samePdf.id },
    "owner-correction-unchanged",
  );
  assert.equal(unchanged.status, 409);
  assert.equal((await unchanged.json()).code, "REPLACEMENT_DOCUMENT_UNCHANGED");
  assert.equal(
    (
      await signingRequest(
        oldPath + "/correct",
        supplier,
        "POST",
        { documentId: corrected.id },
        "supplier-correction",
      )
    ).status,
    403,
  );
  const replacement = await signingRequest(
    oldPath + "/correct",
    buyer,
    "POST",
    { documentId: corrected.id },
    "owner-correction",
  );
  assert.equal(replacement.status, 201, await replacement.clone().text());
  const { data: current } = await replacement.json();
  assert.notEqual(current.id, old.id);
  assert.equal(current.previousSessionId, old.id);
  assert.equal(current.status, "IN_PROGRESS");
  assert.equal(current.documentSha256, corrected.sha256);
  assert.deepEqual(current.signaturePositions, positions);
  assert.deepEqual(
    current.steps.map((step) => step.signerUserId),
    ["u-buyer", "u-supplier"],
  );
  assert.deepEqual(
    current.steps.map((step) => step.status),
    ["CURRENT", "WAITING"],
  );
  assert.ok(
    current.steps.every((step) => step.proof === null && !step.lastRejection),
  );
  const { data: archive } = await (
    await signingRequest(oldPath, supplier)
  ).json();
  assert.equal(archive.supersededBySessionId, current.id);
  assert.equal(archive.status, "CANCELLED");
  assert.equal(archive.steps[0].status, "SIGNED");
  assert.equal(archive.steps[1].lastRejection.reason, "Please update terms");
  assert.equal(
    (
      await signingRequest(
        oldPath + "/steps/2/sign",
        supplier,
        "POST",
        { method: "USB_TOKEN" },
        "sign-archived-version",
      )
    ).status,
    409,
  );
  const retried = await signingRequest(
    oldPath + "/correct",
    buyer,
    "POST",
    { documentId: corrected.id },
    "owner-correction-retry",
  );
  assert.equal((await retried.json()).data.id, current.id);
  assert.equal(contractStates.get(contractId), "SIGNING");
  const newPath = `/signing-sessions/${current.id}`;
  await requestAndApprove(newPath + "/steps/1", buyer, "corrected-buyer");
  await requestAndApprove(newPath + "/steps/2", supplier, "corrected-supplier");
  assert.equal(contractStates.get(contractId), "ACTIVE");
});

test("local signing enforces the simulated confirmation for each digital method", async (t) => {
  const localDataDir = mkdtempSync(join(tmpdir(), "signing-device-test-"));
  const previousBase = base;
  const localPort = signingPort + 100;
  const local = spawn(process.execPath, ["dist/main.js"], {
    env: {
      ...process.env,
      STORAGE_DRIVER: "file",
      SIGNING_DEMO_MODE: "1",
      DATA_DIR: localDataDir,
      TRUST_DIR: join(localDataDir, "trust"),
      API_PORT: String(localPort),
      CONTRACT_URL: `http://127.0.0.1:${contractPort}`,
      SIGNER_URL: "",
      RECONCILE_INTERVAL_MS: "200",
    },
    stdio: "ignore",
  });
  t.after(async () => {
    base = previousBase;
    if (local.exitCode === null && local.signalCode === null) {
      const closed = once(local, "close");
      local.kill();
      await closed;
    }
    rmSync(localDataDir, { recursive: true, force: true });
  });
  base = `http://127.0.0.1:${localPort}/api/v1`;
  await waitForHealth(`${base}/health`, "local signing");
  const buyer = tokenFor("u-buyer");

  for (const method of ["USB_TOKEN", "VNPT_SMARTCA", "VIETTEL_MYSIGN"]) {
    await t.test(method, async () => {
      const contractId = `C-DEVICE-${method}`;
      contractStates.set(contractId, "AGREED");
      contractFixtures.set(contractId, {
        signers: [{ party: "BUYER", userId: "u-buyer" }],
        members: [
          { userId: "u-buyer", party: "BUYER", role: "CONTRACT_OWNER" },
        ],
      });
      const generated = await signingRequest(
        `/signing-sessions/contracts/${contractId}/document`,
        buyer,
        "POST",
      );
      assert.equal(generated.status, 201, await generated.clone().text());
      const document = (await generated.json()).data;
      const created = await signingRequest("/signing-sessions", buyer, "POST", {
        contractId,
        documentId: document.id,
      });
      assert.equal(created.status, 201, await created.clone().text());
      const { id } = (await created.json()).data;
      const path = `/signing-sessions/${id}`;
      const challengePath = `${path}/steps/1/challenge`;
      const requestConfirmation = (key, deviceApproval) =>
        signingRequest(
          `${path}/steps/1/sign`,
          buyer,
          "POST",
          { method, deviceApproval },
          key,
        );
      const requested = await requestConfirmation(`${method}-sign`);
      assert.equal(requested.status, 202);
      const duplicate = await requestConfirmation(`${method}-duplicate`, false);
      assert.equal(
        (await duplicate.json()).data.requestId,
        (await requested.json()).data.requestId,
      );

      let challenge = (
        await (await signingRequest(challengePath, buyer)).json()
      ).data;
      assert.equal(challenge.method, method);
      const modes = {
        USB_TOKEN: "TOKEN_PIN",
        VNPT_SMARTCA: "APP_APPROVAL",
        VIETTEL_MYSIGN: "MESSAGE_OTP",
      };
      assert.equal(challenge.confirmationMode, modes[method]);
      if (method === "VIETTEL_MYSIGN") assert.match(challenge.code, /^\d{4}$/);
      else assert.equal(challenge.code, undefined);
      assert.ok(Date.parse(challenge.expiresAt) > Date.now());
      const statusResponse = await signingRequest(
        `${challengePath}?view=status`,
        buyer,
      );
      assert.equal(statusResponse.headers.get("cache-control"), "no-store");
      const { data: statusOnly } = await statusResponse.json();
      assert.equal(statusOnly.transactionId, challenge.transactionId);
      assert.equal(statusOnly.status, "PENDING");
      assert.equal(statusOnly.code, undefined);
      const wrongCode = challenge.code === "1111" ? "2222" : "1111";
      const submit = (approval) =>
        signingRequest(challengePath, buyer, "POST", {
          transactionId: challenge.transactionId,
          ...approval,
        });
      if (method === "VNPT_SMARTCA") {
        assert.equal((await submit({})).status, 409);
        assert.equal((await submit({ decision: "REJECT" })).status, 201);
        assert.equal(
          (await (await signingRequest(challengePath, buyer)).json()).data
            .status,
          "REJECTED",
        );
      } else {
        const invalid = await submit({ code: wrongCode });
        assert.equal(invalid.status, 422);
        assert.equal((await invalid.json()).code, "DEVICE_CODE_INVALID");
      }
      assert.equal(
        (await (await signingRequest(path, buyer)).json()).data.steps[0].status,
        "CURRENT",
      );

      if (method === "USB_TOKEN") {
        for (let attempt = 1; attempt < 5; attempt++) {
          const response = await submit({ code: wrongCode });
          assert.equal(response.status, 422);
        }
        const blocked = (
          await (await signingRequest(challengePath, buyer)).json()
        ).data;
        assert.equal(blocked.status, "REJECTED");
        assert.equal(blocked.code, undefined);
      }
      if (method !== "VIETTEL_MYSIGN") {
        const previousTransactionId = challenge.transactionId;
        const retried = await requestConfirmation(`${method}-retry`, false);
        assert.equal(retried.status, 202);
        const retry = (await retried.json()).data.requestId;
        assert.notEqual(retry, previousTransactionId);
        challenge = (await (await signingRequest(challengePath, buyer)).json())
          .data;
        assert.equal(challenge.transactionId, retry);
        assert.equal(
          (
            await submit({
              transactionId: previousTransactionId,
              decision: "APPROVE",
              code: method === "USB_TOKEN" ? "1234" : undefined,
            })
          ).status,
          409,
        );
      }

      const approved = await submit({
        decision: "APPROVE",
        code: method === "USB_TOKEN" ? "1234" : challenge.code,
      });
      assert.equal(approved.status, 201);
      const step = await waitForSigningState(async () => {
        const session = (await (await signingRequest(path, buyer)).json()).data;
        return session.steps[0].status === "SIGNED" && session.steps[0];
      });
      assert.equal(step.method, method);
      assert.equal(step.proof.provider, "LOCAL_ED25519");
    });
  }
});

test("prepare PDF and signature positions, confirm on a device, then retry S2 activation", async () => {
  const buyer = tokenFor("u-buyer");
  const outsider = tokenFor("u-outsider", "SUPPLIER", "ORG-OUTSIDER");
  const path = `/signing-sessions/contracts/${deviceContractId}`;
  const setup = await signingRequest(path + "/setup", buyer);
  assert.equal(setup.status, 200);
  assert.equal((await setup.json()).data.signers[0].signerUserId, "u-buyer");
  for (const [suffix, method] of [
    ["/setup", "GET"],
    ["/document", "POST"],
  ]) {
    const missing = await signingRequest(
      "/signing-sessions/contracts/missing" + suffix,
      buyer,
      method,
    );
    assert.equal(missing.status, 404);
    assert.equal((await missing.json()).code, "CONTRACT_NOT_FOUND");
  }
  const generation = await signingRequest(path + "/document", buyer, "POST");
  assert.equal(generation.status, 201, await generation.clone().text());
  const document = (await generation.json()).data;
  assert.ok(document.size > 1024);
  const positionsPath = `/documents/${document.id}/signature-positions`;
  const position = {
    signerUserId: "u-buyer",
    page: 1,
    x: 0.1,
    y: 0.8,
    width: 0.25,
    height: 0.08,
  };
  assert.equal(
    (
      await signingRequest(positionsPath, outsider, "PUT", {
        positions: [position],
      })
    ).status,
    403,
  );
  const badPage = await signingRequest(positionsPath, buyer, "PUT", {
    positions: [{ ...position, page: 20 }],
  });
  assert.equal((await badPage.json()).code, "INVALID_SIGNATURE_POSITIONS");
  const saved = await signingRequest(positionsPath, buyer, "PUT", {
    positions: [position],
  });
  assert.deepEqual((await saved.json()).data.signaturePositions, [position]);
  const creation = await signingRequest(
    "/signing-sessions",
    tokenFor("u-creator"),
    "POST",
    {
      contractId: deviceContractId,
      documentId: document.id,
    },
  );
  assert.equal(creation.status, 201, await creation.clone().text());
  const session = (await creation.json()).data;
  const sessionPath = `/signing-sessions/${session.id}`;
  assert.deepEqual(session.signaturePositions, [position]);
  assert.equal(
    (await signingRequest(positionsPath, buyer, "PUT", { positions: [] }))
      .status,
    409,
  );

  const requested = await signingRequest(
    sessionPath + "/steps/1/sign",
    buyer,
    "POST",
    {
      method: "USB_TOKEN",
      deviceApproval: true,
    },
    "tv3-device-step",
  );
  assert.equal(requested.status, 202);
  const challengePath = sessionPath + "/steps/1/challenge";
  assert.equal((await signingRequest(challengePath, outsider)).status, 403);
  const firstSignerRejection = await signingRequest(
    sessionPath + "/steps/1/reject",
    buyer,
    "POST",
    { reason: "First signer" },
    "reject-first-signer",
  );
  assert.equal(firstSignerRejection.status, 403);
  assert.equal(
    (await firstSignerRejection.json()).code,
    "SIGNING_REJECTION_NOT_ALLOWED",
  );
  const challenge = (await (await signingRequest(challengePath, buyer)).json())
    .data;
  assert.equal(challenge.confirmationMode, "TOKEN_PIN");
  assert.equal(challenge.code, undefined);
  const invalidCode = await signingRequest(challengePath, buyer, "POST", {
    transactionId: challenge.transactionId,
    code: "0000",
  });
  assert.equal(invalidCode.status, 422);
  assert.equal((await invalidCode.json()).code, "DEVICE_CODE_INVALID");
  assert.equal(
    (
      await signingRequest(challengePath, buyer, "POST", {
        transactionId: challenge.transactionId,
        decision: "APPROVE",
        code: "1234",
      })
    ).status,
    201,
  );
  await waitForSigningState(async () => {
    const current = (await (await signingRequest(sessionPath, buyer)).json())
      .data;
    return current.steps[0].status === "SIGNED";
  });
  assert.equal(contractStates.get(deviceContractId), "SIGNING");
  const publicPath = `${base}/public/verify?hash=${document.sha256}`;
  assert.equal((await (await fetch(publicPath)).json()).data.status, "UNKNOWN");
  const signedContent = `/documents/${document.id}/signed-content`;
  const incompleteExport = await signingRequest(signedContent, buyer);
  assert.equal(incompleteExport.status, 409);
  assert.equal((await incompleteExport.json()).code, "SIGNING_INCOMPLETE");
  allowDeviceActivation = true;
  await waitForSigningState(
    async () =>
      (await (await signingRequest(sessionPath, buyer)).json()).data.status ===
      "COMPLETED",
  );
  const verified = (await (await fetch(publicPath)).json()).data;
  assert.equal(verified.status, "VALID");
  assert.equal(verified.level, "SIMULATED");
  assert.equal((await signingRequest(signedContent, outsider)).status, 403);
  const exported = await signingRequest(signedContent, buyer);
  assert.equal(exported.status, 200, await exported.clone().text());
  const signedBytes = Buffer.from(await exported.arrayBuffer());
  const original = await signingRequest(
    `/documents/${document.id}/content`,
    buyer,
  );
  const originalBytes = Buffer.from(await original.arrayBuffer());
  assert.equal(
    createHash("sha256").update(originalBytes).digest("hex"),
    document.sha256,
  );
  assert.equal(
    (await PDFDocument.load(signedBytes)).getPageCount(),
    (await PDFDocument.load(originalBytes)).getPageCount() + 1,
  );
  const repeated = await signingRequest(signedContent, buyer);
  assert.deepEqual(Buffer.from(await repeated.arrayBuffer()), signedBytes);
  const signedHash = createHash("sha256").update(signedBytes).digest("hex");
  const rechecked = await (
    await fetch(`${base}/public/verify?hash=${signedHash}`)
  ).json();
  assert.equal(rechecked.data.status, "VALID");
  assert.equal(rechecked.data.documentSha256, document.sha256);
  assert.equal(rechecked.data.documentId, document.id);
  const changedHash = createHash("sha256")
    .update(signedBytes)
    .update("\n")
    .digest("hex");
  const changed = await (
    await fetch(`${base}/public/verify?hash=${changedHash}`)
  ).json();
  assert.equal(changed.data.status, "UNKNOWN");
  const records = JSON.parse(
    readFileSync(join(dataDir, "records.json"), "utf8"),
  );
  const events = records.outbox.filter(
    (row) =>
      row.event?.type === "contract.activated" &&
      row.event.subject.id === deviceContractId,
  );
  assert.equal(events.length, 1);
  assert.equal(events[0].event.data.package.signatures[0].level, "SIMULATED");
});

test("BR-A12: demo evidence fixtures return precise rejection reasons and matching outbox events", async () => {
  const token = tokenFor("u-buyer");
  for (const fixture of evidenceSamples) {
    const form = new FormData();
    form.append("purpose", "EVIDENCE");
    form.append("file", new Blob([fixture.bytes]), `${fixture.name}.pdf`);
    const upload = await signingRequest("/documents", token, "POST", form);
    assert.equal(upload.status, 201);
    const document = (await upload.json()).data;
    const requested = await signingRequest("/verifications", token, "POST", {
      documentId: document.id,
      evidenceId: fixture.name,
      kind: "INVOICE",
    });
    assert.equal(requested.status, 202);
    const { id } = (await requested.json()).data;
    const result = await waitForSigningState(async () => {
      const found = (
        await (await signingRequest(`/verifications/${id}`, token)).json()
      ).data;
      return found.status !== "VERIFYING" && found;
    });
    assert.equal(result.reason, fixture.expectedReason);
    assert.equal(result.evidence.mode, "SIMULATED");
    const records = JSON.parse(
      readFileSync(join(dataDir, "records.json"), "utf8"),
    );
    const emitted = records.outbox.filter(
      (row) => row.event?.data?.verificationId === id,
    );
    assert.equal(emitted.length, 1);
    assert.equal(
      emitted[0].event.type,
      fixture.expectedReason ? "evidence.rejected" : "evidence.verified",
    );
  }
});

test("Contract API alignment: LOCK/ACTIVATE send {action, version} without sagaId, UNLOCK compensates, 409 version retries once, getSetup builds signers from /contracts/:id and /package", async () => {
  const buyer = tokenFor("u-buyer", "CONTRACT_OWNER", "ORG-BUYER");
  const supplier = tokenFor("u-supplier", "SUPPLIER", "ORG-SUPPLIER");

  // 1. getSetup reads GET /contracts/:id and filters eligible members with signing permission when explicit signers are absent
  const membersOnlyId = "C-SETUP-MEMBERS";
  contractStates.set(membersOnlyId, "AGREED");
  contractVersions.set(membersOnlyId, 4);
  contractFixtures.set(membersOnlyId, {
    title: "Setup Derived From Members",
    organizationId: "ORG-BUYER",
    supplierId: "ORG-SUPPLIER",
    members: [
      { userId: "u-auditor", party: "BUYER", role: "ADMIN_AUDITOR" },
      { userId: "u-supplier", party: "SUPPLIER", role: "SUPPLIER" },
      { userId: "u-buyer", party: "BUYER", role: "CONTRACT_OWNER" },
    ],
  });
  const setupRes = await signingRequest(
    `/signing-sessions/contracts/${membersOnlyId}/setup`,
    buyer,
  );
  assert.equal(setupRes.status, 200);
  const setupData = (await setupRes.json()).data;
  assert.equal(setupData.title, "Setup Derived From Members");
  assert.equal(setupData.status, "AGREED");
  assert.deepEqual(
    setupData.signers.map((s) => ({
      stepNo: s.stepNo,
      signerUserId: s.signerUserId,
      party: s.party,
      organizationId: s.organizationId,
    })),
    [
      {
        stepNo: 1,
        signerUserId: "u-buyer",
        party: "BUYER",
        organizationId: "ORG-BUYER",
      },
      {
        stepNo: 2,
        signerUserId: "u-supplier",
        party: "SUPPLIER",
        organizationId: "ORG-SUPPLIER",
      },
    ],
  );

  // 2. One 409 VERSION_CONFLICT triggers re-reading version once and succeeds with exact { action, version }
  const retryId = "C-VERSION-RETRY";
  contractStates.set(retryId, "AGREED");
  contractVersions.set(retryId, 2);
  contractFixtures.set(retryId, {
    members: [
      { userId: "u-buyer", party: "BUYER", role: "CONTRACT_OWNER" },
      { userId: "u-supplier", party: "SUPPLIER", role: "SUPPLIER" },
    ],
  });
  forcedVersionConflicts.set(retryId, 1);
  const beforeLen = transitionRequests.length;
  const createdRes = await signingRequest("/signing-sessions", buyer, "POST", {
    contractId: retryId,
  });
  assert.equal(createdRes.status, 201, await createdRes.clone().text());
  const retryCalls = transitionRequests
    .slice(beforeLen)
    .filter((entry) => entry.id === retryId);
  assert.equal(retryCalls.length, 2);
  assert.deepEqual(retryCalls[0].bodyKeys, ["action", "version"]);
  assert.equal(retryCalls[0].action, "LOCK");
  assert.equal(retryCalls[0].version, 2);
  assert.equal(retryCalls[1].action, "LOCK");
  assert.equal(retryCalls[1].version, 3);
  assert.match(retryCalls[0].idempotencyKey, /:START_SIGNING$/);

  const retrySession = (await createdRes.json()).data;
  const retryPath = `/signing-sessions/${retrySession.id}`;
  await requestAndApprove(retryPath + "/steps/1", buyer, "retry-sign-1");
  const actBefore = transitionRequests.length;
  await requestAndApprove(retryPath + "/steps/2", supplier, "retry-sign-2");
  const activateCall = transitionRequests
    .slice(actBefore)
    .find((entry) => entry.id === retryId && entry.action === "ACTIVATE");
  assert.ok(activateCall);
  // Activation is the service's own step, on the internal route, not the last signer's token.
  assert.equal(activateCall.viaKey, true);
  assert.equal(retryCalls[0].viaKey, false, "LOCK goes on the opener's token");
  assert.deepEqual(activateCall.bodyKeys, ["action", "version"]);
  assert.equal(activateCall.version, 3);

  // 3. Persistent 409 VERSION_CONFLICT stops after 1 retry (2 total attempts) and returns 409
  const failConflictId = "C-VERSION-FAIL";
  contractStates.set(failConflictId, "AGREED");
  contractVersions.set(failConflictId, 1);
  forcedVersionConflicts.set(failConflictId, 5);
  const failBefore = transitionRequests.length;
  const conflictRes = await signingRequest("/signing-sessions", buyer, "POST", {
    contractId: failConflictId,
  });
  assert.equal(conflictRes.status, 409);
  assert.equal((await conflictRes.json()).code, "VERSION_CONFLICT");
  assert.equal(
    transitionRequests.slice(failBefore).filter((e) => e.id === failConflictId)
      .length,
    2,
  );

  // 4. Verify F3 compensation sends UNLOCK with { action: "UNLOCK", version }
  const unlockCalls = transitionRequests.filter(
    (entry) => entry.action === "UNLOCK",
  );
  assert.ok(unlockCalls.length > 0);
  for (const call of unlockCalls) {
    assert.deepEqual(call.bodyKeys, ["action", "version"]);
    assert.match(call.idempotencyKey, /:COMPENSATE_SIGNING$/);
  }
});

test("incomplete contract package returns an HTTP 409 before PDF creation or LOCK", async () => {
  const buyer = tokenFor("u-buyer");
  for (const [field, invalidate] of [
    [
      "parties.buyer.name",
      (pkg) => {
        delete pkg.parties.buyer.name;
      },
    ],
    [
      "ruleSet",
      (pkg) => {
        delete pkg.ruleSet;
      },
    ],
  ]) {
    const contractId = `C-INCOMPLETE-${field}`;
    const packageTerms = structuredClone(deviceSetup.snapshot);
    packageTerms.contract.id = contractId;
    packageTerms.contract.code = contractId;
    invalidate(packageTerms);
    contractStates.set(contractId, "AGREED");
    contractFixtures.set(contractId, {
      packageTerms,
      signers: [{ userId: "u-buyer", party: "BUYER" }],
    });
    const before = JSON.parse(
      readFileSync(join(dataDir, "records.json"), "utf8"),
    ).documents.length;
    for (const [path, body] of [
      [`/signing-sessions/contracts/${contractId}/document`, undefined],
      ["/signing-sessions", { contractId }],
    ]) {
      const response = await signingRequest(path, buyer, "POST", body);
      assert.equal(response.status, 409, await response.clone().text());
      const problem = await response.json();
      assert.equal(problem.code, "CONTRACT_PACKAGE_INCOMPLETE");
      assert.ok(problem.errors.some((issue) => issue.field === field));
    }
    assert.equal(contractStates.get(contractId), "AGREED");
    assert.equal(
      transitionRequests.some((request) => request.id === contractId),
      false,
    );
    assert.equal(
      JSON.parse(readFileSync(join(dataDir, "records.json"), "utf8")).documents
        .length,
      before,
    );
  }
});

test("contract name/rule availability errors are propagated without creating a saga or LOCK", async () => {
  const buyer = tokenFor("u-buyer");
  for (const code of ["PARTY_NAME_UNAVAILABLE", "RULE_SET_UNAVAILABLE"]) {
    const contractId = `C-${code}`;
    contractStates.set(contractId, "AGREED");
    contractFixtures.set(contractId, { packageError: code });
    const response = await signingRequest("/signing-sessions", buyer, "POST", {
      contractId,
    });
    assert.equal(response.status, 409);
    assert.equal((await response.json()).code, code);
    assert.equal(
      transitionRequests.some((request) => request.id === contractId),
      false,
    );
  }
});
