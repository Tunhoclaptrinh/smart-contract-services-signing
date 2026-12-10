#!/usr/bin/env node
/**
 * MS-R8 fault-tolerance experiments (F1-F4) for the gateway, ServiceClient, and identity outbox.
 *
 * Modes:
 *   --mode stack   Run against the live Docker Compose stack (F1-F4, default in CI).
 *   --mode local   Run self-contained F1-F3 checks without Docker.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

const MODE = arg("--mode", "stack");
const BASE_URL = arg("--base-url", "http://127.0.0.1:3000/api/v1").replace(
  /\/$/,
  "",
);
const RABBIT_API = arg(
  "--rabbit-api",
  "http://127.0.0.1:15672/api",
).replace(/\/$/, "");
const RABBIT_AUTH = Buffer.from(
  process.env.RABBIT_AUTH ?? "scw:scw-dev",
).toString("base64");
const OUT_PATH = resolve(arg("--out", "docs/thi-nghiem/results.json"));
const SEED_PASSWORD = process.env.SEED_PASSWORD ?? "Passw0rd!";

const rootDir = resolve(new URL("../..", import.meta.url).pathname);
const commonModule = await import(
  pathToFileURL(resolve(rootDir, "packages/nest-common/dist/index.js")).href
);
const gatewayModule = await import(
  pathToFileURL(resolve(rootDir, "gateway/dist/gateway.js")).href
);
const { ServiceClient } = commonModule;
const { createGateway } = gatewayModule;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const msSince = (start) => Number((performance.now() - start).toFixed(2));

async function reqJson(url, init = {}) {
  const start = performance.now();
  const res = await fetch(url, {
    ...init,
    headers: { connection: "close", ...(init.headers ?? {}) },
  });
  const text = await res.text();
  let body;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = text;
  }
  return { status: res.status, body, durationMs: msSince(start) };
}

function compose(...cmdArgs) {
  return execFileSync("docker", ["compose", ...cmdArgs], {
    cwd: rootDir,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

async function waitForUpstream(serviceName, expectedStatus = "ok", timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const { status, body } = await reqJson(`${BASE_URL}/health`);
      if (status === 200 && body?.data?.upstreams?.[serviceName] === expectedStatus)
        return;
    } catch {
      // retry until healthy
    }
    if (Date.now() >= deadline)
      throw new Error(`Timed out waiting for ${serviceName} -> ${expectedStatus}`);
    await sleep(500);
  }
}

async function login(email, headers = {}) {
  const res = await reqJson(`${BASE_URL}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ email, password: SEED_PASSWORD }),
  });
  return res;
}

async function listen(server) {
  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const address = server.address();
  return `http://127.0.0.1:${address.port}`;
}

async function runF1(adminToken) {
  let liveDown = null;
  if (MODE === "stack") {
    compose("stop", "payment");
    try {
      const res = await reqJson(`${BASE_URL}/payment-orders`, {
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assert.equal(res.status, 503);
      assert.equal(res.body?.code, "UPSTREAM_UNAVAILABLE");
      liveDown = {
        target: "payment",
        status: res.status,
        code: res.body?.code,
        durationMs: res.durationMs,
      };
    } finally {
      compose("start", "payment");
      await waitForUpstream("payment", "ok");
    }
  }

  // Gateway timeout (504) & unreachable (503) measured against controlled upstreams.
  const slowServer = createServer((_req, res) => {
    setTimeout(() => {
      if (!res.writableEnded) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ success: true, data: { ok: true } }));
      }
    }, 1000);
  });
  const slowUrl = await listen(slowServer);

  const deadServer = createServer();
  const deadUrl = await listen(deadServer);
  await new Promise((r) => deadServer.close(r));

  const gw = createGateway({
    routes: [
      { prefix: "/api/v1/slow", service: "slow" },
      { prefix: "/api/v1/dead", service: "dead" },
    ],
    public: ["GET /api/v1/slow", "GET /api/v1/dead"],
    targets: { slow: slowUrl, dead: deadUrl },
    origins: [],
    rateLimit: 1000,
    timeoutMs: 300,
  });
  const gwUrl = await listen(gw);
  try {
    const down = await reqJson(`${gwUrl}/api/v1/dead`);
    assert.equal(down.status, 503);
    assert.equal(down.body?.code, "UPSTREAM_UNAVAILABLE");

    const timeout = await reqJson(`${gwUrl}/api/v1/slow`);
    assert.equal(timeout.status, 504);
    assert.equal(timeout.body?.code, "UPSTREAM_TIMEOUT");

    return {
      passed: true,
      liveCompose503: liveDown,
      gatewayUnreachable503: {
        status: down.status,
        code: down.body?.code,
        durationMs: down.durationMs,
      },
      gatewaySlow504: {
        configuredTimeoutMs: 300,
        status: timeout.status,
        code: timeout.body?.code,
        durationMs: timeout.durationMs,
      },
    };
  } finally {
    await new Promise((r) => gw.close(r));
    await new Promise((r) => slowServer.close(r));
  }
}

async function runF2(adminToken) {
  let gatewayResult;
  let identityResult = null;
  if (MODE === "stack") {
    const gatewayLimit = Number(process.env.GATEWAY_RATE_LIMIT ?? 600);
    const warmup = await reqJson(`${BASE_URL}/audit/overview`, {
      headers: {
        authorization: `Bearer ${adminToken}`,
        "x-forwarded-for": "198.51.100.248",
      },
    });
    assert.equal(warmup.status, 200);
    const clientIp = "198.51.100.200";
    const start = performance.now();
    let allowed = 0;
    for (let offset = 0; offset < gatewayLimit; offset += 25) {
      const batch = Math.min(25, gatewayLimit - offset);
      const responses = await Promise.all(
        Array.from({ length: batch }, () =>
          reqJson(`${BASE_URL}/audit/overview`, {
            headers: {
              authorization: `Bearer ${adminToken}`,
              "x-forwarded-for": clientIp,
            },
          }),
        ),
      );
      for (const r of responses) {
        assert.equal(r.status, 200, `expected 200 within rate limit, got ${r.status}`);
        allowed++;
      }
    }
    const over = [];
    for (let i = 0; i < 10; i++) {
      const r = await reqJson(`${BASE_URL}/audit/overview`, {
        headers: {
          authorization: `Bearer ${adminToken}`,
          "x-forwarded-for": clientIp,
        },
      });
      assert.equal(r.status, 429);
      assert.equal(r.body?.code, "TOO_MANY_REQUESTS");
      over.push(r.status);
    }
    gatewayResult = {
      limitPerMinute: gatewayLimit,
      allowedCount: allowed,
      firstRejectedAt: allowed + 1,
      rejected429Count: over.length,
      code: "TOO_MANY_REQUESTS",
      durationMs: msSince(start),
    };

    const authLimit = Number(process.env.AUTH_RATE_LIMIT ?? 30);
    const authIp = "198.51.100.201";
    let authAllowed = 0;
    for (let i = 0; i < authLimit; i++) {
      const r = await login("sysadmin@scw.vn", { "x-forwarded-for": authIp });
      assert.equal(r.status, 200);
      authAllowed++;
    }
    const authOver = await login("sysadmin@scw.vn", { "x-forwarded-for": authIp });
    assert.equal(authOver.status, 429);
    assert.equal(authOver.body?.code, "TOO_MANY_REQUESTS");
    identityResult = {
      limitPerMinute: authLimit,
      allowedCount: authAllowed,
      firstRejectedAt: authAllowed + 1,
      status: authOver.status,
      code: authOver.body?.code,
    };
  } else {
    const okUpstream = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ success: true, data: { ok: true } }));
    });
    const upUrl = await listen(okUpstream);
    const gw = createGateway({
      routes: [{ prefix: "/api/v1/public", service: "ok" }],
      public: ["GET /api/v1/public/*"],
      targets: { ok: upUrl },
      origins: [],
      rateLimit: 20,
      timeoutMs: 2000,
    });
    const gwUrl = await listen(gw);
    try {
      let allowed = 0;
      for (let i = 0; i < 20; i++) {
        const r = await reqJson(`${gwUrl}/api/v1/public/ping`);
        assert.equal(r.status, 200);
        allowed++;
      }
      const blocked = await reqJson(`${gwUrl}/api/v1/public/ping`);
      assert.equal(blocked.status, 429);
      assert.equal(blocked.body?.code, "TOO_MANY_REQUESTS");
      gatewayResult = {
        limitPerMinute: 20,
        allowedCount: allowed,
        firstRejectedAt: 21,
        rejected429Count: 1,
        code: blocked.body?.code,
      };
    } finally {
      await new Promise((r) => gw.close(r));
      await new Promise((r) => okUpstream.close(r));
    }
  }
  return { passed: true, gateway: gatewayResult, identity: identityResult };
}

async function runF3() {
  let mode = "fail";
  let hits = 0;
  const server = createServer((_req, res) => {
    hits++;
    if (mode === "fail") {
      res.writeHead(503, { "content-type": "application/json" });
      res.end(JSON.stringify({ code: "DOWN" }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ success: true, data: { ok: true } }));
  });
  const url = await listen(server);
  try {
    const failureThreshold = 3;
    const openMs = 600;
    const client = new ServiceClient("demo", url, {
      timeoutMs: 250,
      retries: 0,
      breaker: { failures: failureThreshold, windowMs: 10_000, openMs },
    });

    const failureStatuses = [];
    for (let i = 0; i < failureThreshold; i++) {
      try {
        await client.get("/ping");
        assert.fail("Expected 503");
      } catch (err) {
        failureStatuses.push(err.getStatus());
      }
    }
    assert.equal(hits, failureThreshold);
    assert.equal(client.breaker.state, "open");

    const fastStart = performance.now();
    let openCode = "";
    try {
      await client.get("/ping");
      assert.fail("Expected UPSTREAM_CIRCUIT_OPEN");
    } catch (err) {
      openCode = err.message;
      assert.equal(err.getStatus(), 503);
    }
    const failFastMs = msSince(fastStart);
    assert.equal(openCode, "UPSTREAM_CIRCUIT_OPEN:demo");
    assert.equal(hits, failureThreshold);

    await sleep(openMs + 50);
    assert.equal(client.breaker.state, "half-open");

    mode = "ok";
    const recovered = await client.get("/ping");
    assert.deepEqual(recovered, { ok: true });
    assert.equal(client.breaker.state, "closed");
    assert.equal(hits, failureThreshold + 1);

    return {
      passed: true,
      failureThresholdK: failureThreshold,
      openSecondsT: openMs / 1000,
      failureStatuses,
      openCode,
      failFastMs,
      halfOpenObserved: true,
      finalState: client.breaker.state,
    };
  } finally {
    await new Promise((r) => server.close(r));
  }
}

async function fetchIdentityEntriesByPrefix(auditorToken, prefix) {
  const matched = new Set();
  for (let page = 1; page <= 20; page++) {
    const res = await reqJson(
      `${BASE_URL}/audit-entries?source=identity&limit=100&page=${page}`,
      { headers: { authorization: `Bearer ${auditorToken}` } },
    );
    assert.equal(res.status, 200);
    const items = res.body?.data?.items ?? [];
    for (const item of items) {
      if (
        item.action === "LOGIN" &&
        typeof item.requestId === "string" &&
        item.requestId.startsWith(prefix)
      ) {
        matched.add(item.requestId);
      }
    }
    if (page >= (res.body?.data?.totalPages ?? 1) || matched.size >= 100) break;
  }
  return matched;
}

async function runF4(adminToken) {
  if (MODE !== "stack") {
    return {
      skipped: true,
      reason: "F4 requires Docker Compose stack (--mode stack)",
    };
  }
  const auditorLogin = await login("auditor@scw.vn", {
    "x-forwarded-for": "198.51.100.250",
  });
  assert.equal(auditorLogin.status, 200);
  const auditorToken = auditorLogin.body?.data?.accessToken;
  assert.ok(auditorToken);

  const runTag = `${Date.now().toString(36)}`;
  const prefix = `exp-f4-${runTag}-`;
  const totalLogins = 100;

  compose("stop", "audit");
  let loginDurationMs = 0;
  let recoveryDurationMs = 0;
  try {
    const healthWhileStopped = await reqJson(`${BASE_URL}/health`);
    assert.equal(healthWhileStopped.body?.data?.upstreams?.audit, "down");

    const loginStart = performance.now();
    for (let offset = 0; offset < totalLogins; offset += 10) {
      const batch = Math.min(10, totalLogins - offset);
      const answers = await Promise.all(
        Array.from({ length: batch }, (_, k) => {
          const i = offset + k;
          return login("sysadmin@scw.vn", {
            "x-request-id": `${prefix}${i}`,
            "x-forwarded-for": `198.51.100.${(i % 50) + 1}`,
          });
        }),
      );
      for (const a of answers) assert.equal(a.status, 200);
    }
    loginDurationMs = msSince(loginStart);
  } finally {
    const startRec = performance.now();
    compose("start", "audit");
    await waitForUpstream("audit", "ok");
    recoveryDurationMs = msSince(startRec);
  }

  const deadline = Date.now() + 25_000;
  let matched = new Set();
  const relayStart = performance.now();
  for (;;) {
    matched = await fetchIdentityEntriesByPrefix(auditorToken, prefix);
    if (matched.size >= totalLogins || Date.now() >= deadline) break;
    await sleep(500);
  }
  const drainDurationMs = msSince(relayStart);

  const dlqApi = await reqJson(`${BASE_URL}/dlq`, {
    headers: { authorization: `Bearer ${adminToken}` },
  });
  assert.equal(dlqApi.status, 200);

  const rabbitDlq = await reqJson(`${RABBIT_API}/queues/%2F/audit.all.dlq`, {
    headers: { authorization: `Basic ${RABBIT_AUTH}` },
  });
  const dlqMessages =
    rabbitDlq.status === 200 ? Number(rabbitDlq.body?.messages ?? 0) : null;
  const lostCount = totalLogins - matched.size;

  assert.equal(lostCount, 0, `expected 0 lost audit entries, lost ${lostCount}`);
  assert.equal(dlqMessages, 0, `expected 0 DLQ messages, found ${dlqMessages}`);
  assert.equal(dlqApi.body?.data?.total ?? 0, 0);

  return {
    passed: true,
    totalLogins,
    deliveredAuditEntries: matched.size,
    lostEntries: lostCount,
    rabbitDlqMessages: dlqMessages,
    auditApiDlqTotal: dlqApi.body?.data?.total ?? 0,
    loginDurationMs,
    auditRestartMs: recoveryDurationMs,
    outboxDrainMs: drainDurationMs,
  };
}

let adminToken = "";
if (MODE === "stack") {
  const adminRes = await login("sysadmin@scw.vn", {
    "x-forwarded-for": "198.51.100.249",
  });
  assert.equal(adminRes.status, 200);
  adminToken = adminRes.body?.data?.accessToken ?? "";
  assert.ok(adminToken);
}

const startedAt = new Date().toISOString();
const results = {
  executedAt: startedAt,
  mode: MODE,
  baseUrl: MODE === "stack" ? BASE_URL : "ephemeral-local",
  F1: await runF1(adminToken),
  F2: await runF2(adminToken),
  F3: await runF3(),
  F4: await runF4(adminToken),
};

mkdirSync(dirname(OUT_PATH), { recursive: true });
writeFileSync(OUT_PATH, JSON.stringify(results, null, 2) + "\n");
console.log(JSON.stringify(results, null, 2));
