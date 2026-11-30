// Local-only TV2 substitute. Never deploy this fixture as the contract service.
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
const demoIdentity = process.env.MOCK_CONTRACT_IDENTITY === "demo";
const buyer = {
  signerUserId: demoIdentity ? "u-owner" : "fake-buyer",
  signerName: demoIdentity ? "Nguyễn Văn An" : "Fake buyer",
  party: "BUYER",
  organizationId: demoIdentity ? "B010" : "FAKE-BUYER",
};
const supplier = {
  signerUserId: demoIdentity ? "u-supplier" : "fake-supplier",
  signerName: demoIdentity ? "Vũ Thanh Hà" : "Fake supplier",
  party: "SUPPLIER",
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
const snapshots = (id) => ({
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
    type: "SERVICE",
    valueVnd:
      additionalContracts[id]?.valueVnd ??
      (id === "FAKE-C-007" ? "12000000" : "1000000"),
    start: "2026-11-01",
    end: "2026-12-31",
    approvalPolicy: "DEFAULT",
  },
  parties: {
    buyer: {
      id: buyer.organizationId,
      name: demoIdentity ? "Nova An Business JSC" : "Fake buyer",
    },
    supplier: {
      id: supplier.organizationId,
      name: demoIdentity ? "Phú Minh" : "Fake supplier",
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
  members: [
    {
      userId: buyer.signerUserId,
      side: "BUYER",
      duty: "REPRESENTATIVE",
    },
    {
      userId: supplier.signerUserId,
      side: "SUPPLIER",
      duty: "REPRESENTATIVE",
    },
  ],
  ruleSet: { id: "fake-rules", version: "1.0.0" },
});
const calls = [];
function setup(id) {
  const order = id === "FAKE-C-002" ? [supplier, buyer] : [buyer, supplier];
  const snapshot = snapshots(id);
  return {
    title: snapshot.contract.title,
    status: states.get(id),
    signers: order.map((person, index) => ({ ...person, stepNo: index + 1 })),
    snapshot,
  };
}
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
      snapshot: snapshots("FAKE-C-001"),
    });
  }
  const setupMatch = /^\/api\/v1\/contracts\/([^/]+)\/signing-setup$/.exec(
    req.url ?? "",
  );
  if (req.method === "GET" && setupMatch) {
    const actor = await getActor(req);
    if (!actor) return send(401, "INVALID_SESSION");
    if (actor.id !== buyer.signerUserId)
      return send(403, "SIGNING_PREPARATION_FORBIDDEN");
    const id = decodeURIComponent(setupMatch[1]);
    return states.has(id)
      ? send(200, setup(id))
      : send(404, "CONTRACT_NOT_FOUND");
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
  if (typeof input.sagaId !== "string" || !input.sagaId)
    return send(400, "SAGA_ID_REQUIRED");
  const sagaKey = JSON.stringify([id, input.sagaId]);
  const owner = locks.get(id);
  calls.push({ id, action: input.action, before: state });
  if (input.action === "START_SIGNING") {
    if (compensated.has(sagaKey)) return send(409, "SIGNING_ATTEMPT_CLOSED");
    if (state === "AGREED") {
      locks.set(id, input.sagaId);
      states.set(id, "SIGNING");
    } else if (state !== "SIGNING" || owner !== input.sagaId) {
      return send(409, "CONTRACT_NOT_AGREED");
    }
  } else if (input.action === "COMPENSATE_SIGNING") {
    compensated.add(sagaKey);
    if (state === "SIGNING" && owner === input.sagaId) {
      locks.delete(id);
      states.set(id, "AGREED");
    }
  } else if (input.action === "ACTIVATE") {
    if (owner && owner !== input.sagaId)
      return send(409, "SIGNING_ATTEMPT_CLOSED");
    if (state === "SIGNING") states.set(id, "ACTIVE");
    else if (state !== "ACTIVE") return send(409, "CONTRACT_NOT_AGREED");
  } else {
    return send(400, "INVALID_TRANSITION");
  }
  if (stateFile)
    writeFileSync(
      stateFile,
      JSON.stringify({
        states: Object.fromEntries(states),
        locks: Object.fromEntries(locks),
        compensated: [...compensated],
      }),
    );
  return send(200, {
    id,
    status: states.get(id),
    snapshot: snapshots(id),
    signing: setup(id),
  });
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
      "TV2 fake contract: http://127.0.0.1:3902/__fixtures (local test tokens only)",
    ),
);
