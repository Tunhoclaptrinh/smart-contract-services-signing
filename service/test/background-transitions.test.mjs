import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { SigningService } from "../dist/signing.service.js";
import { VerificationsService } from "../dist/verifications.service.js";

const key = "test-signing-contract-key-00000000001";
test("background transitions use only the pair key, retry one conflict, and retain the saga key", async () => {
  const saved = {
    CONTRACT_URL: process.env.CONTRACT_URL,
    SIGNING_CONTRACT_KEY: process.env.SIGNING_CONTRACT_KEY,
  };
  const calls = [];
  let conflicts = 1;
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : undefined;
    calls.push({ path: req.url, headers: req.headers, body });
    res.setHeader("content-type", "application/json");
    if (!req.url.includes("/internal/signing/")) {
      res.writeHead(401);
      res.end(JSON.stringify({ code: "INVALID_SESSION" }));
      return;
    }
    assert.equal(req.headers["x-signing-key"], key);
    assert.equal(req.headers.authorization, undefined);
    if (req.method === "POST" && conflicts-- > 0) {
      res.writeHead(409);
      res.end(JSON.stringify({ code: "VERSION_CONFLICT" }));
      return;
    }
    res.end(
      JSON.stringify({
        data: {
          id: "C-1",
          state: req.method === "POST" ? "ACTIVE" : "SIGNING",
          version: conflicts ? 1 : 2,
        },
      }),
    );
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  Object.assign(process.env, {
    CONTRACT_URL: `http://127.0.0.1:${server.address().port}`,
    SIGNING_CONTRACT_KEY: key,
  });
  const signing = new SigningService({}, {});
  try {
    const result = await signing.transitionContract(
      "C-1",
      "ACTIVATE",
      "background-saga",
    );
    assert.equal(result.state, "ACTIVE");
    const posts = calls.filter((call) => call.body);
    assert.equal(posts.length, 2);
    assert.deepEqual(
      posts.map((call) => call.headers["idempotency-key"]),
      ["background-saga:ACTIVATE", "background-saga:ACTIVATE"],
    );
    assert.deepEqual(
      posts.map((call) => call.body.version),
      [1, 2],
    );
    conflicts = 2;
    await assert.rejects(
      signing.transitionContract("C-1", "ACTIVATE", "conflict-saga"),
      (error) => error.getStatus() === 409,
    );
    assert.equal(conflicts, 0, "does not loop after the second conflict");
    await signing.getContract("C-1", "expired-token");
    assert.ok(
      calls.some(
        (call) => call.headers.authorization === "Bearer expired-token",
      ),
    );
    const before = calls.length;
    delete process.env.SIGNING_CONTRACT_KEY;
    await assert.rejects(
      signing.getContract("C-1"),
      (error) => error.getStatus() === 503,
    );
    assert.equal(calls.length, before, "missing key makes no request");
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

for (const actor of [{ id: "evidence-submitter" }, undefined]) {
  for (const intact of [true, false]) {
    test(`verification ${intact ? "verified" : "rejected"} recipients survive a resumed job (${actor?.id ?? "no actor"})`, async () => {
      const tables = { verifications: [], outbox: [] };
      const service = new VerificationsService(
        {
          list: async (name) => tables[name] ?? [],
          mutate: async (name, mutate) => mutate(tables[name]),
          transact: async (_names, mutate) => mutate(tables),
        },
        {
          get: async () => ({ organizationId: "B010", purpose: "EVIDENCE" }),
          readVerifiedContent: async () => {
            if (!intact) throw new Error("changed");
            return { record: { sha256: "a".repeat(64) } };
          },
        },
        {},
      );
      const event = {
        id: "request-1",
        source: "execution",
        organizationId: "B010",
        actor,
        data: {
          documentId: "doc-1",
          evidenceId: "evidence-1",
          kind: "DOCUMENT",
          recipientIds: ["forged-recipient"],
        },
      };
      await service.acceptRequest(event);
      await service.acceptRequest({
        ...event,
        actor: { id: "different-actor" },
      });
      await service.executeVerification("event-request-1");
      assert.equal(tables.verifications.length, 1);
      assert.equal(
        tables.verifications[0].status,
        intact ? "VERIFIED" : "REJECTED",
      );
      assert.equal(tables.outbox.length, 1);
      assert.deepEqual(
        tables.outbox[0].event.data.recipientIds,
        actor ? [actor.id] : [],
      );
    });
  }
}
