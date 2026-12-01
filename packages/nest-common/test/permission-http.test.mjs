import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import {
  bootstrapService,
  PermissionsController,
  Repository,
  BaseService,
  JwtAuthGuard,
  RolesGuard,
  signActorToken,
} from "../dist/index.js";
const require = createRequire(import.meta.url);
const { Module } = require("@nestjs/common");
const { APP_GUARD } = require("@nestjs/core");
let app, base, dir;
const actor = (role) => ({
  id: "u-http",
  role,
  organizationId: "OPS",
  email: "http@example.test",
  displayName: "HTTP test",
  partyId: null,
  roleChipOrganization: "OPS",
  title: "",
  permissions: [],
});
before(async () => {
  dir = await mkdtemp(join(tmpdir(), "permissions-http-"));
  process.env.DATA_DIR = dir;
  process.env.STORAGE_DRIVER = "file";
  process.env.API_PORT = "0";
  process.env.JWT_KEY_DIR = join(dir, "keys");
  class TestModule {}
  Module({
    controllers: [PermissionsController],
    providers: [
      Repository,
      BaseService,
      { provide: APP_GUARD, useClass: JwtAuthGuard },
      { provide: APP_GUARD, useClass: RolesGuard },
    ],
  })(TestModule);
  app = await bootstrapService({ module: TestModule, name: "identity" });
  base = `${await app.getUrl()}/api/v1/permissions`;
});
after(async () => {
  await app?.close();
  await rm(dir, { recursive: true, force: true });
});
async function request(path, role, method = "GET", body) {
  return fetch(base + path, {
    method,
    headers: {
      ...(role
        ? { Authorization: `Bearer ${signActorToken(actor(role))}` }
        : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}
test("matrix HTTP endpoints require JWT, SYSTEM_ADMIN and current permission", async () => {
  assert.equal((await request("/matrix")).status, 401);
  for (const role of ["AUDITOR", "ORG_ADMIN", "CONTRACT_OWNER"]) {
    assert.equal((await request("/matrix", role)).status, 403);
    assert.equal(
      (
        await request("/matrix/SUPPLIER/contracts%3Aread", role, "PUT", {
          scope: "none",
          reason: "Attempt",
          version: 0,
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await request("/matrix/reset", role, "POST", {
          reason: "Attempt",
          version: 0,
        })
      ).status,
      403,
    );
  }
  assert.equal((await request("/matrix", "SYSTEM_ADMIN")).status, 200);
  assert.equal((await request("/effective", "SUPPLIER")).status, 200);
});
test("HTTP writes validate DTO, return RFC 9457 errors and preserve protected administration", async () => {
  const bad = await request(
    "/matrix/SUPPLIER/contracts%3Aread",
    "SYSTEM_ADMIN",
    "PUT",
    { scope: "planet", reason: " ", version: 0, actorRole: "SYSTEM_ADMIN" },
  );
  assert.equal(bad.status, 400);
  assert.match(bad.headers.get("content-type"), /problem\+json/);
  const protectedGrant = await request(
    "/matrix/SYSTEM_ADMIN/administration%3Aupdate",
    "SYSTEM_ADMIN",
    "PUT",
    { scope: "none", reason: "Attempt", version: 0 },
  );
  assert.equal(protectedGrant.status, 409);
  assert.equal(
    (await protectedGrant.json()).code,
    "LAST_SYSTEM_ADMIN_PROTECTED",
  );
});
test("HTTP update, history, effective snapshot and reset share one versioned contract", async () => {
  const changed = await request(
    "/matrix/SUPPLIER/contracts%3Aread",
    "SYSTEM_ADMIN",
    "PUT",
    { scope: "none", reason: "Remove access", version: 0 },
  );
  assert.equal(changed.status, 200);
  assert.equal((await changed.json()).data.version, 1);
  const effective = (await (await request("/effective", "SUPPLIER")).json())
    .data;
  assert.equal(effective.modules[0].permissions[0].grants.SUPPLIER, undefined);
  const history = (
    await (await request("/matrix/history", "SYSTEM_ADMIN")).json()
  ).data;
  assert.equal(history[0].reason, "Remove access");
  assert.equal(history[0].changes[0].before, "own");
  assert.equal(history[0].matrix, undefined);
  const stale = await request("/matrix/reset", "SYSTEM_ADMIN", "POST", {
    reason: "Old",
    version: 0,
  });
  assert.equal(stale.status, 409);
  const reset = await request("/matrix/reset", "SYSTEM_ADMIN", "POST", {
    reason: "Restore",
    version: 1,
  });
  assert.equal(reset.status, 201);
  assert.equal((await reset.json()).data.version, 2);
});
