// Fills a running stack with sample contracts through the gateway: every state of the drafting
// way (draft, in review, changes requested, agreed, cancelled) and signed contracts in force, each
// staffed the way the web's "fill sample" would (BR-A06 the documents' party carries out, BR-A07 nobody
// approves what they carry out) and with the approvers its approval policy asks for.
// Usage: node scripts/seed-demo.mjs [http://127.0.0.1:3000/api/v1]
// Safe to run twice: contracts whose title already exists are skipped.
import { randomUUID } from "node:crypto";

const BASE = process.argv[2] ?? process.env.SEED_BASE_URL ?? "http://127.0.0.1:3000/api/v1";

async function call(method, path, token, body, headers = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(`${method} ${path} -> ${res.status} ${json.code ?? ""} ${json.detail ?? json.title ?? ""}`);
    err.status = res.status;
    err.errors = json.errors;
    throw err;
  }
  return json.data;
}

// ── people ───────────────────────────────────────────────────────────────────────────────────
const PEOPLE = {
  owner: "owner@novaan.vn", // CONTRACT_OWNER, drafts and approves
  pm: "pm2@novaan.vn", // second contract owner: may approve, never on a contract they carry out
  finance: "finance@novaan.vn", // FINANCE_APPROVER
  second: "second@novaan.vn", // SECONDARY_APPROVER
  legal: "legal@novaan.vn", // LEGAL_REVIEWER
  phuminh: "supplier@phuminh.vn",
  phuminhSales: "sales@phuminh.vn",
  minhlong: "supplier@minhlong.vn",
};
const who = {};
for (const [key, email] of Object.entries(PEOPLE)) {
  try {
    const { token } = await call("POST", "/auth/demo-login", null, { email });
    who[key] = { token, me: await call("GET", "/auth/me", token) };
  } catch (error) {
    console.error(`cannot sign in as ${email} (${error.message}); the identity service needs the richer demo directory`);
    process.exit(1);
  }
}
const id = (key) => who[key].me.id;

const EVENT_SIDE = {
  CONTRACT_SIGNED: "BUYER",
  KICKOFF_CONFIRMED: "BUYER",
  REQUIREMENTS_APPROVED: "BUYER",
  UAT_PASSED: "BUYER",
  ACCEPTANCE: "BUYER",
  DELIVERY: "SUPPLIER",
  INVOICE: "SUPPLIER",
  GO_LIVE: "SUPPLIER",
  SERVICE_ACTIVATED: "SUPPLIER",
  SERVICE_COMPLETED: "SUPPLIER",
  WARRANTY_COMPLETED: "SUPPLIER",
};
const APPROVAL_ROLES = {
  AUTO_IF_ALL_CONDITIONS: [],
  SINGLE_BUYER_APPROVAL: ["CONTRACT_OWNER"],
  DUAL_APPROVAL: ["CONTRACT_OWNER", "SECONDARY_APPROVER"],
  FINANCE_PLUS_OWNER: ["CONTRACT_OWNER", "FINANCE_APPROVER"],
};
const sidesOf = (m) => new Set((m.eventTypes ?? []).map((event) => EVENT_SIDE[event]));

/**
 * The team a contract needs. The supplier's people carry out the milestones with the supplier's
 * documents (two people share them when the supplier has two); the buyer's contract officer
 * (LEGAL_REVIEWER, the only buyer role allowed to submit evidence) carries out the buyer's own; the
 * owner and the policy's other roles approve, never what they carry out. Finance is on every
 * contract because only FINANCE_APPROVER may order the payment of an eligible milestone.
 */
