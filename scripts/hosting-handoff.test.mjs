import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { warmGateway } from "./warm-gateway.mjs";
import { copySheet } from "./hosting-copy-sheet.mjs";
const states = Object.fromEntries(
  [
    "identity",
    "contract",
    "signing",
    "execution",
    "decision",
    "payment",
    "audit",
  ].map((name) => [name, "ok"]),
);
const response = (upstreams) =>
  new Response(
    JSON.stringify({ success: true, data: { service: "gateway", upstreams } }),
    { headers: { "content-type": "application/json" } },
  );
test("one gateway URL waits past cold-start HTML and partial readiness, then verifies all seven", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    if (calls === 1)
      return new Response("starting", {
        headers: { "content-type": "text/html" },
      });
    return response(calls === 2 ? { ...states, signing: "down" } : states);
  };
  assert.equal(
    await warmGateway("https://fixture.onrender.com", {
      fetchImpl,
      intervalMs: 0,
      timeoutMs: 500,
      log: () => {},
    }),
    true,
  );
  assert.equal(calls, 3);
});
test("missing upstream config fails instead of reporting success on HTTP 200", async () => {
  await assert.rejects(
    warmGateway("https://fixture.onrender.com", {
      fetchImpl: async () => response({ ...states, signing: "not-configured" }),
      intervalMs: 0,
      timeoutMs: 20,
      log: () => {},
    }),
    /missing upstream/,
  );
});
test("gateway readiness refuses HTTP and incomplete service maps", async () => {
  await assert.rejects(warmGateway("http://fixture.test"), /HTTPS/);
  const partial = { ...states };
  delete partial.audit;
  await assert.rejects(
    warmGateway("https://fixture.onrender.com", {
      fetchImpl: async () => response(partial),
      intervalMs: 0,
      timeoutMs: 15,
      log: () => {},
    }),
    /Not all seven/,
  );
});
test("private worksheet escapes script tags and does not reference external scripts", async () => {
  const dir = await mkdtemp(join(tmpdir(), "hosting-sheet-"));
  try {
    await writeFile(
      join(dir, "render-inputs.env"),
      'SEED_PASSWORD="</script><script>alert(1)</script>"\n',
    );
    const path = await copySheet(dir),
      text = await readFile(path, "utf8");
    assert.equal((await stat(path)).mode & 0o777, 0o600);
    assert.ok(!text.includes("</script><script>alert(1)"));
    assert.ok(!text.includes("<script src="));
    assert.match(text, /DATABASE_URL/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
