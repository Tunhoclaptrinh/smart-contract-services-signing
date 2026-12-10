/**
 * End-to-end integration test across gateway -> identity -> contract -> signing -> execution -> audit.
 *
 * Usage:
 *   node scripts/e2e.mjs [baseUrl] [--out results.json] [--require-steps 1,2,3,4,5,10]
 *
 * Environment:
 *   E2E_BASE_URL       Gateway API base (default: http://127.0.0.1:3000/api/v1)
 *   E2E_PASSWORD       Password for demo accounts (default: Passw0rd!)
 *   E2E_JSON_OUT       Optional JSON report path
 *   E2E_DOCKER_LOGS    Set to "0" to skip capturing `docker compose logs` on failure
 */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";

const args = process.argv.slice(2);
let baseUrl =
  process.env.E2E_BASE_URL ?? "http://127.0.0.1:3000/api/v1";
let jsonOut = process.env.E2E_JSON_OUT ?? "";
let requiredSteps = null;

for (let i = 0; i < args.length; i++) {
  if (args[i] === "--out" && args[i + 1]) {
    jsonOut = args[++i];
  } else if (args[i] === "--require-steps" && args[i + 1]) {
    requiredSteps = new Set(
      args[++i]
        .split(",")
        .map((n) => Number(n.trim()))
        .filter((n) => Number.isFinite(n) && n > 0),
    );
  } else if (!args[i].startsWith("--")) {
    baseUrl = args[i];
  }
}

const PASSWORD = process.env.E2E_PASSWORD ?? "Passw0rd!";
const CAPTURE_LOGS = process.env.E2E_DOCKER_LOGS !== "0";

const report = {
  startedAt: new Date().toISOString(),
  finishedAt: null,
  baseUrl,
  contractId: null,
  sessionId: null,
  documentId: null,
  passed: 0,
  failed: 0,
  skipped: 0,
  steps: [],
};