function team(contract, supplierKeys) {
  const policyRoles = APPROVAL_ROLES[contract.approvalPolicy] ?? ["CONTRACT_OWNER"];
  const needs = (m) => m.approval !== "NONE" && policyRoles.length > 0;
  const approvable = contract.milestones.filter(needs).map((m) => m.sequence);
  const rows = new Map();
  const row = (key, party, role) => {
    if (!rows.has(key)) rows.set(key, { key, userId: id(key), party, role, executes: [], approves: [] });
    return rows.get(key);
  };
  row("owner", "BUYER", "CONTRACT_OWNER").approves = approvable;
  for (const m of contract.milestones) {
    const sides = sidesOf(m);
    if (sides.size === 0 || sides.has("BUYER")) row("legal", "BUYER", "LEGAL_REVIEWER").executes.push(m.sequence);
    if (sides.has("SUPPLIER")) {
      const key = supplierKeys[m.sequence % supplierKeys.length];
      row(key, "SUPPLIER", "SUPPLIER").executes.push(m.sequence);
    }
  }
  for (const key of supplierKeys) row(key, "SUPPLIER", "SUPPLIER");
  row("finance", "BUYER", "FINANCE_APPROVER").approves = policyRoles.includes("FINANCE_APPROVER") ? approvable : [];
  if (policyRoles.includes("SECONDARY_APPROVER")) row("second", "BUYER", "SECONDARY_APPROVER").approves = approvable;
  row("legal", "BUYER", "LEGAL_REVIEWER");
  const documentsOf = (r) => [
    ...new Set(
      contract.milestones
        .filter((m) => r.executes.includes(m.sequence))
        .flatMap((m) => (m.eventTypes ?? []).filter((event) => EVENT_SIDE[event] === r.party)),
    ),
  ];
  return [...rows.values()].map((r) => ({
    userId: r.userId,
    party: r.party,
    ...(r.role ? { role: r.role } : {}),
    duties: [
      ...r.executes.map((sequence) => ({ sequence, duty: "EXECUTOR" })),
      ...r.approves.map((sequence) => ({ sequence, duty: "APPROVER" })),
    ],
    eventTypes: documentsOf(r),
  }));
}

// ── helpers ──────────────────────────────────────────────────────────────────────────────────
const { contractTemplates } = await call("GET", "/templates", who.owner.token);
const templateById = (templateId) => contractTemplates.find((t) => t.id === templateId && t.active !== false);
const templateFor = (type) =>
  contractTemplates.find((t) => t.contractType === type && t.active !== false && t.id !== "CUSTOM") ??
  contractTemplates.find((t) => t.active !== false);
const existing = new Set((await call("GET", "/contracts?pageSize=100", who.owner.token)).items.map((c) => c.title));

async function transition(token, contractId, action, extra = {}) {
  const current = await call("GET", `/contracts/${contractId}`, token);
  return call("POST", `/contracts/${contractId}/transitions`, token, { action, version: current.version, ...extra });
}

