import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BaseService,
  Repository,
  isRecordVisible,
  loadPermissionMatrix,
  reloadPermissions,
  validatePermissionMatrix,
} from "../dist/index.js";

const rootDir = fileURLToPath(new URL("../../..", import.meta.url));
const defaultMatrixPath = resolve(
  rootDir,
  "packages/contracts/permissions.json",
);

let dir;
let repo;
let service;

const ownerA = {
  id: "u-owner-a",
  email: "ownera@novaan.vn",
  displayName: "Owner A",
  role: "CONTRACT_OWNER",
  organizationId: "B010",
  roleChipOrganization: "Nova An",
  partyId: "B010",
  title: "Trưởng dự án",
  permissions: [],
};

const colleagueOutsider = {
  ...ownerA,
  id: "u-owner-b",
  email: "ownerb@novaan.vn",
  displayName: "Owner B (Outsider)",
};

const legalMember = {
  ...ownerA,
  id: "u-legal-member",
  email: "legal@novaan.vn",
  displayName: "Legal Member",
  role: "LEGAL_REVIEWER",
};

const legalOutsider = {
  ...ownerA,
  id: "u-legal-outsider",
  email: "legal2@novaan.vn",
  displayName: "Legal Outsider",
  role: "LEGAL_REVIEWER",
};

const sysAdmin = {
  ...ownerA,
  id: "u-sysadmin",
  email: "sysadmin@scw.vn",
  displayName: "System Admin",
  role: "SYSTEM_ADMIN",
  organizationId: "OPS",
};

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "scw-perm-test-"));
  process.env.DATA_DIR = dir;
  process.env.STORAGE_DRIVER = "file";
  process.env.REPO_ROOT = rootDir;
  reloadPermissions(defaultMatrixPath);
  repo = new Repository();
  await repo.init();
  service = new BaseService(repo);
  await repo.mutate("organizations", (items) =>
    items.push({
      id: "S015",
      name: "Phú Minh",
      code: "S015",
      kind: "SUPPLIER",
      organizationId: "B010",
      version: 1,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    }),
  );
});

afterEach(async () => {
  reloadPermissions(defaultMatrixPath);
  await repo.onModuleDestroy();
  rmSync(dir, { recursive: true, force: true });
});

const draftBody = (code) => ({
  code,
  title: `Contract ${code}`,
  supplierId: "S015",
  contractType: "GOODS_SUPPLY",
});

test("validatePermissionMatrix catches invalid roles, scopes, keys and recordScopes with clear errors", () => {
  const valid = JSON.parse(readFileSync(defaultMatrixPath, "utf8"));
  assert.equal(
    validatePermissionMatrix(valid).roles.includes("CONTRACT_OWNER"),
    true,
  );

  assert.throws(
    () => validatePermissionMatrix([]),
    /Invalid permissions\.json: root value must be an object/,
  );

  const badRole = structuredClone(valid);
  badRole.modules[0].permissions[0].grants.GHOST_ROLE = "org";
  assert.throws(
    () => validatePermissionMatrix(badRole),
    /unknown role "GHOST_ROLE" in permission "contracts:read"/,
  );

  const badScope = structuredClone(valid);
  badScope.modules[0].permissions[0].grants.CONTRACT_OWNER = "department";
  assert.throws(
    () => validatePermissionMatrix(badScope),
    /invalid scope "department" for role "CONTRACT_OWNER" in permission "contracts:read"/,
  );

  const badRecordScope = structuredClone(valid);
  badRecordScope.recordScopes["contract-drafts"].unknownProp = ["x"];
  assert.throws(
    () => validatePermissionMatrix(badRecordScope),
    /unknown key "unknownProp" in recordScopes\["contract-drafts"\]/,
  );

  const badFile = join(dir, "broken-permissions.json");
  writeFileSync(badFile, "{not valid json");
  assert.throws(
    () => loadPermissionMatrix(badFile),
    /Invalid permissions\.json: failed to read\/parse/,
  );
});