async function call(method, path, token, body, extraHeaders = {}) {
  const res = await fetch(baseUrl.replace(/\/$/, "") + path, {
    method,
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...extraHeaders,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  const requestId =
    res.headers.get("x-request-id") ??
    json?.requestId ??
    json?.traceId ??
    null;
  return { ok: res.ok, status: res.status, requestId, json, text };
}

function tailServiceLogs(services) {
  if (!CAPTURE_LOGS || !services.length) return {};
  const logs = {};
  for (const svc of services) {
    try {
      logs[svc] = execFileSync(
        "docker",
        ["compose", "logs", "--no-color", "--tail", "40", svc],
        { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
      ).trim();
    } catch {
      /* Ignore when Docker CLI or service container is unavailable */
    }
  }
  return logs;
}

function record(entry) {
  report.steps.push(entry);
  const tag =
    entry.status === "PASS"
      ? "[PASS]"
      : entry.status === "SKIP"
        ? "[SKIP]"
        : "[FAIL]";
  const reqTag = entry.requestId ? ` requestId=${entry.requestId}` : "";
  const httpTag = entry.httpStatus ? ` http=${entry.httpStatus}` : "";
  const detail = entry.detail ? ` — ${entry.detail}` : "";
  console.log(`${tag} ${entry.step}. ${entry.name}${httpTag}${reqTag}${detail}`);
  if (entry.status === "FAIL" && entry.serviceLogs) {
    for (const [svc, log] of Object.entries(entry.serviceLogs)) {
      if (!log) continue;
      console.log(`--- ${svc} logs (tail) ---\n${log}\n---------------------------`);
    }
  }
}

async function runStep(stepNo, name, serviceHint, fn) {
  const started = Date.now();
  try {
    const res = await fn();
    report.passed += 1;
    record({
      step: stepNo,
      name,
      service: serviceHint,
      status: "PASS",
      httpStatus: res?.status ?? null,
      requestId: res?.requestId ?? null,
      detail: res?.detail ?? null,
      durationMs: Date.now() - started,
    });
    return { ok: true, data: res?.data ?? res };
  } catch (err) {
    report.failed += 1;
    const servicesToLog = Array.isArray(err.services)
      ? err.services
      : [serviceHint];
    const serviceLogs = tailServiceLogs(servicesToLog);
    record({
      step: stepNo,
      name,
      service: serviceHint,
      status: "FAIL",
      httpStatus: err.httpStatus ?? null,
      requestId: err.requestId ?? null,
      code: err.code ?? null,
      detail: err.message,
      response: err.response ?? null,
      serviceLogs,
      durationMs: Date.now() - started,
    });
    return { ok: false, error: err };
  }
}

function skipStep(stepNo, name, serviceHint, reason) {
  report.skipped += 1;
  record({
    step: stepNo,
    name,
    service: serviceHint,
    status: "SKIP",
    detail: reason,
  });
}

function failHttp(res, extraServices = []) {
  const code = res.json?.code ?? null;
  const msg =
    res.json?.detail ?? res.json?.message ?? res.json?.title ?? res.text;
  const err = new Error(`${code ?? "HTTP_ERROR"}: ${msg}`);
  err.httpStatus = res.status;
  err.requestId = res.requestId;
  err.code = code;
  err.response = res.json;
  err.services = extraServices;
  throw err;
}

const login = async (email) => {
  const res = await call("POST", "/auth/login", null, {
    email,
    password: PASSWORD,
  });
  if (!res.ok) failHttp(res, ["identity", "gateway"]);
  return {
    token: res.json.data.accessToken,
    user: res.json.data.user,
    status: res.status,
    requestId: res.requestId,
  };
};

// The simulated USB token's PIN; signing shows it on its demo device.
const DEMO_TOKEN_PIN = "1234";

/**
 * Signs one step as the signer would in the web: a digital method waits for the simulated device,
 * so a PENDING_PROVIDER answer is approved through the step's challenge (PIN, app approval or OTP),
 * then the step is polled until signing has reconciled it. A step signed at once is returned as is.
 */
async function signStep(stepNo, auth) {
  const path = `/signing-sessions/${session.id}/steps/${stepNo}`;
  const signed = await call(
    "POST",
    `${path}/sign`,
    auth.token,
    { method: "USB_TOKEN", documentSha256: session.documentSha256 },
    { "idempotency-key": randomUUID() },
  );
  if (!signed.ok) failHttp(signed, ["signing", "contract"]);
  if ((signed.json?.data ?? signed.json)?.status !== "PENDING_PROVIDER")
    return signed;

  const read = await call("GET", `${path}/challenge`, auth.token);
  if (!read.ok) failHttp(read, ["signing"]);
  const challenge = read.json?.data ?? read.json;
  const approved = await call("POST", `${path}/challenge`, auth.token, {
    transactionId: challenge.transactionId,
    decision: "APPROVE",
    ...(challenge.confirmationMode === "APP_APPROVAL"
      ? {}
      : { code: challenge.code ?? DEMO_TOKEN_PIN }),
  });
  if (!approved.ok) failHttp(approved, ["signing"]);

  for (let i = 0; i < 20; i++) {
    const current = await call("GET", `/signing-sessions/${session.id}`, auth.token);
    if (!current.ok) failHttp(current, ["signing"]);
    const step = (current.json?.data ?? current.json)?.steps?.find(
      (row) => row.stepNo === stepNo,
    );
    if (step?.status === "SIGNED") return approved;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Step ${stepNo} was not signed after device approval`);
}

// Track state across steps
let ownerAuth;
let legalAuth;
let financeAuth;
let supplierAuth;
let auditorAuth;
let template;
let contract;
let signingDoc;
let session;
let auditBlockedBy = null;

// 1. Login buyer, contract officer, finance approver, supplier, auditor
const s1 = await runStep(1, "Login buyer, contract officer, finance approver, supplier, auditor", "identity", async () => {
  ownerAuth = await login("owner@novaan.vn");
  legalAuth = await login("legal@novaan.vn");
  financeAuth = await login("finance@novaan.vn");
  supplierAuth = await login("supplier@phuminh.vn");
  auditorAuth = await login("auditor@scw.vn");
  return {
    status: 200,
    requestId: ownerAuth.requestId,
    detail: `owner=${ownerAuth.user.id}, supplier=${supplierAuth.user.id}`,
  };
});

// 2. List templates and create draft contract
if (s1.ok) {
  const s2 = await runStep(2, "List templates & create draft contract (POST /contracts)", "contract", async () => {
    const tplRes = await call("GET", "/templates", ownerAuth.token);
    if (!tplRes.ok) failHttp(tplRes, ["contract"]);
    const list = tplRes.json.data.contractTemplates ?? [];
    template =
      list.find((t) => t.contractType === "GOODS_SUPPLY" && t.active !== false) ??
      list.find((t) => t.active !== false) ??
      list[0];
    if (!template) throw new Error("No active contract template found");

    const title = `E2E Goods Supply ${Date.now()}`;
    const createRes = await call("POST", "/contracts", ownerAuth.token, {
      templateId: template.id,
      templateVersion: template.version ?? 1,
      title,
      type: "GOODS_SUPPLY",
      supplierId: supplierAuth.user.organizationId,
      valueVnd: "1000000000",
      startDate: "2026-12-15",
      endDate: "2027-06-30",
      signers: [
        { party: "BUYER", userId: ownerAuth.user.id },
        { party: "SUPPLIER", userId: supplierAuth.user.id },
      ],
    });
    if (!createRes.ok) failHttp(createRes, ["contract"]);
    contract = createRes.json.data;
    report.contractId = contract.id;
    return {
      status: createRes.status,
      requestId: createRes.requestId,
      detail: `id=${contract.id} state=${contract.state} milestones=${contract.milestones.length}`,
    };
  });

  // 3. Edit milestones (PUT /contracts/:id/milestones)
  const s3 = s2.ok
    ? await runStep(3, "Update milestones on draft (PUT /contracts/:id/milestones)", "contract", async () => {
        const edited = contract.milestones.map((m, idx, arr) => ({
          sequence: m.sequence,
          paymentPercent: m.paymentPercent,
          dueDate: m.dueDate,
          eventTypes: m.eventTypes,
          latePenalty: idx === arr.length - 1 ? false : m.latePenalty,
          approval: m.approval,
        }));
        const res = await call(
          "PUT",
          `/contracts/${contract.id}/milestones`,
          ownerAuth.token,
          { version: contract.version, milestones: edited },
        );
        if (!res.ok) failHttp(res, ["contract"]);
        contract = res.json.data;
        return {
          status: res.status,
          requestId: res.requestId,
          detail: `version=${contract.version} state=${contract.state}`,
        };
      })
    : (skipStep(3, "Update milestones on draft", "contract", "Previous step failed"), { ok: false });

  // 4. Update members & duties (PUT /contracts/:id/members)
  const s4 = s3.ok
    ? await runStep(4, "Assign members and duties (PUT /contracts/:id/members)", "contract", async () => {
        const duties = (duty) =>
          contract.milestones.map((m) => ({ sequence: m.sequence, duty }));
        const res = await call(
          "PUT",
          `/contracts/${contract.id}/members`,
          ownerAuth.token,
          {
            version: contract.version,
            // The owner approves and someone else does the buyer's work: the contract service
            // refuses a milestone whose only approvers also execute it (SELF_APPROVAL).
            members: [
              {
                userId: ownerAuth.user.id,
                party: "BUYER",
                role: "CONTRACT_OWNER",
                duties: duties("APPROVER"),
              },
              // The buyer's documents are submitted by its contract officer, and its finance
              // approver orders the payments: the contract service refuses a team without them.
              {
                userId: legalAuth.user.id,
                party: "BUYER",
                role: "LEGAL_REVIEWER",
                duties: duties("EXECUTOR"),
              },
              {
                userId: financeAuth.user.id,
                party: "BUYER",
                role: "FINANCE_APPROVER",
                duties: [],
              },
              {
                userId: supplierAuth.user.id,
                party: "SUPPLIER",
                role: "SUPPLIER",
                duties: duties("EXECUTOR"),
              },
            ],
          },
        );
        if (!res.ok) failHttp(res, ["contract"]);
        contract = res.json.data;
        return {
          status: res.status,
          requestId: res.requestId,
          detail: `version=${contract.version} members=${contract.members?.length}`,
        };
      })
    : (skipStep(4, "Assign members and duties", "contract", "Previous step failed"), { ok: false });

  // 5. Submit for review -> supplier confirm -> buyer confirm -> AGREED
  const s5 = s4.ok
    ? await runStep(5, "Review & confirm by both parties -> AGREED", "contract", async () => {
        const submit = await call(
          "POST",
          `/contracts/${contract.id}/transitions`,
          ownerAuth.token,
          { action: "SUBMIT_REVIEW", version: contract.version },
        );
        if (!submit.ok) failHttp(submit, ["contract"]);
        contract = submit.json.data;

        const supConfirm = await call(
          "POST",
          `/contracts/${contract.id}/transitions`,
          supplierAuth.token,
          { action: "CONFIRM", version: contract.version },
        );
        if (!supConfirm.ok) failHttp(supConfirm, ["contract"]);
        contract = supConfirm.json.data;

        const buyConfirm = await call(
          "POST",
          `/contracts/${contract.id}/transitions`,
          ownerAuth.token,
          { action: "CONFIRM", version: contract.version },
        );
        if (!buyConfirm.ok) failHttp(buyConfirm, ["contract"]);
        contract = buyConfirm.json.data;
        if (contract.state !== "AGREED") {
          throw new Error(`Expected state AGREED, got ${contract.state}`);
        }
        return {
          status: buyConfirm.status,
          requestId: buyConfirm.requestId,
          detail: `state=${contract.state} version=${contract.version}`,
        };
      })
    : (skipStep(5, "Review & confirm -> AGREED", "contract", "Previous step failed"), { ok: false });

  // 6. Signing preparation: generate contract PDF via signing
  const s6 = s5.ok
    ? await runStep(6, "Generate primary PDF in signing (POST /signing-sessions/contracts/:id/document)", "signing", async () => {
        const res = await call(
          "POST",
          `/signing-sessions/contracts/${contract.id}/document`,
          ownerAuth.token,
        );
        if (!res.ok) failHttp(res, ["signing", "contract"]);
        signingDoc = res.json.data;
        report.documentId = signingDoc.id;
        return {
          status: res.status,
          requestId: res.requestId,
          detail: `documentId=${signingDoc.id} sha256=${signingDoc.sha256?.slice(0, 12)}...`,
        };
      })
    : (skipStep(6, "Generate primary PDF in signing", "signing", "Previous step failed"), { ok: false });

  // 7. Create signing session
  const s7 = s5.ok
    ? await runStep(7, "Start signing session (POST /signing-sessions)", "signing", async () => {
        const payload = {
          contractId: contract.id,
          ...(signingDoc?.id ? { documentId: signingDoc.id } : {}),
          signers: [
            {
              stepNo: 1,
              signerUserId: ownerAuth.user.id,
              signerName: ownerAuth.user.displayName,
              party: "BUYER",
              organizationId: ownerAuth.user.organizationId,
            },
            {
              stepNo: 2,
              signerUserId: supplierAuth.user.id,
              signerName: supplierAuth.user.displayName,
              party: "SUPPLIER",
              organizationId: supplierAuth.user.organizationId,
            },
          ],
        };
        const res = await call("POST", "/signing-sessions", ownerAuth.token, payload);
        if (!res.ok) failHttp(res, ["signing", "contract"]);
        session = res.json.data;
        report.sessionId = session.id;
        return {
          status: res.status,
          requestId: res.requestId,
          detail: `sessionId=${session.id} status=${session.status}`,
        };
      })
    : (skipStep(7, "Start signing session", "signing", "Previous step failed"), { ok: false });

  // 8. Sign step 1 (buyer) & step 2 (supplier) -> ACTIVE
  const s8 = s7.ok
    ? await runStep(8, "Two-party signing steps -> ACTIVE", "signing", async () => {
        await signStep(1, ownerAuth);
        const sign2 = await signStep(2, supplierAuth);

        const checkContract = await call("GET", `/contracts/${contract.id}`, ownerAuth.token);
        if (!checkContract.ok) failHttp(checkContract, ["contract"]);
        const stateAfter = checkContract.json.data.state;
        if (stateAfter !== "ACTIVE") {
          throw new Error(`Expected contract state ACTIVE after final signature, got ${stateAfter}`);
        }
        return {
          status: sign2.status,
          requestId: sign2.requestId,
          detail: `contractState=${stateAfter}`,
        };
      })
    : (skipStep(8, "Two-party signing steps -> ACTIVE", "signing", "Previous step failed"), { ok: false });

  // 9. Execution receives SCW_CONTRACT_PACKAGE_V1 and exposes GET /executions/:contractId
  if (s8.ok) {
    await runStep(9, "Execution imports activated package (GET /executions/:contractId)", "execution", async () => {
      let lastRes = null;
      for (let i = 0; i < 15; i++) {
        lastRes = await call("GET", `/executions/${contract.id}`, ownerAuth.token);
        if (lastRes.ok) {
          return {
            status: lastRes.status,
            requestId: lastRes.requestId,
            detail: `milestones=${lastRes.json.data.milestones?.length}`,
          };
        }
        await new Promise((r) => setTimeout(r, 1000));
      }
      failHttp(lastRes, ["execution", "signing"]);
    });
  } else {
    skipStep(9, "Execution imports activated package", "execution", "Signing did not reach ACTIVE");
    auditBlockedBy = "signing";
  }
}

// 10. Audit entries & chain verification (wait briefly for outbox + RabbitMQ consumer)
await new Promise((r) => setTimeout(r, 4000));
await runStep(10, "Audit journal has entries & GET /audit/verify passes", "audit", async () => {
  const expectedSources = s1.ok && !auditBlockedBy ? ["contract", "signing", "execution"] : ["contract"];
  const collected = new Set();
  for (let page = 1; page <= 3; page++) {
    const res = await call("GET", `/audit-entries?page=${page}&limit=100`, auditorAuth.token);
    if (!res.ok) failHttp(res, ["audit"]);
    for (const item of res.json.data.items ?? []) {
      collected.add(item.source);
    }
  }
  const verifyRes = await call("GET", "/audit/verify", auditorAuth.token);
  if (!verifyRes.ok) failHttp(verifyRes, ["audit"]);
  const chains = verifyRes.json.data.chains ?? [];
  const broken = chains.filter((c) => !c.ok);
  if (broken.length > 0) {
    throw new Error(`Broken audit chains: ${broken.map((c) => `${c.source}:${c.firstBroken?.problem}`).join(", ")}`);
  }
  const missing = expectedSources.filter((src) => !collected.has(src));
  if (missing.length > 0) {
    throw new Error(`Missing audit entries for sources: ${missing.join(", ")} (present: ${[...collected].join(", ")})`);
  }
  return {
    status: verifyRes.status,
    requestId: verifyRes.requestId,
    detail: `sources=[${[...collected].join(", ")}] chainsVerified=${chains.length}`,
  };
});

report.finishedAt = new Date().toISOString();
if (jsonOut) {
  writeFileSync(jsonOut, JSON.stringify(report, null, 2));
  console.log(`wrote E2E report to ${jsonOut}`);
}

console.log(
  `E2E summary: ${report.passed} passed, ${report.failed} failed, ${report.skipped} skipped`,
);
const blockingFailure = requiredSteps
  ? report.steps.some((s) => requiredSteps.has(s.step) && s.status !== "PASS")
  : report.failed > 0;
if (blockingFailure) {
  process.exit(1);
}
