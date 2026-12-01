// Local-only substitute for the contract service matching openapi.yaml.
import { createServer } from "node:http";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  bearerToken,
  signActorToken,
  verifyActorTokenAsync,
} from "../../packages/nest-common/dist/index.js";

const states = new Map([
  ["FAKE-C-001", "AGREED"],
  ["FAKE-C-002", "AGREED"],
  ["FAKE-C-003", "AGREED"],
  ["FAKE-C-004", "AGREED"],
  ["FAKE-C-005", "AGREED"],
  ["FAKE-C-006", "AGREED"],
  ["FAKE-C-007", "AGREED"],
  ["FAKE-C-008", "AGREED"],
  ["FAKE-C-009", "AGREED"],
  ["FAKE-C-SMOKE", "AGREED"],
  ["FAKE-C-DRAFT", "DRAFT"],
]);
const versions = new Map([...states.keys()].map((id) => [id, 1]));
const demoIdentity = process.env.MOCK_CONTRACT_IDENTITY === "demo";
const buyer = {
  signerUserId: demoIdentity ? "u-owner" : "fake-buyer",
  signerName: demoIdentity ? "Nguyễn Văn An" : "Fake buyer",
  party: "BUYER",
  role: "CONTRACT_OWNER",
  organizationId: demoIdentity ? "B010" : "FAKE-BUYER",
};
const supplier = {
  signerUserId: demoIdentity ? "u-supplier" : "fake-supplier",
  signerName: demoIdentity ? "Vũ Thanh Hà" : "Fake supplier",
  party: "SUPPLIER",
  role: "SUPPLIER",
  organizationId: demoIdentity ? "S015" : "FAKE-SUPPLIER",
};
const stateFile = process.env.MOCK_CONTRACT_STATE_FILE;
const locks = new Map();
const compensated = new Set();
if (stateFile && existsSync(stateFile)) {
  const saved = JSON.parse(readFileSync(stateFile, "utf8"));
  for (const [id, status] of Object.entries(saved.states ?? saved)) {
    if (states.has(id)) states.set(id, status);
  }
  for (const [id, ver] of Object.entries(saved.versions ?? {})) {
    if (states.has(id) && typeof ver === "number") versions.set(id, ver);
  }
  for (const [id, sagaId] of Object.entries(saved.locks ?? {}))
    locks.set(id, sagaId);
  for (const key of saved.compensated ?? []) compensated.add(key);
}
const additionalContracts = {
  "FAKE-C-008": {
    title: "[Mẫu] Bảo trì hệ thống máy tính",
    valueVnd: "8500000",
  },
  "FAKE-C-009": {
    title: "[Mẫu] Lắp đặt thiết bị trình chiếu",
    valueVnd: "15600000",
  },
};
const PACKAGE_STATES = new Set(["AGREED", "SIGNING", "ACTIVE"]);

