import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  controllerPermissions,
  loadContracts,
  TARGETS,
} from "./rbac-contracts.mjs";
import {
  markdown,
  request,
  runRbac,
  validateBase,
  verdict,
} from "./check-rbac.mjs";

const matrix = JSON.parse(
  readFileSync(
    new URL("../packages/contracts/permissions.json", import.meta.url),
  ),
);
const keys = [
  "administration:update",
  "users:create",
  "contracts:read",
  "contracts:draft-write",
  "signing:verify",
  "signing:sign",
  "contracts:read",
  "contract-imports:create",
  "engine:read",
  "engine:evaluate",
  "payments:transfer",
  "payments:transfer",
  "audit-entries:read",
  "anchors:write",
];
function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "scw-rbac-test-"));
  const root = join(directory, "btl-backend");
  mkdirSync(join(root, "packages/contracts"), { recursive: true });
  mkdirSync(join(root, "packages/nest-common/src"), { recursive: true });
  writeFileSync(
    join(root, "packages/contracts/permissions.json"),
    JSON.stringify(matrix),
  );
  const specs = {};
  for (let i = 0; i < TARGETS.length; i++) {
    const [service, method, path] = TARGETS[i];
    specs[service] ??= { openapi: "3.1.0", paths: {} };
    (specs[service].paths[path] ??= {})[method.toLowerCase()] = {
      "x-permission": keys[i],
    };
  }
  for (const [service, path, permission, method = "get"] of [
    ["contract", "/contracts/{id}", "contracts:read"],
    ["signing", "/signing-sessions/{id}", "signing:verify"],
    ["execution", "/executions/{contractId}", "contracts:read"],
    ["decision", "/decisions/{milestoneId}", "engine:read"],
    ["payment", "/payment-orders/{id}", "payments:transfer"],
    ["identity", "/auth/users/{id}/password", "users:reset-password", "post"],
  ])
    (specs[service].paths[path] ??= {})[method] = {
      "x-permission": permission,
    };
  for (const [service, spec] of Object.entries(specs)) {
    const path = join(directory, `btl-backend-${service}`, "service");
    mkdirSync(join(path, "src"), { recursive: true });
    writeFileSync(join(path, "openapi.yaml"), JSON.stringify(spec));
  }
  const contracts = loadContracts(root);
  // Unit tests have no Git checkouts, but retain the same directory interface as the CLI.
  for (const value of contracts.services.values())
    value.directory = resolve(import.meta.dirname, "..");
  return {
    root,
    directory,
    specs,
    contracts,
    close: () => rmSync(directory, { recursive: true, force: true }),
  };
}