test("contract-drafts filters list and denies detail for company users outside the contract", async () => {
  const d1 = await service.create("contract-drafts", draftBody("D1"), ownerA);
  const d2 = await service.create(
    "contract-drafts",
    draftBody("D2"),
    colleagueOutsider,
  );

  // Add legalMember directly as a contract member on d1 (not d2).
  await repo.mutate("contract-drafts", (items) => {
    const row = items.find((x) => x.id === d1.id);
    row.members = [{ userId: legalMember.id, party: "BUYER" }];
  });

  // Outsider within the same organization sees only drafts they belong to (or empty list when in none).
  const legalOutList = await service.list("contract-drafts", {}, legalOutsider);
  assert.equal(legalOutList.total, 0);
  assert.equal(legalOutList.scopeTotal, 0);
  assert.deepEqual(legalOutList.items, []);

  // Detail lookup for a draft outside the caller's contract returns 404 RECORD_NOT_FOUND.
  await assert.rejects(
    service.get("contract-drafts", d1.id, legalOutsider),
    /RECORD_NOT_FOUND/,
  );
  await assert.rejects(
    service.get("contract-drafts", d1.id, colleagueOutsider),
    /RECORD_NOT_FOUND/,
  );
  await assert.rejects(
    service.update(
      "contract-drafts",
      d1.id,
      { title: "Hacked", version: 1 },
      colleagueOutsider,
    ),
    /RECORD_NOT_FOUND/,
  );
  await assert.rejects(
    service.remove("contract-drafts", d1.id, colleagueOutsider),
    /RECORD_NOT_FOUND/,
  );

  // Colleague sees only d2; legalMember sees only d1; ownerA sees only d1.
  const ownerList = await service.list("contract-drafts", {}, ownerA);
  assert.deepEqual(
    ownerList.items.map((x) => x.id),
    [d1.id],
  );
  const memberList = await service.list("contract-drafts", {}, legalMember);
  assert.deepEqual(
    memberList.items.map((x) => x.id),
    [d1.id],
  );
  const colleagueList = await service.list(
    "contract-drafts",
    {},
    colleagueOutsider,
  );
  assert.deepEqual(
    colleagueList.items.map((x) => x.id),
    [d2.id],
  );

  // Configured role with "all" sees both drafts.
  const adminList = await service.list("contract-drafts", {}, sysAdmin);
  assert.equal(adminList.total, 2);
});

test("updating permissions.json changes record read/update scopes without code edits", async () => {
  const d1 = await service.create("contract-drafts", draftBody("CFG1"), ownerA);
  await service.create("contract-drafts", draftBody("CFG2"), colleagueOutsider);

  // Edit permissions.json so LEGAL_REVIEWER has "org" read but keeps "own" update/delete.
  const custom = JSON.parse(readFileSync(defaultMatrixPath, "utf8"));
  for (const mod of custom.modules) {
    for (const perm of mod.permissions) {
      if (perm.key === "contract-drafts:read") {
        perm.grants.LEGAL_REVIEWER = "org";
      }
    }
  }
  const customFile = join(dir, "custom-permissions.json");
  writeFileSync(customFile, JSON.stringify(custom, null, 2));
  reloadPermissions(customFile);

  const listed = await service.list("contract-drafts", {}, legalOutsider);
  assert.equal(listed.total, 2);

  // Because update remains "own", editing d1 (where legalOutsider is not a member) throws 403.
  await assert.rejects(
    service.update(
      "contract-drafts",
      d1.id,
      { title: "Blocked update", version: 1 },
      legalOutsider,
    ),
    /PERMISSION_DENIED/,
  );

  assert.equal(
    isRecordVisible("contract-drafts", "read", d1, legalOutsider),
    true,
  );
  assert.equal(
    isRecordVisible("contract-drafts", "update", d1, legalOutsider),
    false,
  );
});
