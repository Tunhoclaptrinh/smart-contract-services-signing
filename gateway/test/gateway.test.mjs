// The gateway: routing, public routes, token check (layer 1), 503/504, rate limit, CORS, trace.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const keys = mkdtempSync(join(tmpdir(), "gw-jwt-"));
process.env.JWT_KEY_DIR = keys;
const { signActorToken } = await import("@sc/nest-common");
const { createGateway, routeFor, isPublic } =
  await import("../dist/gateway.js");

let upstream, gateway, base;
const seen = [];
const listen = (server) =>
  new Promise((done) =>
    server.listen(0, "127.0.0.1", () => done(server.address().port)),
  );
before(async () => {
  upstream = createServer((req, res) => {
    seen.push({ url: req.url, headers: req.headers });
    if (req.url.startsWith("/api/v1/auth/slow"))
      return setTimeout(() => res.end("{}"), 400);
    res.writeHead(200, {
      "content-type": "application/json",
      "set-cookie": "a=b",
    });
    res.end(JSON.stringify({ success: true, data: { path: req.url } }));
  });
  const upPort = await listen(upstream);
  gateway = createGateway({
    routes: [
      { prefix: "/api/v1/auth", service: "identity" },
      { prefix: "/api/v1/contracts", service: "contract" },
      { prefix: "/api/v1/missing", service: "nobody" },
    ],
    public: ["POST /api/v1/auth/login", "GET /api/v1/auth/invitations/*"],
    targets: {
      identity: `http://127.0.0.1:${upPort}`,
      contract: "http://127.0.0.1:1",
    },
    origins: ["http://web.test"],
    rateLimit: 30,
    timeoutMs: 200,
  });
  base = `http://127.0.0.1:${await listen(gateway)}`;
});
after(() => {
  for (const s of [upstream, gateway]) {
    s.closeAllConnections();
    s.close();
  }
  rmSync(keys, { recursive: true, force: true });
});
const token = () =>
  signActorToken({
    id: "u1",
    email: "a@x.vn",
    displayName: "A",
    role: "SYSTEM_ADMIN",
    organizationId: "OPS",
    roleChipOrganization: "OPS",
    partyId: null,
    title: "",
    permissions: [],
  });

test("routing takes the longest prefix on a segment boundary", () => {
  const routes = [
    { prefix: "/api/v1/auth", service: "a" },
    { prefix: "/api/v1/auth/admin", service: "b" },
  ];
  assert.equal(routeFor(routes, "/api/v1/auth/admin/x").service, "b");
  assert.equal(routeFor(routes, "/api/v1/auth").service, "a");
  assert.equal(routeFor(routes, "/api/v1/authors"), undefined);
  assert.equal(isPublic(["GET /a/*"], "GET", "/a/b"), true);
  assert.equal(isPublic(["GET /a/*"], "GET", "/a/"), false);
  assert.equal(isPublic(["GET /a/*"], "POST", "/a/b"), false);
});

test("an exact route takes its own path and nothing below it", () => {
  const routes = [
    { prefix: "/api/v1/resources", service: "list", exact: true },
    { prefix: "/api/v1/resources/users", service: "users" },
  ];
  assert.equal(routeFor(routes, "/api/v1/resources").service, "list");
  assert.equal(routeFor(routes, "/api/v1/resources/users/u1").service, "users");
  assert.equal(routeFor(routes, "/api/v1/resources/other"), undefined);
  assert.equal(routeFor(routes, "/api/v1/resources/"), undefined);
});

