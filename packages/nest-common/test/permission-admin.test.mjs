import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  PermissionStore,
  Repository,
  can,
  getPermissionMatrix,
  loadPermissionMatrix,
  reloadPermissions,
  validatePermissionMatrix,
  verifyChain,
  MemoryBus,
  newEvent,
  syncPermissions,
} from "../dist/index.js";

let repo, store, dir;
const admin = { id: "admin", role: "SYSTEM_ADMIN", organizationId: "OPS" };
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "permissions-admin-"));
  process.env.DATA_DIR = dir;
  process.env.STORAGE_DRIVER = "file";
  reloadPermissions();
  repo = new Repository();
  await repo.init();
  store = new PermissionStore(repo, true);
});
afterEach(async () => {
  await repo.onModuleDestroy();
  reloadPermissions();
  await rm(dir, { recursive: true, force: true });
});

test("updates apply to the guards immediately and survive storage restart", async () => {
  await store.update(
    admin,
    "SUPPLIER",
    "contracts:read",
    "none",
    "Remove access",
    0,
  );
  assert.equal(can("SUPPLIER", "contracts:read"), false);
  const reopened = new Repository();
  await reopened.init();
  reloadPermissions();
  await new PermissionStore(reopened).load();
  assert.equal(can("SUPPLIER", "contracts:read"), false);
  assert.equal(getPermissionMatrix().version, 1);
  await reopened.onModuleDestroy();
});
test("only SYSTEM_ADMIN with administration:update can change grants", async () => {
  await assert.rejects(
    store.update(
      { ...admin, role: "ORG_ADMIN" },
      "SUPPLIER",
      "contracts:read",
      "org",
      "Attempt",
      0,
    ),
    /PERMISSION_DENIED/,
  );
  const next = loadPermissionMatrix();
  delete next.modules
    .find((m) => m.key === "administration")
    .permissions.find((p) => p.key === "administration:update").grants
    .SYSTEM_ADMIN;
  reloadPermissions(next);
  await assert.rejects(store.reset(admin, "Attempt", 0), /PERMISSION_DENIED/);
});
test("the role-wide administration grant cannot be stripped even with several admin accounts", async () => {
  for (const key of ["administration:read", "administration:update"])
    await assert.rejects(
      store.update(admin, "SYSTEM_ADMIN", key, "none", "Attempt", 0),
      /LAST_SYSTEM_ADMIN_PROTECTED/,
    );
  assert.equal((await store.history()).length, 0);
  assert.equal((await repo.list("outbox")).length, 0);
});
test("own-role escalation and reset bypass are rejected", async () => {
  await store.update(admin, "SYSTEM_ADMIN", "users:read", "org", "Reduce", 0);
  await assert.rejects(
    store.update(admin, "SYSTEM_ADMIN", "users:read", "all", "Restore", 1),
    /SELF_ESCALATION_FORBIDDEN/,
  );
  await assert.rejects(
    store.reset(admin, "Reset", 1),
    /SELF_ESCALATION_FORBIDDEN/,
  );
});
test("ceilings reject all scope for a role outside the allowlist, including on load", async () => {
  await assert.rejects(
    store.update(admin, "SUPPLIER", "contracts:read", "all", "Attempt", 0),
    /MAX_SCOPE_EXCEEDED/,
  );
  const next = loadPermissionMatrix();
  next.modules[0].permissions[0].grants.SUPPLIER = "all";
  assert.throws(() => validatePermissionMatrix(next), /maxScope/);
  delete next.maxScope.SUPPLIER;
  assert.throws(() => validatePermissionMatrix(next), /maxScope/);
});
test("audit seals actor, target role, permission, before, after and required reason with the outbox", async () => {
  await store.update(
    admin,
    "SUPPLIER",
    "contracts:read",
    "org",
    "  Expand for review  ",
    0,
  );
  const [entry] = await repo.list("audit");
  for (const [k, value] of Object.entries({
    actorId: "admin",
    actorRole: "SYSTEM_ADMIN",
    role: "SUPPLIER",
    permissionKey: "contracts:read",
    before: "own",
    after: "org",
    reason: "Expand for review",
    matrixVersion: 1,
  }))
    assert.equal(entry[k], value);
  assert.equal(verifyChain(await repo.list("audit")).ok, true);
  const [outbox] = await repo.list("outbox");
  assert.equal(outbox.event.type, "permissions.changed");
  assert.equal(outbox.event.data.matrix.version, 1);
});
test("reset restores defaults and adds an auditable version", async () => {
  await store.update(admin, "SUPPLIER", "contracts:read", "none", "Remove", 0);
  await store.reset(admin, "Restore defaults", 1);
  assert.equal(can("SUPPLIER", "contracts:read"), true);
  assert.deepEqual(
    (await store.current()).modules,
    loadPermissionMatrix().modules,
  );
  assert.equal((await store.history())[0].version, 2);
  assert.equal(verifyChain(await repo.list("audit")).ok, true);
});
test("invalid role, permission, scope, blank reason and stale writes never persist", async () => {
  for (const args of [
    ["GHOST", "contracts:read", "org", "Reason", 0],
    ["SUPPLIER", "unknown:read", "org", "Reason", 0],
    ["SUPPLIER", "contracts:read", "planet", "Reason", 0],
    ["SUPPLIER", "contracts:read", "org", " ", 0],
    ["SUPPLIER", "contracts:read", "org", "Reason", 9],
  ])
    await assert.rejects(store.update(admin, ...args));
  assert.equal((await store.history()).length, 0);
});
test("concurrent edits accept one revision and reject the stale one", async () => {
  const results = await Promise.allSettled([
    store.update(admin, "SUPPLIER", "contracts:read", "none", "First", 0),
    store.update(admin, "SUPPLIER", "contracts:read", "org", "Second", 0),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal((await store.history()).length, 1);
});
test("replicas reload newer events, ignore stale events and reject untrusted producers", async () => {
  const matrix = await store.update(
    admin,
    "SUPPLIER",
    "contracts:read",
    "none",
    "Remove",
    0,
  );
  process.env.DATA_DIR = join(dir, "replica");
  const replica = new Repository();
  await replica.init();
  const follower = new PermissionStore(replica, false);
  const event = newEvent({
    source: "identity",
    type: "permissions.changed",
    subject: { resource: "permission-versions", id: "1" },
    data: { matrix },
  });
  reloadPermissions();
  await follower.receive(event);
  assert.equal(can("SUPPLIER", "contracts:read"), false);
  await follower.receive(event);
  assert.equal((await replica.list("permission-versions")).length, 1);
  await assert.rejects(
    follower.receive({ ...event, source: "contract" }),
    /INVALID_PERMISSION_EVENT/,
  );
  await replica.onModuleDestroy();
});
test("a newly started service requests the current identity snapshot over the bus", async () => {
  await store.update(admin, "SUPPLIER", "contracts:read", "none", "Remove", 0);
  const bus = new MemoryBus();
  await syncPermissions(bus, repo, "identity");
  process.env.DATA_DIR = join(dir, "new-service");
  const replica = new Repository();
  await replica.init();
  await syncPermissions(bus, replica, "contract");
  assert.equal((await new PermissionStore(replica).current()).version, 1);
  await bus.close();
  await replica.onModuleDestroy();
});
