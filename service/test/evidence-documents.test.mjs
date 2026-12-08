import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { signActorToken } from "../../packages/nest-common/dist/index.js";
const root = fileURLToPath(new URL("../..", import.meta.url));
const data = mkdtempSync(join(tmpdir(), "signing-evidence-"));
const actor = (id, role, organizationId) => ({
  id,
  role,
  organizationId,
  email: id + "@example.test",
  displayName: id,
  roleChipOrganization: organizationId,
  partyId: null,
  title: "",
  permissions: [],
});
const supplier = actor("supplier", "SUPPLIER", "S1"),
  buyer = actor("buyer", "CONTRACT_OWNER", "B1"),
  stranger = actor("stranger", "CONTRACT_OWNER", "B2"),
  colleague = actor("colleague", "SUPPLIER", "S1");
const tokens = new Map(
  [supplier, buyer, stranger, colleague].map((a) => [a.id, signActorToken(a)]),
);
let service, execution, base;
const calls = [];
before(async () => {
  execution = createServer((req, res) => {
    calls.push({ url: req.url, authorization: req.headers.authorization });
    res.setHeader("content-type", "application/json");
    const allowed =
      (req.url === "/api/v1/milestones/M1/evidence-upload/DELIVERY" &&
        req.headers.authorization === `Bearer ${tokens.get(supplier.id)}`) ||
      (req.url === "/api/v1/milestones/M1" &&
        [supplier, buyer].some(
          (a) => req.headers.authorization === `Bearer ${tokens.get(a.id)}`,
        ));
    res.writeHead(allowed ? 200 : 403);
    res.end(
      JSON.stringify(
        allowed
          ? { data: { contractId: "C1" } }
          : { code: "NOT_AUTHORIZED_PARTY" },
      ),
    );
  });
  await new Promise((r) => execution.listen(0, "127.0.0.1", r));
  const reservation = createServer();
  await new Promise((r) => reservation.listen(0, "127.0.0.1", r));
  const port = reservation.address().port;
  await new Promise((r) => reservation.close(r));
  service = spawn(process.execPath, ["service/dist/main.js"], {
    cwd: root,
    env: {
      ...process.env,
      API_PORT: String(port),
      DATA_DIR: data,
      STORAGE_DRIVER: "file",
      EXECUTION_URL: `http://127.0.0.1:${execution.address().port}`,
      NODE_ENV: "development",
    },
    stdio: "ignore",
  });
  base = `http://127.0.0.1:${port}/api/v1`;
  for (let i = 0; i < 80; i++) {
    if (
      await fetch(base + "/health").then(
        (r) => r.ok,
        () => false,
      )
    )
      return;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("signing did not start");
});
after(async () => {
  service?.kill();
  execution?.closeAllConnections();
  await new Promise((r) => execution?.close(r));
  rmSync(data, { recursive: true, force: true });
});
const headers = (a) => ({ authorization: `Bearer ${tokens.get(a.id)}` });
async function upload(
  a = supplier,
  fields = { milestoneId: "M1", eventType: "DELIVERY" },
  path = "/documents/evidence",
) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  form.set(
    "file",
    new Blob(["%PDF-1.7\nEvidence bytes"], { type: "application/pdf" }),
    "evidence.pdf",
  );
  return fetch(base + path, {
    method: "POST",
    headers: headers(a),
    body: form,
  });
}
test("evidence upload binds the authorized contract, milestone, event and actor; buyers read through Execution", async () => {
  const response = await upload(supplier, {
    milestoneId: "M1",
    eventType: "DELIVERY",
    purpose: "PRIMARY",
    contractId: "FORGED",
    signerId: "FORGED",
  });
  assert.equal(response.status, 201);
  const { data: doc } = await response.json();
  assert.equal(doc.purpose, "EVIDENCE");
  assert.equal(doc.contractId, "C1");
  assert.deepEqual(doc.evidence, {
    milestoneId: "M1",
    eventType: "DELIVERY",
    signerId: supplier.id,
  });
  assert.equal(calls[0].authorization, `Bearer ${tokens.get(supplier.id)}`);
  const receipt = await fetch(base + `/documents/${doc.id}/evidence-upload`, {
    headers: headers(supplier),
  });
  assert.equal(receipt.status, 200);
  assert.equal((await receipt.json()).data.sha256, doc.sha256);
  for (const a of [buyer, colleague]) {
    const denied = await fetch(base + `/documents/${doc.id}/evidence-upload`, {
      headers: headers(a),
    });
    assert.ok([403, 404].includes(denied.status));
    assert.ok((await denied.json()).code);
  }
  const content = await fetch(base + `/documents/${doc.id}/evidence-content`, {
    headers: headers(buyer),
  });
  assert.equal(content.status, 200);
  assert.equal(await content.text(), "%PDF-1.7\nEvidence bytes");
  assert.equal(content.headers.get("cache-control"), "no-store");
  const denied = await fetch(base + `/documents/${doc.id}/evidence-content`, {
    headers: headers(stranger),
  });
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).code, "NOT_AUTHORIZED_PARTY");
  const deniedUpload = await upload(supplier, {
    milestoneId: "M2",
    eventType: "DELIVERY",
  });
  assert.equal(deniedUpload.status, 403);
  assert.equal((await deniedUpload.json()).code, "NOT_AUTHORIZED_PARTY");
  const invalid = await upload(supplier, { eventType: "DELIVERY" });
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).code, "INVALID_EVIDENCE_SCOPE");
  const primary = await upload(supplier, {}, "/documents");
  assert.equal(
    primary.status,
    403,
    "evidence upload never grants access to primary document upload",
  );
  const buyerUpload = await upload(buyer);
  assert.equal(
    buyerUpload.status,
    403,
    "a buyer without evidence:submit cannot upload evidence",
  );
});