const accounts = [
  ["owner", "CONTRACT_OWNER", "BUYER"],
  ["finance", "FINANCE_APPROVER", "BUYER"],
  ["supplier", "SUPPLIER", "SUPPLIER"],
  ["system", "SYSTEM_ADMIN", "OPS"],
  ["admin", "ORG_ADMIN", "BUYER"],
  ["controller", "ADMIN_AUDITOR", "BUYER"],
  ["auditor", "AUDITOR", "OPS"],
  ["foreign-owner", "CONTRACT_OWNER", "OTHER"],
  ["foreign-finance", "FINANCE_APPROVER", "OTHER"],
].map(([id, role, organizationId]) => ({
  id,
  role,
  organizationId,
  email: `${id}@example.invalid`,
}));
function transport(
  contracts,
  {
    leak = false,
    ownMissing = false,
    missingFinance = false,
    revokeEvaluate = false,
  } = {},
) {
  const liveMatrix = structuredClone(matrix);
  if (revokeEvaluate)
    delete liveMatrix.modules
      .flatMap((m) => m.permissions)
      .find((p) => p.key === "engine:evaluate").grants.CONTRACT_OWNER;
  const calls = [];
  const fetcher = async (url, options = {}) => {
    const path = new URL(url).pathname.replace("/api/v1", "");
    const method = options.method ?? "GET";
    calls.push([method, path]);
    const send = (status, data, code) =>
      Promise.resolve(
        new Response(JSON.stringify({ success: status === 200, data, code }), {
          status,
          headers: { "content-type": "application/json" },
        }),
      );
    if (path === "/auth/demo-accounts")
      return send(200, {
        accounts: accounts.filter(
          (a) => !missingFinance || a.role !== "FINANCE_APPROVER",
        ),
      });
    if (path === "/auth/demo-login") {
      const actor = accounts.find(
        (a) => a.email === JSON.parse(options.body).email,
      );
      return send(200, { token: actor.id, user: actor });
    }
    const authorization = options.headers?.authorization;
    if (!authorization || authorization === "Bearer invalid.jwt.signature")
      return send(401, null, "INVALID_TOKEN");
    const actor = accounts.find((a) => authorization === `Bearer ${a.id}`);
    const target = contracts.targets.find(
      (t) => t.method === method && t.path === path,
    );
    if (
      target &&
      !liveMatrix.modules
        .flatMap((m) => m.permissions)
        .find((p) => p.key === target.permission).grants[actor.role]
    )
      return send(403, null, "PERMISSION_DENIED");
    if (path === "/permissions/matrix")
      return send(200, { ...liveMatrix, version: 1 });
    if (path === "/audit-entries")
      return send(200, {
        items:
          actor.role === "AUDITOR"
            ? [
                { id: "own", organizationId: "BUYER" },
                { id: "foreign", organizationId: "SUPPLIER" },
              ]
            : [{ id: "own", organizationId: "BUYER" }],
      });
    if (path.startsWith("/auth/users/"))
      return send(leak ? 200 : 404, null, "USER_NOT_FOUND");
    if (/\/(contract-1|session-1|milestone-1|payment-1)$/.test(path)) {
      if (actor.organizationId === "OTHER")
        return send(leak ? 200 : 404, { id: "private" });
      if (ownMissing) return send(404, null, "NOT_FOUND");
      return send(200, { contract: {}, milestones: [{ id: "milestone-1" }] });
    }
    return send(200, { items: [] });
  };
  return { fetcher, calls };
}
const ids = {
  contractId: "contract-1",
  sessionId: "session-1",
  milestoneId: "milestone-1",
  paymentOrderId: "payment-1",
};

