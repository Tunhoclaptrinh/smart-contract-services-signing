// Fills a running stack with sample contracts in every state through the gateway.
// Usage: node scripts/seed-demo.mjs [http://127.0.0.1:3000/api/v1]
// Safe to run twice: contracts whose title already exists are skipped.
const BASE = process.argv[2] ?? process.env.SEED_BASE_URL ?? "http://127.0.0.1:3000/api/v1";

async function call(method, path, token, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(`${method} ${path} -> ${res.status} ${json.detail ?? json.title ?? ""}`);
    err.errors = json.errors;
    throw err;
  }
  return json.data;
}

const demoLogin = async (email) => (await call("POST", "/auth/demo-login", null, { email })).token;
const me = (token) => call("GET", "/auth/me", token);

const owner = await demoLogin("owner@novaan.vn");
const controller = await demoLogin("controller@novaan.vn");
const supplier = await demoLogin("supplier@phuminh.vn");
const [ownerMe, controllerMe, supplierMe] = await Promise.all([owner, controller, supplier].map(me));

const { contractTemplates } = await call("GET", "/templates", owner);
const templateFor = (type) =>
  contractTemplates.find((t) => t.contractType === type && t.active !== false) ??
  contractTemplates.find((t) => t.active !== false);

const existing = new Set((await call("GET", "/contracts?pageSize=100", owner)).items.map((c) => c.title));

const SAMPLES = [
  { title: "Cung cấp thiết bị mạng đợt 1", type: "GOODS_SUPPLY", valueVnd: "1200000000", start: "2026-12-15", end: "2027-06-30", end_state: "DRAFT" },
  { title: "Dịch vụ vận hành kho Q1", type: "SERVICES", valueVnd: "350000000", start: "2027-01-05", end: "2027-03-31", end_state: "DRAFT" },
  { title: "Triển khai hệ thống ERP", type: "SOFTWARE_IMPLEMENTATION", valueVnd: "2500000000", start: "2026-12-20", end: "2027-09-30", end_state: "IN_REVIEW" },
  { title: "Bảo trì máy chủ năm 2027", type: "MAINTENANCE", valueVnd: "180000000", start: "2027-01-01", end: "2027-12-31", end_state: "CHANGES_REQUESTED" },
  { title: "Cung cấp vật tư văn phòng", type: "GOODS_SUPPLY", valueVnd: "800000000", start: "2026-12-12", end: "2027-05-31", end_state: "AGREED" },
  { title: "Dịch vụ tư vấn chuyển đổi số", type: "SERVICES", valueVnd: "420000000", start: "2026-12-18", end: "2027-04-30", end_state: "AGREED" },
  { title: "Hợp đồng thử đã huỷ", type: "GOODS_SUPPLY", valueVnd: "90000000", start: "2026-12-10", end: "2027-02-28", end_state: "CANCELLED" },
];

async function transition(token, id, action, extra = {}) {
  const current = await call("GET", `/contracts/${id}`, token);
  return call("POST", `/contracts/${id}/transitions`, token, { action, version: current.version, ...extra });
}

let created = 0;
for (const s of SAMPLES) {
  if (existing.has(s.title)) {
    console.log(`skip   ${s.title}`);
    continue;
  }
  const template = templateFor(s.type);
  let contract = await call("POST", "/contracts", owner, {
    templateId: template.id,
    templateVersion: template.version ?? 1,
    title: s.title,
    type: s.type,
    supplierId: supplierMe.organizationId,
    valueVnd: s.valueVnd,
    startDate: s.start,
    endDate: s.end,
    signers: [
      { party: "BUYER", userId: ownerMe.id },
      { party: "SUPPLIER", userId: supplierMe.id },
    ],
  });
  const sequences = contract.milestones.map((m) => m.sequence);
  const duties = (duty) => sequences.map((sequence) => ({ sequence, duty }));
  if (s.end_state !== "DRAFT") {
    contract = await call("PUT", `/contracts/${contract.id}/members`, owner, {
      version: contract.version,
      members: [
        { userId: ownerMe.id, party: "BUYER", role: "CONTRACT_OWNER", duties: duties("EXECUTOR") },
        { userId: controllerMe.id, party: "BUYER", role: "ADMIN_AUDITOR", duties: duties("APPROVER") },
        { userId: supplierMe.id, party: "SUPPLIER", role: "SUPPLIER", duties: duties("EXECUTOR") },
      ],
    });
    if (s.end_state === "CANCELLED") {
      await transition(owner, contract.id, "CANCEL");
    } else {
      await transition(owner, contract.id, "SUBMIT_REVIEW");
      if (s.end_state === "CHANGES_REQUESTED")
        await transition(supplier, contract.id, "REQUEST_CHANGES", { reason: "Đề nghị giảm tỷ lệ thanh toán đợt đầu." });
      if (s.end_state === "AGREED") {
        await transition(supplier, contract.id, "CONFIRM");
        await transition(owner, contract.id, "CONFIRM");
      }
    }
  }
  const final = await call("GET", `/contracts/${contract.id}`, owner);
  console.log(`create ${final.code}  ${final.state.padEnd(18)} ${s.title}`);
  created++;
}
console.log(`done: ${created} created`);
