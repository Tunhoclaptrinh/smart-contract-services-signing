// Imports the competition Data Pack (contracts, milestones, parties) into execution as signed
// contract packages (SCW_CONTRACT_PACKAGE_V1) through the gateway.
// Usage: node scripts/seed-datapack.mjs <path to 01_data> [http://127.0.0.1:3000/api/v1]
// Needs the demo SYSTEM_ADMIN account. Repeated runs are safe: imported contracts answer 409.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const DIR = process.argv[2];
const BASE = process.argv[3] ?? process.env.SEED_BASE_URL ?? "http://127.0.0.1:3000/api/v1";
if (!DIR) {
  console.error("usage: node scripts/seed-datapack.mjs <01_data folder> [base url]");
  process.exit(2);
}

function parseCsv(text) {
  const rows = [];
  let row = [], field = "", quoted = false;
  const input = text.replace(/^﻿/, "");
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quoted) {
      if (c === '"' && input[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n") { row.push(field.replace(/\r$/, "")); rows.push(row); row = []; field = ""; }
    else field += c;
  }
  if (field || row.length) { row.push(field.replace(/\r$/, "")); rows.push(row); }
  const [head, ...body] = rows;
  return body.filter((r) => r.length === head.length).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}
const table = (name) => parseCsv(readFileSync(join(DIR, name), "utf8"));

// "258.00" million VND -> "258000000" VND, with integer arithmetic only.
function millionToVnd(value) {
  const [whole, frac = ""] = String(value).trim().split(".");
  const cents = (frac + "000000").slice(0, 6);
  return (BigInt(whole || "0") * 1_000_000n + BigInt(cents)).toString();
}
const list = (v) => String(v ?? "").split(";").map((s) => s.trim()).filter(Boolean);

const contracts = table("contracts.csv");
const milestones = table("milestones.csv");
const parties = new Map(table("parties.csv").map((p) => [p.party_id, p]));
const approvers = table("parties.csv").filter((p) => p.party_type === "APPROVER");

const IDENTITY_USER = { B010: "u-owner", S015: "u-supplier" };

async function call(method, path, token, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}
const login = await call("POST", "/auth/demo-login", null, { email: "sysadmin@scw.vn" });
const token = login.json?.data?.token;
if (!token) throw new Error("demo login of sysadmin@scw.vn failed");

let imported = 0, skipped = 0, failed = 0;
for (const c of contracts) {
  const ms = milestones.filter((m) => m.contract_id === c.contract_id).sort((a, b) => a.milestone_sequence - b.milestone_sequence);
  const valueVnd = millionToVnd(c.contract_value_vnd_mn);
  const planned = ms.map((m) => millionToVnd(m.planned_payment_vnd_mn));
  const drift = BigInt(valueVnd) - planned.reduce((s, v) => s + BigInt(v), 0n);
  if (drift !== 0n && ms.length) planned[planned.length - 1] = (BigInt(planned[planned.length - 1]) + drift).toString();

  const buyer = parties.get(c.buyer_id), supplier = parties.get(c.supplier_id);
  const buyerApprover = approvers.find((a) => a.parent_party_id === c.buyer_id);
  const members = [
    { userId: IDENTITY_USER[c.buyer_id] ?? buyerApprover?.party_id ?? `u-${c.buyer_id}`, side: "BUYER", duty: "APPROVER" },
    { userId: IDENTITY_USER[c.supplier_id] ?? `u-${c.supplier_id}`, side: "SUPPLIER", duty: "EXECUTOR" },
  ];
  const sealedAt = `${c.signing_date}T04:00:00Z`;
  const pkg = {
    schema: "SCW_CONTRACT_PACKAGE_V1",
    contract: {
      id: c.contract_id, code: c.contract_id, title: c.contract_title, type: c.contract_type,
      valueVnd, start: c.start_date, end: c.end_date, approvalPolicy: c.approval_policy,
    },
    parties: {
      buyer: { id: c.buyer_id, name: buyer?.party_name ?? c.buyer_id },
      supplier: { id: c.supplier_id, name: supplier?.party_name ?? c.supplier_id },
    },
    members,
    milestones: ms.map((m, i) => ({
      sequence: Number(m.milestone_sequence), type: m.milestone_type, due: m.due_date,
      percent: m.payment_percent, plannedVnd: planned[i], requiredEvents: list(m.required_event_types),
      approvalRoles: list(m.required_approval_roles),
      graceDays: Number(m.grace_period_days || 0), penaltyRatePct: m.penalty_rate_pct_per_day,
      maxPenaltyPct: m.max_penalty_pct, latePenalty: m.late_penalty_applicable === "TRUE",
    })),
    document: { id: `CTR-${c.contract_id}`, sha256: createHash("sha256").update(c.contract_id).digest("hex"), sealedAt },
    signatures: [
      { step: 1, signerId: members[0].userId, signedAt: `${c.signing_date}T03:00:00Z`, level: "SIMULATED" },
      { step: 2, signerId: members[1].userId, signedAt: `${c.signing_date}T03:30:00Z`, level: "SIMULATED" },
    ],
    ruleSet: { id: c.rule_set_id, version: "1" },
  };
  const res = await call("POST", "/contract-imports", token, pkg);
  if (res.status === 201) imported++;
  else if (res.status === 409) skipped++;
  else { failed++; console.log(`fail ${c.contract_id} -> ${res.status} ${res.json.detail ?? res.json.title ?? ""}`); }
}
console.log(`data pack: ${imported} imported, ${skipped} already there, ${failed} failed (of ${contracts.length})`);
