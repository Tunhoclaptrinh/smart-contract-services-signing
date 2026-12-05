/** Live gateway/service RBAC checks. Defaults to the isolated scwb gateway, never port 3000. */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadContracts } from "./rbac-contracts.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROLES = [
  "CONTRACT_OWNER",
  "FINANCE_APPROVER",
  "SUPPLIER",
  "SYSTEM_ADMIN",
  "ORG_ADMIN",
  "ADMIN_AUDITOR",
  "AUDITOR",
];

export function validateBase(input) {
  const url = new URL(input);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error(
      "Use an HTTP(S) API base without credentials, query or fragment",
    );
  if ([3000, 5173, 15672, 15682, 5432, 5433, 5672].includes(Number(url.port)))
    throw new Error("That port is excluded from the isolated RBAC check");
  return url.href.replace(/\/$/, "");
}

export async function request(
  base,
  method,
  path,
  token,
  body,
  fetcher = fetch,
) {
  try {
    const response = await fetcher(base + path, {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await response.json().catch(() => null);
    return {
      status: response.status,
      code: json?.code ?? "",
      data: json?.data,
      requestId: response.headers.get("x-request-id") ?? "",
    };
  } catch {
    return { status: 0, code: "NETWORK_UNAVAILABLE" };
  }
}

export function verdict(result, expected) {
  return expected.includes(result.status) && result.status !== 0;
}

function revision(directory) {
  const git = (...args) =>
    execFileSync("git", ["-C", directory, ...args], {
      encoding: "utf8",
    }).trim();
  return {
    commit: git("rev-parse", "HEAD"),
    dirty: !!git("status", "--porcelain"),
  };
}

export function markdown(report) {
  const escape = (s) =>
    String(s ?? "")
      .replaceAll("|", "\\|")
      .replace(/[\r\n]/g, " ");
  const rows = report.rows.map(
    (r) =>
      `| ${[r.service, r.route, r.role, r.expected, r.actual, r.status, r.detail].map(escape).join(" | ")} |`,
  );
  return [
    "# Kiểm tra RBAC",
    "",
    `Thời điểm UTC: ${report.startedAt}. Gateway: ${report.baseUrl}. Chế độ: ${report.mode}.`,
    "",
    `Phiên bản ma trận quyền: ${report.matrixVersion ?? "chưa đọc được"}.`,
    "",
    "| Service | Commit | Working tree |",
    "| --- | --- | --- |",
    ...Object.entries(report.revisions).map(
      ([name, r]) =>
        `| ${name} | ${r.commit} | ${r.dirty ? "dirty" : "clean"} |`,
    ),
    "",
    "| Service | Route | Vai trò / ca | Mong đợi | Thực tế | Kết quả | Ghi chú |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...rows,
    "",
    `Tổng: ${report.rows.filter((r) => r.status === "PASS").length} PASS; ${report.rows.filter((r) => r.status === "FAIL").length} FAIL; ${report.rows.filter((r) => r.status === "BLOCKED").length} BLOCKED; ${report.rows.filter((r) => r.status === "NOT_RUN").length} NOT_RUN.`,
    "BLOCKED/NOT_RUN không phải bằng chứng quyền đã đạt. Bất kỳ dòng không PASS ở chế độ live đều làm lệnh thoát 1.",
    "",
  ].join("\n");
}

/** The injected transport is only for unit tests; normal CLI calls the supplied gateway. */
export async function runRbac({
  baseUrl,
  contracts,
  bootstrap,
  fetcher = fetch,
  fixture = {},
}) {
  const report = {
    startedAt: new Date().toISOString(),
    baseUrl: validateBase(baseUrl),
    mode: "live",
    revisions: {},
    rows: [],
  };
  for (const [name, value] of contracts.services)
    report.revisions[name] = revision(value.directory);
  const add = (
    service,
    route,
    role,
    expected,
    result,
    detail = "",
    predicate,
  ) => {
    const passed = predicate ? predicate(result) : verdict(result, expected);
    report.rows.push({
      service,
      route,
      role,
      expected: Array.isArray(expected) ? expected.join("/") : expected,
      actual: result.status || result.code,
      status: passed ? "PASS" : "FAIL",
      detail: [detail, result.code, result.requestId]
        .filter(Boolean)
        .join("; "),
    });
  };
  const blocked = (service, route, detail) =>
    report.rows.push({
      service,
      route,
      role: "precondition",
      expected: "known authorized fixture",
      actual: "unavailable",
      status: "BLOCKED",
      detail,
    });
  const accounts = await request(
    report.baseUrl,
    "GET",
    "/auth/demo-accounts",
    null,
    undefined,
    fetcher,
  );
  if (accounts.status !== 200) {
    for (const target of contracts.targets)
      report.rows.push({
        service: target.service,
        route: `${target.method} ${target.path}`,
        role: "all",
        expected: "401/403/tenant isolation",
        actual: accounts.code || accounts.status,
        status: "NOT_RUN",
        detail:
          "Gateway/demo directory unavailable; no authorization conclusion",
      });
    return report;
  }
  const directory = [
    ...(accounts.data?.accounts ?? []),
    ...(accounts.data?.organizations ?? []).flatMap((g) => g.accounts ?? []),
  ];
  const actors = [];
  for (const role of ROLES) {
    const account = directory.find((a) => a.role === role);
    if (!account) {
      blocked(
        "identity",
        "/auth/demo-login",
        `No seed account with role ${role}`,
      );
      continue;
    }
    const auth = await request(
      report.baseUrl,
      "POST",
      "/auth/demo-login",
      null,
      { email: account.email },
      fetcher,
    );
    const token = auth.data?.accessToken ?? auth.data?.token;
    if (auth.status === 200 && token)
      actors.push({ ...account, ...auth.data.user, token });
    else
      blocked(
        "identity",
        "/auth/demo-login",
        `Demo login failed for ${role}: HTTP ${auth.status}`,
      );
  }
  const system = actors.find((a) => a.role === "SYSTEM_ADMIN");
  const snapshot = system
    ? await request(
        report.baseUrl,
        "GET",
        "/permissions/matrix",
        system.token,
        undefined,
        fetcher,
      )
    : null;
  const effective =
    snapshot?.status === 200 && Array.isArray(snapshot.data?.modules)
      ? new Map(
          snapshot.data.modules
            .flatMap((m) => m.permissions)
            .map((p) => [p.key, p.grants]),
        )
      : null;
  const ready =
    effective && contracts.targets.every((t) => effective.has(t.permission));
  report.matrixVersion = snapshot?.data?.version ?? null;
  const grantsFor = (permission) => effective?.get(permission) ?? {};
  const owner = actors.find((a) => a.role === "CONTRACT_OWNER");
  for (const target of contracts.targets) {
    const route = `${target.method} ${target.path}`;
    const body = target.method === "GET" ? undefined : {};
    for (const [label, token] of [
      ["no token", null],
      ["forged token", "invalid.jwt.signature"],
    ])
      add(
        target.service,
        route,
        label,
        [401],
        await request(
          report.baseUrl,
          target.method,
          target.path,
          token,
          body,
          fetcher,
        ),
        target.permissionSource,
      );
    if (!ready) {
      blocked(
        target.service,
        route,
        "Current administrative permission matrix unavailable; role expectations are not guessed",
      );
      continue;
    }
    const denied = actors.filter((a) => !grantsFor(target.permission)[a.role]);
    if (!denied.length)
      blocked(target.service, route, "No seeded role without this permission");
    for (const actor of denied)
      add(
        target.service,
        route,
        actor.role,
        [403],
        await request(
          report.baseUrl,
          target.method,
          target.path,
          actor.token,
          body,
          fetcher,
        ),
        target.permission,
      );
    if (target.method === "GET") {
      const allowed = actors.filter(
        (a) => grantsFor(target.permission)[a.role],
      );
      if (!allowed.length)
        blocked(target.service, route, "No seeded role granted this read");
      for (const actor of allowed)
        add(
          target.service,
          route,
          actor.role,
          [200],
          await request(
            report.baseUrl,
            target.method,
            target.path,
            actor.token,
            undefined,
            fetcher,
          ),
          `positive read; ${target.permission}`,
        );
    }
  }
  if (!ready) return report;
  if (bootstrap) {
    try {
      fixture = { ...fixture, ...(await bootstrap(report.baseUrl)) };
    } catch {
      blocked(
        "gateway",
        "E2E fixture bootstrap",
        "E2E did not produce a signed fixture; existing checks above remain valid",
      );
    }
  }
  if (owner && fixture.contractId) {
    const view = await request(
      report.baseUrl,
      "GET",
      `/executions/${encodeURIComponent(fixture.contractId)}`,
      owner.token,
      undefined,
      fetcher,
    );
    fixture.milestoneId ??= view.data?.milestones?.[0]?.id;
  }
  const supplier = actors.find((a) => a.role === "SUPPLIER");
  // A different organization is not automatically foreign: the counterparty and signers are legitimate members.
  const foreignAccounts = directory.filter(
    (a) =>
      a.organizationId &&
      a.organizationId !== owner?.organizationId &&
      a.organizationId !== supplier?.organizationId,
  );
  const foreignActors = new Map();
  async function foreignFor(permission) {
    const account = foreignAccounts.find((a) => grantsFor(permission)[a.role]);
    if (!account) return null;
    if (!foreignActors.has(account.email)) {
      const auth = await request(
        report.baseUrl,
        "POST",
        "/auth/demo-login",
        null,
        { email: account.email },
        fetcher,
      );
      if (auth.status !== 200) return null;
      foreignActors.set(account.email, {
        ...account,
        ...auth.data.user,
        token: auth.data.accessToken ?? auth.data.token,
      });
    }
    return foreignActors.get(account.email);
  }
  const scopes = [
    ["contract", "/contracts/{id}", fixture.contractId, "contracts:read"],
    ["signing", "/signing-sessions/{id}", fixture.sessionId, "signing:verify"],
    [
      "execution",
      "/executions/{contractId}",
      fixture.contractId,
      "contracts:read",
    ],
    [
      "decision",
      "/decisions/{milestoneId}",
      fixture.milestoneId,
      "engine:read",
    ],
    [
      "payment",
      "/payment-orders/{id}",
      fixture.paymentOrderId,
      "payments:transfer",
    ],
  ];
  for (const [service, template, id, permission] of scopes) {
    contracts.route(service, "GET", template);
    const path = template.replace(/\{[^}]+\}/, encodeURIComponent(id ?? ""));
    const own = actors.find(
      (a) =>
        a.organizationId === owner?.organizationId &&
        grantsFor(permission)[a.role],
    );
    if (!id || !own) {
      blocked(
        service,
        `GET ${template}`,
        "Missing owned record or authorized same-organization actor",
      );
      continue;
    }
    const positive = await request(
      report.baseUrl,
      "GET",
      path,
      own.token,
      undefined,
      fetcher,
    );
    if (positive.status !== 200) {
      blocked(
        service,
        `GET ${path}`,
        `Owned positive control is HTTP ${positive.status}; a foreign 404 would prove nothing`,
      );
      continue;
    }
    const foreign = await foreignFor(permission);
    if (!foreign) {
      blocked(
        service,
        `GET ${path}`,
        "No permitted seed account outside both contract parties",
      );
      continue;
    }
    add(
      service,
      `GET ${path}`,
      `${foreign.role}; other organization`,
      [403, 404],
      await request(
        report.baseUrl,
        "GET",
        path,
        foreign.token,
        undefined,
        fetcher,
      ),
      "BR-A01; owned positive control was 200",
    );
  }
  // Audit lists have no item GET: require a global foreign record and a non-empty own-org control.
  const globalAuditor = actors.find(
    (a) =>
      a.role === "AUDITOR" && grantsFor("audit-entries:read").AUDITOR === "all",
  );
  const controller = actors.find(
    (a) =>
      a.role === "ADMIN_AUDITOR" &&
      grantsFor("audit-entries:read").ADMIN_AUDITOR === "org",
  );
  if (globalAuditor && controller) {
    const all = await request(
      report.baseUrl,
      "GET",
      "/audit-entries?limit=100",
      globalAuditor.token,
      undefined,
      fetcher,
    );
    const own = await request(
      report.baseUrl,
      "GET",
      "/audit-entries?limit=100",
      controller.token,
      undefined,
      fetcher,
    );
    const org = (row) => row.organizationId ?? row.actor?.organizationId;
    const foreign = all.data?.items?.find(
      (row) => org(row) && org(row) !== controller.organizationId,
    );
    if (
      !foreign ||
      !own.data?.items?.length ||
      own.data.items.some((row) => !org(row))
    )
      blocked(
        "audit",
        "GET /audit-entries",
        "Need a global foreign record, non-empty scoped control and explicit organization metadata",
      );
    else
      add(
        "audit",
        "GET /audit-entries",
        "ADMIN_AUDITOR; org filter",
        "200; no foreign rows",
        own,
        "AUDITOR all is an intentional scope",
        (r) =>
          r.status === 200 &&
          r.data.items.every((row) => org(row) === controller.organizationId),
      );
  } else
    blocked(
      "audit",
      "GET /audit-entries",
      "Missing scoped controller/global auditor",
    );
  const admin = actors.find((a) => a.role === "ORG_ADMIN");
  if (
    admin &&
    supplier &&
    grantsFor("users:reset-password")[admin.role] &&
    admin.organizationId !== supplier.organizationId
  ) {
    contracts.route("identity", "POST", "/auth/users/{id}/password");
    const path = `/auth/users/${encodeURIComponent(supplier.id)}/password`;
    add(
      "identity",
      `POST ${path}`,
      "ORG_ADMIN; other organization",
      [403, 404],
      await request(
        report.baseUrl,
        "POST",
        path,
        admin.token,
        { password: `Rbac-${randomUUID()}!` },
        fetcher,
      ),
      "Last scope probe: a vulnerable service may change the demo password; use only the disposable scwb stack",
    );
  } else
    blocked(
      "identity",
      "POST /auth/users/{id}/password",
      "Need two known users in different organizations",
    );
  return report;
}

async function main() {
  const args = process.argv.slice(2);
  const option = (name) =>
    args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
  const baseUrl = validateBase(
    args.find((s) => /^https?:/.test(s)) ?? "http://127.0.0.1:3010/api/v1",
  );
  const contracts = loadContracts(ROOT);
  let report;
  if (args.includes("--plan")) {
    report = {
      startedAt: new Date().toISOString(),
      baseUrl,
      mode: "plan; no HTTP requests",
      revisions: Object.fromEntries(
        [...contracts.services].map(([n, s]) => [n, revision(s.directory)]),
      ),
      rows: contracts.targets.map((t) => ({
        service: t.service,
        route: `${t.method} ${t.path}`,
        role: t.permission,
        expected: "401 without/forged token; 403 without grant",
        actual: "NOT_RUN",
        status: "NOT_RUN",
        detail: t.permissionSource,
      })),
    };
  } else {
    let directory;
    try {
      const fixture = option("--fixtures")
        ? JSON.parse(readFileSync(option("--fixtures"), "utf8"))
        : {};
      const bootstrap =
        args.includes("--no-bootstrap") || option("--fixtures")
          ? undefined
          : async (base) => {
              directory = mkdtempSync(join(tmpdir(), "scw-rbac-"));
              const out = join(directory, "e2e.json");
              execFileSync(
                process.execPath,
                [
                  join(ROOT, "scripts/e2e.mjs"),
                  base,
                  "--out",
                  out,
                  "--require-steps",
                  "1,2,3,4,5,6,7,8,9,10",
                ],
                {
                  env: { ...process.env, E2E_DOCKER_LOGS: "0" },
                  stdio: "pipe",
                  timeout: 180000,
                },
              );
              return JSON.parse(readFileSync(out, "utf8"));
            };
      report = await runRbac({ baseUrl, contracts, bootstrap, fixture });
    } finally {
      if (directory) rmSync(directory, { recursive: true, force: true });
    }
  }
  console.log(markdown(report));
  if (option("--json"))
    writeFileSync(option("--json"), JSON.stringify(report, null, 2) + "\n");
  process.exitCode = report.mode.startsWith("plan")
    ? 0
    : report.rows.some((r) => r.status !== "PASS")
      ? 1
      : 0;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  main().catch((error) => {
    console.error(`RBAC setup failed: ${error.message}`);
    process.exitCode = 1;
  });
}