test("public routes pass without a token; others need a valid one", async () => {
  const open = await fetch(`${base}/api/v1/auth/login`, {
    method: "POST",
    body: "{}",
  });
  assert.equal(open.status, 200);
  assert.equal(open.headers.get("set-cookie"), "a=b");
  const closed = await fetch(`${base}/api/v1/auth/me`);
  assert.equal(closed.status, 401);
  assert.match(closed.headers.get("content-type"), /problem\+json/);
  assert.equal((await closed.json()).code, "AUTHENTICATION_REQUIRED");
  const forged = await fetch(`${base}/api/v1/auth/me`, {
    headers: { authorization: `Bearer ${token().slice(0, -3)}abc` },
  });
  assert.equal((await forged.json()).code, "INVALID_SESSION");
  const ok = await fetch(`${base}/api/v1/auth/me?x=1`, {
    headers: {
      authorization: `Bearer ${token()}`,
      "x-request-id": "trace-12345678",
    },
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("x-request-id"), "trace-12345678");
  const last = seen.at(-1);
  assert.equal(last.url, "/api/v1/auth/me?x=1");
  assert.equal(last.headers["x-request-id"], "trace-12345678");
  assert.ok(last.headers["x-forwarded-for"]);
});

test("service keys from outside never reach a service", async () => {
  await fetch(`${base}/api/v1/auth/me`, {
    headers: {
      authorization: `Bearer ${token()}`,
      "x-payment-key": "k".repeat(40),
      "x-execution-key": "k".repeat(40),
      "x-signing-service-key": "k".repeat(40),
      "x-keyboard": "kept",
    },
  });
  const last = seen.at(-1);
  assert.equal(last.headers["x-payment-key"], undefined);
  assert.equal(last.headers["x-execution-key"], undefined);
  assert.equal(last.headers["x-signing-service-key"], undefined);
  assert.equal(last.headers["x-keyboard"], "kept");
  assert.match(last.headers.authorization, /^Bearer /);
});

test("unknown routes 404, unreachable 503, slow 504, unconfigured 503", async () => {
  const auth = { headers: { authorization: `Bearer ${token()}` } };
  assert.equal((await fetch(`${base}/api/v1/nowhere`)).status, 404);
  const down = await fetch(`${base}/api/v1/contracts/1`, auth);
  assert.equal(down.status, 503);
  assert.equal((await down.json()).code, "UPSTREAM_UNAVAILABLE");
  const slow = await fetch(`${base}/api/v1/auth/slow`, auth);
  assert.equal(slow.status, 504);
  assert.equal((await slow.json()).code, "UPSTREAM_TIMEOUT");
  assert.equal((await fetch(`${base}/api/v1/missing/x`, auth)).status, 503);
});

test("CORS answers allowed origins only", async () => {
  const pre = await fetch(`${base}/api/v1/auth/login`, {
    method: "OPTIONS",
    headers: { origin: "http://web.test" },
  });
  assert.equal(pre.status, 204);
  assert.equal(
    pre.headers.get("access-control-allow-origin"),
    "http://web.test",
  );
  assert.equal(pre.headers.get("access-control-allow-credentials"), "true");
  const other = await fetch(`${base}/api/v1/auth/login`, {
    method: "OPTIONS",
    headers: { origin: "http://evil.test" },
  });
  assert.equal(other.headers.get("access-control-allow-origin"), null);
});

test("each client address has its own request budget", async () => {
  let limited = 0;
  for (let i = 0; i < 40; i++) {
    const r = await fetch(`${base}/api/v1/auth/login`, {
      method: "POST",
      headers: { "x-forwarded-for": "198.51.100.7" },
    });
    if (r.status === 429) limited++;
  }
  assert.ok(limited > 0);
  const other = await fetch(`${base}/api/v1/auth/login`, {
    method: "POST",
    headers: { "x-forwarded-for": "198.51.100.8" },
  });
  assert.equal(other.status, 200);
});

test("routes.json covers audit, signing, and contract endpoints without prefix overlap", () => {
  const routesFile = JSON.parse(
    readFileSync(new URL("../routes.json", import.meta.url), "utf8"),
  );
  const prefixes = routesFile.routes.map((r) => r.prefix);
  assert.equal(new Set(prefixes).size, prefixes.length);

  const expected = [
    ["/api/v1/audit-entries", "audit"],
    ["/api/v1/audit/overview", "audit"],
    ["/api/v1/audit/verify", "audit"],
    ["/api/v1/audit/anchors", "audit"],
    ["/api/v1/notifications", "audit"],
    ["/api/v1/notifications/n1/read", "audit"],
    ["/api/v1/dlq", "audit"],
    ["/api/v1/dlq/m1/replay", "audit"],
    ["/api/v1/documents", "signing"],
    ["/api/v1/documents/d1/content", "signing"],
    ["/api/v1/signing-sessions", "signing"],
    ["/api/v1/signing-sessions/s1/steps/1/sign", "signing"],
    ["/api/v1/verifications", "signing"],
    ["/api/v1/verifications/v1", "signing"],
    ["/api/v1/public/verify", "signing"],
    ["/api/v1/templates", "contract"],
    ["/api/v1/contracts", "contract"],
    ["/api/v1/contracts/c1/transitions", "contract"],
  ];
  for (const [path, service] of expected) {
    const matched = routeFor(routesFile.routes, path);
    assert.equal(matched?.service, service, `${path} -> ${service}`);
  }
  // The list of resource definitions comes from identity; only the resources identity owns are
  // routed below it, so no other generic CRUD path reaches its database.
  const definitions = routeFor(routesFile.routes, "/api/v1/resources");
  assert.equal(definitions?.service, "identity");
  for (const name of ["organizations", "users", "settings"])
    assert.equal(
      routeFor(routesFile.routes, `/api/v1/resources/${name}`)?.service,
      "identity",
    );
  for (const name of ["contract-drafts", "milestone-templates", "audit"])
    assert.equal(
      routeFor(routesFile.routes, `/api/v1/resources/${name}`),
      undefined,
      `${name} must not be routed`,
    );
  assert.equal(isPublic(routesFile.public, "GET", "/api/v1/resources"), false);
  assert.equal(
    isPublic(routesFile.public, "GET", "/api/v1/public/verify"),
    true,
  );
  assert.equal(isPublic(routesFile.public, "GET", "/api/v1/contracts"), false);
  assert.equal(
    isPublic(routesFile.public, "GET", "/api/v1/auth/providers"),
    true,
  );
  assert.equal(
    isPublic(routesFile.public, "GET", "/api/v1/auth/oauth/github/start"),
    true,
  );
  assert.equal(
    isPublic(routesFile.public, "POST", "/api/v1/auth/oauth/exchange"),
    true,
  );
  assert.equal(
    isPublic(routesFile.public, "GET", "/api/v1/auth/oauth/links"),
    false,
  );
  assert.equal(
    isPublic(routesFile.public, "POST", "/api/v1/auth/oauth/link/github"),
    false,
  );
});

test("HTTPS upstream verifies TLS, receives its own Host and preserves secure cookies", async () => {
  const { createServer: createTlsServer, globalAgent } =
    await import("node:https");
  const { execFileSync } = await import("node:child_process");
  const directory = mkdtempSync(join(tmpdir(), "gw-tls-"));
  const cert = join(directory, "cert.pem"),
    key = join(directory, "key.pem");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      key,
      "-out",
      cert,
      "-days",
      "1",
      "-subj",
      "/CN=localhost",
      "-addext",
      "subjectAltName=IP:127.0.0.1",
    ],
    { stdio: "ignore" },
  );
  const previousCa = globalAgent.options.ca;
  const httpsUpstream = createTlsServer(
    { key: readFileSync(key), cert: readFileSync(cert) },
    (req, res) => {
      res.setHeader(
        "Set-Cookie",
        "sc_refresh=test-only; HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth",
      );
      res.end(
        JSON.stringify({
          host: req.headers.host,
          proto: req.headers["x-forwarded-proto"],
        }),
      );
    },
  );
  const port = await listen(httpsUpstream);
  const proxy = createGateway({
    routes: [{ prefix: "/api/v1/auth", service: "identity" }],
    public: ["GET /api/v1/auth/login"],
    targets: { identity: `https://127.0.0.1:${port}` },
    origins: [],
    rateLimit: 20,
    timeoutMs: 2000,
  });
  const proxyPort = await listen(proxy);
  try {
    globalAgent.options.ca = readFileSync(cert);
    const response = await fetch(
      `http://127.0.0.1:${proxyPort}/api/v1/auth/login`,
      { headers: { "x-forwarded-proto": "https" } },
    );
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      host: `127.0.0.1:${port}`,
      proto: "https",
    });
    assert.match(
      response.headers.get("set-cookie"),
      /HttpOnly; Secure; SameSite=Strict/,
    );
    globalAgent.options.ca = previousCa;
    globalAgent.destroy();
    const refused = await fetch(
      `http://127.0.0.1:${proxyPort}/api/v1/auth/login`,
    );
    assert.equal(
      refused.status,
      503,
      "untrusted upstream certificates must still fail",
    );
  } finally {
    globalAgent.options.ca = previousCa;
    for (const server of [proxy, httpsUpstream]) {
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    }
    rmSync(directory, { recursive: true, force: true });
  }
});