function packageTerms(id) {
  return {
    contract: {
      id,
      code: id,
      title:
        additionalContracts[id]?.title ??
        {
          "FAKE-C-001": "[Mẫu] Thiết kế website",
          "FAKE-C-002": "[Mẫu] Bảo trì hệ thống",
          "FAKE-C-003": "[Mẫu] Triển khai phần mềm",
          "FAKE-C-004": "[Mẫu] Thiết kế website — văn bản đầy đủ",
          "FAKE-C-005": "[Mẫu] Bàn giao và lắp đặt thiết bị",
          "FAKE-C-006": "[Mẫu] Cung cấp phòng thực hành",
          "FAKE-C-007": "[Mẫu] Lắp đặt thiết bị phòng thực hành",
        }[id] ??
        "FAKE TV3 fixture",
      type: "GOODS_SUPPLY",
      valueVnd:
        additionalContracts[id]?.valueVnd ??
        (id === "FAKE-C-007" ? "12000000" : "1000000"),
      start: "2026-11-01",
      end: "2026-12-31",
      approvalPolicy: "SINGLE_BUYER_APPROVAL",
      legalProfile: "COMMERCIAL",
    },
    parties: {
      buyer: { id: buyer.organizationId, name: "Nova An Business JSC" },
      supplier: {
        id: supplier.organizationId,
        name: "Phú Minh Technology JSC",
      },
    },
    milestones: [
      {
        sequence: 1,
        type: "DELIVERY",
        due: "2026-12-01",
        percent: id === "FAKE-C-007" ? "60" : "100",
        plannedVnd:
          additionalContracts[id]?.valueVnd ??
          (id === "FAKE-C-007" ? "7200000" : "1000000"),
        requiredEvents: ["DELIVERY_NOTE"],
        approvalRoles: ["CONTRACT_OWNER"],
      },
      ...(id === "FAKE-C-007"
        ? [
            {
              sequence: 2,
              type: "ACCEPTANCE",
              due: "2026-12-20",
              percent: "40",
              plannedVnd: "4800000",
              requiredEvents: ["ACCEPTANCE"],
              approvalRoles: ["CONTRACT_OWNER"],
            },
          ]
        : []),
    ],
    ruleSet: { id: "R_GOODS_STD", version: "1.0.0" },
    members: [
      { userId: buyer.signerUserId, side: "BUYER", duty: "REPRESENTATIVE" },
      {
        userId: supplier.signerUserId,
        side: "SUPPLIER",
        duty: "REPRESENTATIVE",
      },
    ],
  };
}

function contractView(id) {
  const pkg = packageTerms(id);
  const order = id === "FAKE-C-002" ? [supplier, buyer] : [buyer, supplier];
  return {
    id,
    code: id,
    title: pkg.contract.title,
    state: states.get(id),
    version: versions.get(id) ?? 1,
    organizationId: buyer.organizationId,
    supplierId: supplier.organizationId,
    packageMetadata: {
      paymentTermDays: 30,
      latePaymentRatePct: "10.00",
      milestones: pkg.milestones.map((milestone) => ({
        sequence: milestone.sequence,
        name: milestone.type,
      })),
    },
    signers: order.map((person) => ({
      party: person.party,
      userId: person.signerUserId,
    })),
    members: order.map((person) => ({
      userId: person.signerUserId,
      party: person.party,
      role: person.role,
      duties: [],
    })),
  };
}

