// Read-only: node scripts/check-deadends.mjs [gatewayUrl] [email...]
// Finds dead ends on a running stack: an open contract or milestone that nobody has as "my turn".
// The task inbox (`GET /tasks`, group MINE) is what the web shows under "Việc cần làm", so a
// milestone missing from every account's MINE is a screen with nothing to press.
const G = process.argv[2] ?? process.env.G ?? "http://127.0.0.1:3000/api/v1";
const EMAILS = process.argv.slice(3).length
  ? process.argv.slice(3)
  : [
      "owner@novaan.vn", "pm2@novaan.vn", "finance@novaan.vn", "second@novaan.vn", "legal@novaan.vn",
      "controller@novaan.vn", "supplier@phuminh.vn", "sales@phuminh.vn", "admin@phuminh.vn",
      "supplier@minhlong.vn",
    ];
const call = async (method, path, token, body) => {
  const res = await fetch(G + path, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, data: json.data ?? json };
};
const DONE = new Set(["PAID", "SETTLED", "PAYMENT_SETTLED", "CLOSED", "CANCELLED", "COMPLETED", "RELEASED"]);

const people = [];
for (const email of EMAILS) {
  const login = await call("POST", "/auth/demo-login", null, { email });
  if (!login.data?.token) continue;
  const token = login.data.token;
  const me = (await call("GET", "/auth/me", token)).data;
  const tasks = [];
  for (let page = 1; page < 20; page++) {
    const r = (await call("GET", `/tasks?page=${page}&limit=100`, token)).data;
    if (!r?.items) break;
    tasks.push(...r.items);
    if (page >= (r.totalPages ?? 1)) break;
  }
  people.push({ email, token, me, tasks });
}
const mine = new Map();
for (const p of people)
  for (const t of p.tasks.filter((x) => x.group === "MINE"))
    mine.set(t.milestoneId, [...(mine.get(t.milestoneId) ?? []), `${p.email}:${t.kind}`]);

const problems = [];
const seen = new Set();
for (const p of people) {
  const list = (await call("GET", "/executions?limit=100", p.token)).data?.items ?? [];
  for (const c of list) {
    if (seen.has(c.id)) continue;
    seen.add(c.id);
    const ex = (await call("GET", `/executions/${c.id}`, p.token)).data;
    for (const m of ex?.milestones ?? []) {
      if (DONE.has(m.status)) continue;
      const who = mine.get(m.id);
      const line = `${c.id} MS${m.sequence} ${m.status}`;
      if (who) console.log(`ok    ${line}  ← ${who.join(", ")}`);
      else {
        problems.push(line);
        console.log(`STUCK ${line}  pending=${JSON.stringify((m.pending ?? []).filter((x) => x.state !== "DONE").map((x) => [x.kind, x.subject, x.side, x.state]))}`);
      }
    }
  }
}

// Contracts not yet in force: each open state names who acts next.
const owner = people.find((p) => p.email === "owner@novaan.vn");
const contracts = (await call("GET", "/contracts?pageSize=100", owner.token)).data?.items ?? [];
for (const c of contracts) {
  const full = (await call("GET", `/contracts/${c.id}`, owner.token)).data;
  const state = full.state ?? c.state;
  const members = full.members ?? [];
  const has = (pred) => members.some(pred);
  let ok = true;
  let why = "";
  if (state === "IN_REVIEW") (ok = !!full.reviewerId || has((m) => m.party === "SUPPLIER")), (why = "reviewer or supplier");
  if (state === "AGREED" || state === "SIGNING") (ok = (full.signers ?? []).length > 0 && (full.signers ?? []).every((s) => has((m) => m.userId === s.userId))), (why = "every signer a member");
  if (["DRAFT", "CHANGES_REQUESTED"].includes(state)) (ok = has((m) => m.userId === full.createdBy || m.role === "CONTRACT_OWNER")), (why = "an owner to edit");
  if (["DRAFT", "CHANGES_REQUESTED", "IN_REVIEW", "AGREED"].includes(state)) {
    const fin = has((m) => m.party === "BUYER" && m.role === "FINANCE_APPROVER");
    if (!fin) console.log(`warn  ${c.code ?? c.id} ${state}: no finance approver yet (sending will be refused)`);
  }
  if (!ok) problems.push(`${c.code ?? c.id} ${state}: needs ${why}`);
  console.log(`${ok ? "ok   " : "STUCK"} ${c.code ?? c.id} ${state} ${c.title}`);
}

console.log(`\n${problems.length ? problems.length + " dead end(s)" : "no dead end"}`);
process.exit(problems.length ? 1 : 0);