async function signAll(contract, signerKeys) {
  const sessionDoc = await call("POST", `/signing-sessions/contracts/${contract.id}/document`, who.owner.token);
  const session = await call("POST", "/signing-sessions", who.owner.token, {
    contractId: contract.id,
    ...(sessionDoc?.id ? { documentId: sessionDoc.id } : {}),
    signers: signerKeys.map((key, index) => ({
      stepNo: index + 1,
      signerUserId: id(key),
      signerName: who[key].me.displayName,
      party: index === 0 ? "BUYER" : "SUPPLIER",
      organizationId: who[key].me.organizationId,
    })),
  });
  for (const [index, key] of signerKeys.entries()) {
    const stepNo = index + 1;
    const path = `/signing-sessions/${session.id}/steps/${stepNo}`;
    const signed = await call(
      "POST",
      `${path}/sign`,
      who[key].token,
      { method: "USB_TOKEN", documentSha256: session.documentSha256 },
      { "idempotency-key": randomUUID() },
    );
    if (signed?.status !== "PENDING_PROVIDER") continue;
    const challenge = await call("GET", `${path}/challenge`, who[key].token);
    await call("POST", `${path}/challenge`, who[key].token, {
      transactionId: challenge.transactionId,
      decision: "APPROVE",
      ...(challenge.confirmationMode === "APP_APPROVAL" ? {} : { code: challenge.code ?? "1234" }),
    });
    for (let i = 0; i < 20; i++) {
      const current = await call("GET", `/signing-sessions/${session.id}`, who[key].token);
      if (current.steps?.find((step) => step.stepNo === stepNo)?.status === "SIGNED") break;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
}

// ── the sample contracts ─────────────────────────────────────────────────────────────────────
const SAMPLES = [
  { title: "Cung cấp thiết bị mạng đợt 1", type: "GOODS_SUPPLY", value: "950000000", start: "2026-12-15", end: "2027-06-30", supplier: ["phuminh"], to: "DRAFT", staffed: false },
  { title: "Dịch vụ vận hành kho Q1", type: "SERVICES", value: "350000000", start: "2027-01-05", end: "2027-03-31", supplier: ["minhlong"], to: "DRAFT", staffed: true },
  { title: "Thuê kho lạnh theo mùa", type: "SERVICES", value: "220000000", start: "2027-02-01", end: "2027-08-31", supplier: ["phuminh"], to: "DRAFT", staffed: false, template: "CUSTOM" },
  { title: "Triển khai hệ thống ERP", type: "SOFTWARE_IMPLEMENTATION", value: "980000000", start: "2026-12-20", end: "2027-09-30", supplier: ["phuminh", "phuminhSales"], to: "IN_REVIEW", policy: "FINANCE_PLUS_OWNER" },
  { title: "Bảo trì máy chủ năm 2027", type: "MAINTENANCE", value: "180000000", start: "2027-01-01", end: "2027-12-31", supplier: ["minhlong"], to: "CHANGES_REQUESTED" },
  { title: "Cung cấp vật tư văn phòng", type: "GOODS_SUPPLY", value: "800000000", start: "2026-12-12", end: "2027-05-31", supplier: ["phuminh", "phuminhSales"], to: "AGREED" },
  { title: "Dịch vụ tư vấn chuyển đổi số", type: "SERVICES", value: "420000000", start: "2026-12-18", end: "2027-04-30", supplier: ["minhlong"], to: "AGREED", policy: "DUAL_APPROVAL" },
  { title: "Cung cấp máy chủ và thiết bị lưu trữ", type: "GOODS_SUPPLY", value: "640000000", start: "2026-12-10", end: "2027-05-31", supplier: ["phuminh", "phuminhSales"], to: "ACTIVE", signer: "phuminh" },
  { title: "Dịch vụ an ninh mạng 6 tháng", type: "SERVICES", value: "270000000", start: "2026-12-10", end: "2027-06-10", supplier: ["minhlong"], to: "ACTIVE", signer: "minhlong", policy: "FINANCE_PLUS_OWNER" },
  { title: "Hợp đồng thử đã huỷ", type: "GOODS_SUPPLY", value: "90000000", start: "2026-12-10", end: "2027-02-28", supplier: ["phuminh"], to: "CANCELLED" },
];

let created = 0;
for (const s of SAMPLES) {
  if (existing.has(s.title)) {
    console.log(`skip   ${s.title}`);
    continue;
  }
  try {
    const supplierKey = s.supplier[0];
    const template = (s.template && templateById(s.template)) || templateFor(s.type);
    const body = {
      templateId: template.id,
      templateVersion: template.version ?? 1,
      title: s.title,
      type: s.type,
      supplierId: who[supplierKey].me.organizationId,
      valueVnd: s.value,
      startDate: s.start,
      endDate: s.end,
      ...(s.to === "IN_REVIEW" ? { reviewerId: id("legal") } : {}),
      signers: [
        { party: "BUYER", userId: id("owner") },
        { party: "SUPPLIER", userId: id(s.signer ?? supplierKey) },
      ],
    };
    let contract;
    try {
      contract = await call("POST", "/contracts", who.owner.token, s.policy ? { ...body, approvalPolicy: s.policy } : body);
    } catch (error) {
      if (!s.policy || error.status !== 422) throw error;
      console.log(`note   ${s.title}: policy ${s.policy} not allowed at this value, the template's is used`);
      contract = await call("POST", "/contracts", who.owner.token, body);
    }
    if (s.to !== "DRAFT" || s.staffed) {
      contract = await call("PUT", `/contracts/${contract.id}/members`, who.owner.token, {
        version: contract.version,
        members: team(contract, s.supplier),
      });
    }
    if (s.to === "CANCELLED") {
      await transition(who.owner.token, contract.id, "CANCEL");
    } else if (s.to !== "DRAFT") {
      await transition(who.owner.token, contract.id, "SUBMIT_REVIEW");
      const supplierToken = who[supplierKey].token;
      if (s.to === "CHANGES_REQUESTED")
        await transition(supplierToken, contract.id, "REQUEST_CHANGES", { reason: "Đề nghị giảm tỷ lệ thanh toán đợt đầu." });
      if (s.to === "AGREED" || s.to === "ACTIVE") {
        await transition(supplierToken, contract.id, "CONFIRM");
        await transition(who.owner.token, contract.id, "CONFIRM");
      }
      if (s.to === "ACTIVE") await signAll(contract, ["owner", s.signer ?? supplierKey]);
    }
    const final = await call("GET", `/contracts/${contract.id}`, who.owner.token);
    console.log(`create ${final.code}  ${final.state.padEnd(18)} ${s.title}`);
    created++;
  } catch (error) {
    console.log(`FAILED ${s.title}: ${error.message}${error.errors ? " " + JSON.stringify(error.errors) : ""}`);
  }
}
console.log(`done: ${created} created`);