const calls = [];
const server = createServer(async (req, res) => {
  const send = (status, data) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(
      JSON.stringify(
        status < 400 ? { success: true, data } : { status, code: data },
      ),
    );
  };
  if (req.method === "GET" && req.url === "/health")
    return send(200, { status: "ok" });
  if (req.method === "GET" && req.url === "/__fixtures") {
    const tokens = Object.fromEntries(
      ["buyer", "supplier"].map((side) => [
        side,
        signActorToken({
          id: `fake-${side}`,
          email: `${side}@example.test`,
          displayName: `Fake ${side}`,
          role: side === "buyer" ? "CONTRACT_OWNER" : "SUPPLIER",
          organizationId: `FAKE-${side.toUpperCase()}`,
          roleChipOrganization: "Fixture",
          partyId: null,
          title: "",
          permissions: [
            "signing:sign",
            "signing:verify",
            "contracts:read",
            "documents:read",
            "documents:upload",
            "documents:download",
          ],
        }),
      ]),
    );
    return send(200, {
      states: Object.fromEntries(states),
      calls,
      tokens,
      snapshot: packageTerms("FAKE-C-001"),
    });
  }

  const getMatch = /^\/api\/v1\/contracts\/([^/]+)$/.exec(req.url ?? "");
  if (req.method === "GET" && getMatch) {
    const actor = await getActor(req);
    if (!actor) return send(401, "INVALID_SESSION");
    const id = decodeURIComponent(getMatch[1]);
    return states.has(id)
      ? send(200, contractView(id))
      : send(404, "CONTRACT_NOT_FOUND");
  }

  const pkgMatch = /^\/api\/v1\/contracts\/([^/]+)\/package$/.exec(
    req.url ?? "",
  );
  if (req.method === "GET" && pkgMatch) {
    const actor = await getActor(req);
    if (!actor) return send(401, "INVALID_SESSION");
    const id = decodeURIComponent(pkgMatch[1]);
    if (!states.has(id)) return send(404, "CONTRACT_NOT_FOUND");
    if (!PACKAGE_STATES.has(states.get(id)))
      return send(409, "CONTRACT_NOT_AGREED");
    return send(200, packageTerms(id));
  }

  const match = /^\/api\/v1\/contracts\/([^/]+)\/transitions$/.exec(
    req.url ?? "",
  );
  if (req.method !== "POST" || !match) return send(404, "NOT_FOUND");
  let input;
  try {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    input = JSON.parse(raw);
  } catch {
    return send(400, "INVALID_JSON");
  }
  const id = decodeURIComponent(match[1]);
  const actor = await getActor(req);
  if (!actor) return send(401, "INVALID_SESSION");
  const allowedSigners =
    input.action === "ACTIVATE"
      ? [buyer.signerUserId, supplier.signerUserId]
      : [buyer.signerUserId];
  if (!allowedSigners.includes(actor.id))
    return send(403, "SIGNING_PREPARATION_FORBIDDEN");
  const state = states.get(id);
  if (!state) return send(404, "CONTRACT_NOT_FOUND");

  const allowedKeys = new Set(["action", "version", "reason"]);
  const unknownKey = Object.keys(input).find((key) => !allowedKeys.has(key));
  if (unknownKey) return send(400, `UNKNOWN_FIELD:${unknownKey}`);
  if (typeof input.version !== "number" || !Number.isInteger(input.version))
    return send(400, "VERSION_REQUIRED");
  if (input.version !== (versions.get(id) ?? 1))
    return send(409, "VERSION_CONFLICT");

  const idempotencyHeader = String(req.headers["idempotency-key"] ?? "");
  const sagaId = idempotencyHeader.split(":")[0] || "";
  const sagaKey = JSON.stringify([id, sagaId]);
  const owner = locks.get(id);
  calls.push({
    id,
    action: input.action,
    version: input.version,
    before: state,
  });
  if (input.action === "LOCK") {
    if (sagaId && compensated.has(sagaKey))
      return send(409, "SIGNING_ATTEMPT_CLOSED");
    if (state === "AGREED") {
      if (sagaId) locks.set(id, sagaId);
      states.set(id, "SIGNING");
    } else if (state !== "SIGNING" || (sagaId && owner !== sagaId)) {
      return send(409, "CONTRACT_NOT_AGREED");
    }
  } else if (input.action === "UNLOCK") {
    if (sagaId) compensated.add(sagaKey);
    if (state === "SIGNING" && (!sagaId || !owner || owner === sagaId)) {
      locks.delete(id);
      states.set(id, "AGREED");
    }
  } else if (input.action === "ACTIVATE") {
    if (owner && sagaId && owner !== sagaId)
      return send(409, "SIGNING_ATTEMPT_CLOSED");
    if (state === "SIGNING") states.set(id, "ACTIVE");
    else if (state !== "ACTIVE") return send(409, "CONTRACT_NOT_AGREED");
  } else {
    return send(400, "INVALID_OPTION:action");
  }
  if (stateFile)
    writeFileSync(
      stateFile,
      JSON.stringify({
        states: Object.fromEntries(states),
        versions: Object.fromEntries(versions),
        locks: Object.fromEntries(locks),
        compensated: [...compensated],
      }),
    );
  return send(200, contractView(id));
});
async function getActor(req) {
  try {
    return (await verifyActorTokenAsync(bearerToken(req.headers.authorization)))
      .actor;
  } catch {
    return null;
  }
}
server.listen(
  Number(process.env.MOCK_CONTRACT_PORT ?? 3902),
  process.env.MOCK_CONTRACT_HOST ?? "127.0.0.1",
  () =>
    console.log(
      "Contract service mock: http://127.0.0.1:3902/__fixtures (local test tokens only)",
    ),
);
