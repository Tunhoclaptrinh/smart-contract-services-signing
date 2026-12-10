// End-to-end rule check on a freshly seeded stack (writes data: signs, submits, approves, pays,
// disputes). Run on a scratch stack, then reseed: node scripts/check-flows.mjs [gatewayUrl]
// Uses the demo accounts and the 10 contracts of scripts/seed-demo.mjs.
import { createHash, randomUUID } from "node:crypto";
const G = process.argv[2] ?? process.env.G ?? "http://127.0.0.1:3000/api/v1";
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
};
async function req(method, path, token, body, headers = {}) {
  const isForm = body instanceof FormData;
  const res = await fetch(G + path, {
    method,
    headers: { ...(isForm ? {} : { "content-type": "application/json" }), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, data: json.data ?? json, code: json.code };
}
const tok = {};
const me = {};
for (const [k, email] of Object.entries({ owner: "owner@novaan.vn", pm: "pm2@novaan.vn", finance: "finance@novaan.vn", second: "second@novaan.vn", legal: "legal@novaan.vn", controller: "controller@novaan.vn", auditor: "auditor@scw.vn", phuminh: "supplier@phuminh.vn", sales: "sales@phuminh.vn", minhlong: "supplier@minhlong.vn" })) {
  const r = await req("POST", "/auth/demo-login", null, { email });
  tok[k] = r.data.token;
  me[k] = (await req("GET", "/auth/me", tok[k])).data;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const C = async (code) => (await req("GET", `/contracts/${code}`, tok.owner)).data;
const codeOf = async (title) => (await req("GET", "/contracts?pageSize=100", tok.owner)).data.items.find((c) => c.title === title)?.id;

// ── A. Signing order ─────────────────────────────────────────────────────────────────────────
{
  const id = await codeOf("Cung cấp vật tư văn phòng");
  const doc = await req("POST", `/signing-sessions/contracts/${id}/document`, tok.owner);
  check("A0 owner prepares the signing PDF", doc.status < 300, `${doc.status} ${doc.code ?? ""}`);
  const bySupplier = await req("POST", "/signing-sessions", tok.phuminh, { contractId: id, documentId: doc.data.id, signers: [] });
  check("A1 supplier cannot start the signing session", bySupplier.status >= 400, `${bySupplier.status} ${bySupplier.code ?? ""}`);
  const s = await req("POST", "/signing-sessions", tok.owner, {
    contractId: id,
    documentId: doc.data.id,
    signers: [
      { stepNo: 1, signerUserId: me.owner.id, signerName: me.owner.displayName, party: "BUYER", organizationId: me.owner.organizationId },
      { stepNo: 2, signerUserId: me.phuminh.id, signerName: me.phuminh.displayName, party: "SUPPLIER", organizationId: me.phuminh.organizationId },
    ],
  });
  check("A2 owner starts the session", s.status < 300, `${s.status} ${s.code ?? ""}`);
  const session = s.data;
  const sign = (k, n) => req("POST", `/signing-sessions/${session.id}/steps/${n}/sign`, tok[k], { method: "USB_TOKEN", documentSha256: session.documentSha256 }, { "idempotency-key": randomUUID() });
  let r = await sign("phuminh", 2);
  check("A3 supplier cannot sign turn 2 before turn 1", r.status >= 400, `${r.status} ${r.code ?? ""}`);
  r = await sign("phuminh", 1);
  check("A4 supplier cannot sign the buyer's turn", r.status >= 400, `${r.status} ${r.code ?? ""}`);
  r = await sign("legal", 1);
  check("A5 a non-signer (legal) cannot sign", r.status >= 400, `${r.status} ${r.code ?? ""}`);
  const approveDevice = async (k, n) => {
    const res = await sign(k, n);
    if (res.data?.status === "PENDING_PROVIDER") {
      const ch = (await req("GET", `/signing-sessions/${session.id}/steps/${n}/challenge`, tok[k])).data;
      await req("POST", `/signing-sessions/${session.id}/steps/${n}/challenge`, tok[k], { transactionId: ch.transactionId, decision: "APPROVE", ...(ch.confirmationMode === "APP_APPROVAL" ? {} : { code: ch.code ?? "1234" }) });
    }
    for (let i = 0; i < 20; i++) {
      const cur = (await req("GET", `/signing-sessions/${session.id}`, tok[k])).data;
      if (cur.steps?.find((x) => x.stepNo === n)?.status === "SIGNED") return true;
      await sleep(500);
    }
    return false;
  };
  check("A6 owner signs turn 1 (USB token + PIN)", await approveDevice("owner", 1));
  check("A7 contract is not in force after one signature", (await C(id)).state !== "ACTIVE", (await C(id)).state);
  r = await sign("owner", 2);
  check("A8 owner cannot sign the supplier's turn", r.status >= 400, `${r.status} ${r.code ?? ""}`);
  check("A9 supplier signs turn 2", await approveDevice("phuminh", 2));
  await sleep(1500);
  check("A10 contract ACTIVE after both signatures", (await C(id)).state === "ACTIVE", (await C(id)).state);
  let ex;
  for (let i = 0; i < 15 && !(ex = (await req("GET", `/executions/${id}`, tok.owner)).data?.milestones); i++) await sleep(1000);
  check("A11 execution opened the milestones", !!ex?.length, `${ex?.length ?? 0} milestones`);
}

// ── A'. Rejecting a turn ─────────────────────────────────────────────────────────────────────
{
  const id = await codeOf("Dịch vụ tư vấn chuyển đổi số");
  const doc = await req("POST", `/signing-sessions/contracts/${id}/document`, tok.owner);
  const s = await req("POST", "/signing-sessions", tok.owner, {
    contractId: id,
    documentId: doc.data?.id,
    signers: [
      { stepNo: 1, signerUserId: me.owner.id, signerName: me.owner.displayName, party: "BUYER", organizationId: me.owner.organizationId },
      { stepNo: 2, signerUserId: me.minhlong.id, signerName: me.minhlong.displayName, party: "SUPPLIER", organizationId: me.minhlong.organizationId },
    ],
  });
  let rej = await req("POST", `/signing-sessions/${s.data?.id}/steps/1/reject`, tok.owner, { reason: "x" }, { "idempotency-key": randomUUID() });
  check("A12a the session creator cannot reject (they cancel instead)", rej.status >= 400, `${rej.status} ${rej.code ?? ""}`);
  rej = await req("POST", `/signing-sessions/${s.data?.id}/steps/2/reject`, tok.minhlong, { reason: "x" }, { "idempotency-key": randomUUID() });
  check("A12b the supplier cannot reject before their turn", rej.status >= 400, `${rej.status} ${rej.code ?? ""}`);
  {
    const st = await req("POST", `/signing-sessions/${s.data?.id}/steps/1/sign`, tok.owner, { method: "USB_TOKEN", documentSha256: s.data.documentSha256 }, { "idempotency-key": randomUUID() });
    if (st.data?.status === "PENDING_PROVIDER") {
      const ch = (await req("GET", `/signing-sessions/${s.data.id}/steps/1/challenge`, tok.owner)).data;
      await req("POST", `/signing-sessions/${s.data.id}/steps/1/challenge`, tok.owner, { transactionId: ch.transactionId, decision: "APPROVE", ...(ch.confirmationMode === "APP_APPROVAL" ? {} : { code: ch.code ?? "1234" }) });
    }
    for (let i = 0; i < 20; i++) {
      const cur = (await req("GET", `/signing-sessions/${s.data.id}`, tok.owner)).data;
      if (cur.steps?.find((x) => x.stepNo === 1)?.status === "SIGNED") break;
      await sleep(500);
    }
  }
  rej = await req("POST", `/signing-sessions/${s.data?.id}/steps/2/reject`, tok.minhlong, { reason: "Sai số tiền đợt 2, cần sửa lại." }, { "idempotency-key": randomUUID() });
  check("A12 the supplier rejects their turn with a reason", rej.status < 300, `${rej.status} ${rej.code ?? ""}`);
  const ses = (await req("GET", `/signing-sessions/${s.data?.id}`, tok.owner)).data;
  check("A12c the session shows changes required", /CHANGES|REJECT/.test(JSON.stringify(ses.status)), ses.status);
  await sleep(1500);
  const after = await C(id);
  check("A13 a rejected signing does not put the contract in force", after.state !== "ACTIVE", after.state);
}

// ── B. Evidence and approval (single approval) ───────────────────────────────────────────────
const exec = async (title) => {
  const id = await codeOf(title);
  return { id, ms: (await req("GET", `/executions/${id}`, tok.owner)).data.milestones };
};
async function evidence(k, milestone, eventType, extra = {}) {
  const content = `%PDF-1.4\n% demo ${eventType} ${milestone.id} ${Date.now()}\n%%EOF\n`;
  const form = new FormData();
  form.set("milestoneId", milestone.id);
  form.set("eventType", eventType);
  form.set("file", new Blob([content], { type: "application/pdf" }), `${eventType}.pdf`);
  const up = await req("POST", "/documents/evidence", tok[k], form);
  if (up.status >= 300) return up;
  return req("POST", `/milestones/${milestone.id}/evidence`, tok[k], { eventType, fileName: `${eventType}.pdf`, sha256: up.data.sha256 ?? createHash("sha256").update(content).digest("hex"), mediaType: "application/pdf", documentId: up.data.id, ...extra });
}
const needs = (m, side) => (m.pending ?? []).filter((p) => p.kind === "EVIDENCE" && p.state === "BLOCKING" && (!side || p.side === side)).map((p) => p.subject);
async function evidenceAll(k, milestone, types, extraOf = () => ({})) {
  const items = [];
  for (const eventType of types) {
    const content = `%PDF-1.4\n% demo ${eventType} ${milestone.id} ${Date.now()}\n%%EOF\n`;
    const form = new FormData();
    form.set("milestoneId", milestone.id);
    form.set("eventType", eventType);
    form.set("file", new Blob([content], { type: "application/pdf" }), `${eventType}.pdf`);
    const up = await req("POST", "/documents/evidence", tok[k], form);
    if (up.status >= 300) return up;
    items.push({ eventType, fileName: `${eventType}.pdf`, sha256: up.data.sha256, mediaType: "application/pdf", documentId: up.data.id, ...extraOf(eventType) });
  }
  return req("POST", `/milestones/${milestone.id}/evidence/batch`, tok[k], { items });
}
const status = async (m) => (await req("GET", `/milestones/${m.id}`, tok.owner)).data;
{
  const { ms } = await exec("Cung cấp máy chủ và thiết bị lưu trữ");
  const m1 = ms.find((m) => m.sequence === 1);
  let r = await evidence("phuminh", m1, "KICKOFF_CONFIRMED");
  check("B1 supplier cannot submit the buyer's kickoff document", r.status >= 400, `${r.status} ${r.code ?? ""}`);
  r = await evidence("owner", m1, "KICKOFF_CONFIRMED");
  check("B2 the approver (owner) cannot submit evidence", r.status >= 400, `${r.status} ${r.code ?? ""}`);
  if (needs(m1, "BUYER").length) {
    r = await evidenceAll("legal", m1, needs(m1, "BUYER"));
    check(`B3 contract officer submits ${needs(m1, "BUYER")}`, r.status < 300, `${r.status} ${r.code ?? ""}`);
  }
  r = await req("POST", `/milestones/${m1.id}/approvals`, tok.legal, { note: "tự duyệt" });
  check("B4 the executor (legal) cannot approve", r.status >= 400, `${r.status} ${r.code ?? ""}`);
  r = await req("POST", `/milestones/${m1.id}/approvals`, tok.pm, { note: "x" });
  check("B4b an owner who is not on the contract cannot approve", r.status >= 400, `${r.status} ${r.code ?? ""}`);
  r = await req("POST", `/milestones/${m1.id}/approvals`, tok.phuminh, { note: "x" });
  check("B5 the supplier cannot approve", r.status >= 400, `${r.status} ${r.code ?? ""}`);
  let st;
  for (let i = 0; i < 12; i++) {
    st = await status(m1);
    if (/APPROVAL|WAITING_APPROVAL|EVALUATED|ELIGIBLE/.test(st.status)) break;
    await sleep(1000);
  }
  r = await req("POST", `/milestones/${m1.id}/approvals`, tok.owner, { note: "Đã đối chiếu biên bản khởi động." });
  check("B6 owner approves", r.status < 300, `${r.status} ${r.code ?? ""} (milestone was ${st?.status})`);
  r = await req("POST", `/milestones/${m1.id}/approvals`, tok.owner, { note: "lần hai" });
  check("B7 a second approval by the same person is refused", r.status >= 400, `${r.status} ${r.code ?? ""}`);
  for (let i = 0; i < 15; i++) {
    st = await status(m1);
    if (/ELIGIBLE/.test(st.status)) break;
    await sleep(1000);
  }
  check("B8 milestone becomes eligible for payment", /ELIGIBLE/.test(st.status), st.status);

  // ── E. Payment ──
  r = await req("POST", "/payment-orders", tok.phuminh, { milestoneId: m1.id }, { "Idempotency-Key": `pay-${randomUUID()}` });
  check("E1 the supplier cannot create a payment order", r.status >= 400, `${r.status} ${r.code ?? ""}`);
  let order;
  for (const k of ["finance", "owner", "controller"]) {
    r = await req("POST", "/payment-orders", tok[k], { milestoneId: m1.id }, { "Idempotency-Key": `pay-${randomUUID()}` });
    if (r.status < 300) {
      order = r.data;
      check(`E2 ${k} creates the payment order`, true, `${r.status} amount=${order.amountVnd}`);
      break;
    }
  }
  if (!order) check("E2 someone in the buyer company creates the payment order", false, `${r.status} ${r.code}`);
  if (order) {
    const dup = await req("POST", "/payment-orders", tok.finance, { milestoneId: m1.id }, { "Idempotency-Key": `pay-${randomUUID()}` });
    check("E3 a second order for the same milestone is refused", dup.status >= 400 || dup.data?.id === order.id, `${dup.status} ${dup.code ?? ""}`);
    let t;
    for (const k of ["finance", "owner", "controller"]) {
      t = await req("POST", `/payment-orders/${order.id}/bank-transfers`, tok[k]);
      if (t.status < 300 || t.status === 202) {
        check(`E4 ${k} sends the transfer`, true, `${t.status} ${t.data?.status ?? ""}`);
        break;
      }
    }
    await sleep(6500);
    const rec = await req("POST", `/payment-orders/${order.id}/bank-transfers/reconcile`, tok.finance);
    const tr = (await req("GET", `/payment-orders/${order.id}/bank-transfers`, tok.finance)).data;
    check("E5 reconcile gives a final bank answer", /SETTLED|FAILED/.test(JSON.stringify(tr)), `reconcile ${rec.status}; transfer ${JSON.stringify(tr).slice(0, 160)}`);
  }
}

// ── C. Dispute ───────────────────────────────────────────────────────────────────────────────
{
  const { ms } = await exec("Cung cấp máy chủ và thiết bị lưu trữ");
  const m2 = ms.find((m) => m.sequence === 2);
  const executor = (m2.executors ?? []).length ? null : null;
  let r;
  {
    const amount = m2.plannedVnd ?? m2.amounts?.plannedVnd;
    const extraOf = (ev) => (ev === "INVOICE" ? { invoice: { symbol: "1C26TPM", number: String(Date.now()).slice(-7), issueDate: "2026-12-10", sellerTaxCode: "0101234567", buyerTaxCode: "0109876543", netVnd: amount, vatRatePct: "0", vatVnd: "0", amountVnd: amount } } : {});
    r = await evidenceAll("phuminh", m2, needs(m2, "SUPPLIER"), extraOf);
    check(`C1 supplier submits ${needs(m2, "SUPPLIER")} together`, r.status < 300, `${r.status} ${r.code ?? ""} ${JSON.stringify(r.data?.errors ?? "").slice(0, 160)}`);
  }
  r = await req("POST", `/milestones/${m2.id}/disputes`, tok.finance, { note: "x" });
  check("C2 finance cannot open a dispute", r.status >= 400, `${r.status} ${r.code ?? ""}`);
  r = await req("POST", `/milestones/${m2.id}/disputes`, tok.owner, { note: "Số lượng giao thiếu 2 máy chủ so với biên bản." });
  check("C3 owner opens a dispute", r.status < 300, `${r.status} ${r.code ?? ""}`);
  await sleep(1000);
  const held = await status(m2);
  check("C4 the disputed milestone is on hold", /DISPUTE|HOLD/.test(held.status), held.status);
  r = await req("POST", "/payment-orders", tok.finance, { milestoneId: m2.id }, { "Idempotency-Key": `pay-${randomUUID()}` });
  check("C5 no payment order while disputed", r.status >= 400, `${r.status} ${r.code ?? ""}`);
  const disputes = (await req("GET", `/milestones/${m2.id}/disputes`, tok.owner)).data;
  const d = (Array.isArray(disputes) ? disputes : disputes.items ?? [])[0];
  r = await req("POST", `/disputes/${d?.id}/resolution`, tok.phuminh, { option: "RESOLVE", note: "x" });
  check("C6 the supplier cannot resolve the dispute", r.status >= 400, `${r.status} ${r.code ?? ""}`);
  r = await req("POST", `/disputes/${d?.id}/resolution`, tok.controller, { option: "RESOLVE", note: "x" });
  check("C7 the controller cannot resolve a dispute (only owner or contract officer)", r.status >= 400, `${r.status} ${r.code ?? ""}`);
  r = await req("POST", `/disputes/${d?.id}/resolution`, tok.legal, { option: "REQUEST_INFO", note: "Gửi biên bản giao bổ sung." });
  check("C7b the contract officer asks for more information", r.status < 300, `${r.status} ${r.code ?? ""}`);
  r = await req("POST", `/disputes/${d?.id}/resolution`, tok.owner, { option: "RESOLVE", note: "Nhà cung cấp đã giao bổ sung, đối chiếu khớp." });
  check("C8 the owner resolves it", r.status < 300, `${r.status} ${r.code ?? ""}`);
  await sleep(1500);
  const back = await status(m2);
  check("C9 the milestone leaves the dispute hold", !/DISPUTE/.test(back.status), back.status);
}

// ── D. Two approvals (finance + owner) ───────────────────────────────────────────────────────
{
  const { ms } = await exec("Dịch vụ an ninh mạng 6 tháng");
  const m1 = ms.find((m) => m.sequence === 1);
  for (const ev of needs(m1, "BUYER")) {
    const r = await evidence("legal", m1, ev);
    check(`D1 executor submits ${ev}`, r.status < 300, `${r.status} ${r.code ?? ""}`);
  }
  await sleep(3000);
  let r = await req("POST", `/milestones/${m1.id}/approvals`, tok.owner, { note: "Chủ hợp đồng duyệt." });
  check("D2 owner approves first", r.status < 300, `${r.status} ${r.code ?? ""}`);
  await sleep(2000);
  let st = await status(m1);
  check("D3 still not payable with only the owner's approval", !/ELIGIBLE/.test(st.status), st.status);
  r = await req("POST", `/milestones/${m1.id}/approvals`, tok.second, { note: "x" });
  check("D4 a role the policy does not name (second approver) cannot approve", r.status >= 400, `${r.status} ${r.code ?? ""}`);
  r = await req("POST", `/milestones/${m1.id}/approvals`, tok.finance, { note: "Kế toán duyệt." });
  check("D5 finance approves second", r.status < 300, `${r.status} ${r.code ?? ""}`);
  for (let i = 0; i < 15; i++) {
    st = await status(m1);
    if (/ELIGIBLE/.test(st.status)) break;
    await sleep(1000);
  }
  check("D6 payable after both approvals", /ELIGIBLE/.test(st.status), st.status);
}

// ── F. Exception and audit ───────────────────────────────────────────────────────────────────
{
  const { ms } = await exec("Dịch vụ an ninh mạng 6 tháng");
  const m2 = ms.find((m) => m.sequence === 2);
  const ws = (await req("GET", `/milestones/${m2.id}/exceptions`, tok.controller)).data;
  check("F1 the exception workspace opens for the controller", !!ws && typeof ws === "object", `canDecide=${ws?.canDecide} candidates=${ws?.candidates?.length}`);
  const queue = await req("GET", "/exceptions", tok.controller);
  check("F2 the controller reads the exception queue", queue.status < 300, `${queue.status}`);
  const q2 = await req("GET", "/exceptions", tok.phuminh);
  check("F3 the supplier cannot read the exception queue", q2.status >= 400, `${q2.status} ${q2.code ?? ""}`);
  const v = await req("GET", "/audit/verify", tok.auditor);
  check("F4 the audit chain verifies", v.status < 300 && JSON.stringify(v.data).match(/true|VALID|OK/i), JSON.stringify(v.data).slice(0, 120));
  const w = await req("POST", "/audit/anchors", tok.phuminh, {});
  check("F5 the supplier cannot anchor the audit chain", w.status >= 400, `${w.status}`);
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} pass`);
process.exit(failed.length ? 1 : 0);