test("refuses excluded ports and embedded credentials before any HTTP call", () => {
  for (const port of [3000, 5173, 15672, 15682, 5432, 5433, 5672])
    assert.throws(() => validateBase(`http://127.0.0.1:${port}/api/v1`));
  assert.throws(() =>
    validateBase("http://user:password@localhost:3010/api/v1"),
  );
  assert.equal(
    validateBase("http://127.0.0.1:3010/api/v1/"),
    "http://127.0.0.1:3010/api/v1",
  );
});
test("extracts decorated route/permission literals rather than URL-based guesses", () => {
  const f = fixture();
  try {
    const dir = join(f.root, "packages/nest-common/src");
    writeFileSync(
      join(dir, "controller.ts"),
      `@Controller('permissions') class C { @Get('matrix') @RequirePermission('administration:update') read() {} }`,
    );
    const result = controllerPermissions(dir).get("GET /permissions/matrix");
    assert.equal(result.permission, "administration:update");
    delete f.specs.identity.paths["/permissions/matrix"].get["x-permission"];
    writeFileSync(
      join(f.directory, "btl-backend-identity/service/openapi.yaml"),
      JSON.stringify(f.specs.identity),
    );
    assert.match(
      loadContracts(f.root).targets[0].permissionSource,
      /controller.ts:/,
    );
  } finally {
    f.close();
  }
});
test("fails on missing OpenAPI routes or permissions not in the canonical matrix", () => {
  for (const change of [
    (s) => delete s.paths["/contracts"],
    (s) => (s.paths["/contracts"].get["x-permission"] = "made-up:read"),
  ]) {
    const f = fixture();
    try {
      change(f.specs.contract);
      writeFileSync(
        join(f.directory, "btl-backend-contract/service/openapi.yaml"),
        JSON.stringify(f.specs.contract),
      );
      assert.throws(() => loadContracts(f.root));
    } finally {
      f.close();
    }
  }
});
test("covers read/write authentication, denied roles and proved organization isolation for all services", async () => {
  const f = fixture();
  try {
    const mock = transport(f.contracts);
    const report = await runRbac({
      baseUrl: "http://127.0.0.1:3010/api/v1",
      contracts: f.contracts,
      fetcher: mock.fetcher,
      fixture: ids,
    });
    assert.ok(report.rows.length > 60);
    assert.equal(
      report.rows.filter((r) => r.status !== "PASS").length,
      0,
      JSON.stringify(report.rows.filter((r) => r.status !== "PASS")),
    );
    for (const target of f.contracts.targets) {
      for (const role of ["no token", "forged token"])
        assert.ok(
          report.rows.some(
            (r) =>
              r.service === target.service &&
              r.route === `${target.method} ${target.path}` &&
              r.role === role &&
              r.actual === 401,
          ),
        );
    }
    assert.equal(
      report.rows.filter((r) => r.detail.includes("owned positive control"))
        .length,
      5,
    );
  } finally {
    f.close();
  }
});
test("records a leaking service as FAIL without repairing it", async () => {
  const f = fixture();
  try {
    const mock = transport(f.contracts, { leak: true });
    const report = await runRbac({
      baseUrl: "http://127.0.0.1:3010/api/v1",
      contracts: f.contracts,
      fetcher: mock.fetcher,
      fixture: ids,
    });
    assert.ok(
      report.rows.some(
        (r) =>
          r.service === "contract" && r.status === "FAIL" && r.actual === 200,
      ),
    );
    assert.ok(
      report.rows.some((r) => r.service === "identity" && r.status === "FAIL"),
    );
  } finally {
    f.close();
  }
});
test("never treats foreign 404 as proof when the owned positive control is also missing", async () => {
  const f = fixture();
  try {
    const mock = transport(f.contracts, { ownMissing: true });
    const report = await runRbac({
      baseUrl: "http://127.0.0.1:3010/api/v1",
      contracts: f.contracts,
      fetcher: mock.fetcher,
      fixture: ids,
    });
    assert.equal(
      report.rows.filter((r) =>
        r.detail.includes("owned positive control was 200"),
      ).length,
      0,
    );
    assert.ok(
      report.rows.some(
        (r) => r.service === "decision" && r.status === "BLOCKED",
      ),
    );
  } finally {
    f.close();
  }
});
test("reports missing seed roles as BLOCKED rather than inventing a token or a passing case", async () => {
  const f = fixture();
  try {
    const mock = transport(f.contracts, { missingFinance: true });
    const report = await runRbac({
      baseUrl: "http://127.0.0.1:3010/api/v1",
      contracts: f.contracts,
      fetcher: mock.fetcher,
      fixture: ids,
    });
    assert.ok(
      report.rows.some(
        (r) => r.detail.includes("FINANCE_APPROVER") && r.status === "BLOCKED",
      ),
    );
  } finally {
    f.close();
  }
});
test("network failure is NOT_RUN, not a successful authorization refusal", async () => {
  const f = fixture();
  try {
    const fetcher = async () => {
      throw new Error("connection refused");
    };
    const report = await runRbac({
      baseUrl: "http://127.0.0.1:3010/api/v1",
      contracts: f.contracts,
      fetcher,
    });
    assert.equal(report.rows.length, 14);
    assert.ok(report.rows.every((r) => r.status === "NOT_RUN"));
    assert.equal(verdict({ status: 0 }, [0]), false);
    assert.equal(
      (
        await request(
          "http://127.0.0.1:3010/api/v1",
          "GET",
          "/auth/me",
          null,
          undefined,
          fetcher,
        )
      ).code,
      "NETWORK_UNAVAILABLE",
    );
  } finally {
    f.close();
  }
});
test("Markdown escapes response metadata and never stores access tokens", () => {
  const text = markdown({
    startedAt: "today",
    baseUrl: "http://127.0.0.1:3010/api/v1",
    mode: "unit",
    revisions: {},
    rows: [
      {
        service: "audit",
        route: "GET /audit-entries",
        role: "AUDITOR",
        expected: "200",
        actual: 403,
        status: "FAIL",
        detail: "code|with\nnewline",
      },
    ],
  });
  assert.match(text, /code\\\|with newline/);
  assert.match(text, /1 FAIL/);
});

test("uses current matrix grants rather than stale default grants", async () => {
  const f = fixture();
  try {
    const mock = transport(f.contracts, { revokeEvaluate: true });
    const report = await runRbac({
      baseUrl: "http://127.0.0.1:3010/api/v1",
      contracts: f.contracts,
      fetcher: mock.fetcher,
      fixture: ids,
    });
    assert.equal(report.matrixVersion, 1);
    assert.ok(
      report.rows.some(
        (r) =>
          r.route === "POST /evaluations" &&
          r.role === "CONTRACT_OWNER" &&
          r.actual === 403 &&
          r.status === "PASS",
      ),
    );
  } finally {
    f.close();
  }
});
