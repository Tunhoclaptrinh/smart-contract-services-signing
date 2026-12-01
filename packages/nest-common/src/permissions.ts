import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { SetMetadata } from "@nestjs/common";
import type { Actor, Role } from "./types";
import { repoRoot } from "./paths";

export const VALID_PERMISSION_SCOPES = [
  "all",
  "org",
  "own",
  "assigned",
] as const;

export type PermissionScope = (typeof VALID_PERMISSION_SCOPES)[number];

export interface RecordScopeRule {
  orgFields?: string[];
  ownerFields?: string[];
  memberFields?: string[];
  memberIdKeys?: string[];
  assignedFields?: string[];
}

export interface PermissionMatrix {
  $comment?: string;
  roles: Role[];
  maxScope: Record<Role, PermissionScope>;
  version?: number;
  modules: {
    key: string;
    permissions: {
      key: string;
      grants: Partial<Record<Role, PermissionScope>>;
    }[];
  }[];
  recordScopes?: Record<string, RecordScopeRule>;
}

const DEFAULT_RECORD_SCOPE: Required<RecordScopeRule> = {
  orgFields: ["organizationId"],
  ownerFields: ["createdBy", "ownerId", "actorId"],
  memberFields: ["members", "signers"],
  memberIdKeys: ["userId", "id"],
  assignedFields: ["assignedTo", "assigneeId"],
};

const ALLOWED_RECORD_SCOPE_KEYS = new Set<keyof RecordScopeRule>([
  "orgFields",
  "ownerFields",
  "memberFields",
  "memberIdKeys",
  "assignedFields",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function assertNonEmptyStringArray(value: unknown, path: string): string[] {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.some((item) => typeof item !== "string" || !item.trim())
  )
    throw new Error(
      `Invalid permissions.json: ${path} must be a non-empty array of non-empty strings`,
    );
  return value;
}

/**
 * Validates the permission matrix JSON structure before any route or CRUD query relies on it,
 * failing loudly at startup when roles, scopes, keys or record scope rules are malformed.
 */
export function validatePermissionMatrix(raw: unknown): PermissionMatrix {
  if (!isPlainObject(raw))
    throw new Error("Invalid permissions.json: root value must be an object");

  const roles = assertNonEmptyStringArray(raw.roles, "roles");
  const roleSet = new Set<string>();
  for (const role of roles) {
    if (roleSet.has(role))
      throw new Error(`Invalid permissions.json: duplicate role "${role}"`);
    roleSet.add(role);
  }

  if (
    !isPlainObject(raw.maxScope) ||
    Object.keys(raw.maxScope).length !== roles.length
  )
    throw new Error("Invalid permissions.json: maxScope must cover every role");
  for (const role of roles)
    if (
      !(VALID_PERMISSION_SCOPES as readonly unknown[]).includes(
        raw.maxScope[role],
      )
    )
      throw new Error(
        `Invalid permissions.json: invalid maxScope for role "${role}"`,
      );

  if (!Array.isArray(raw.modules) || raw.modules.length === 0)
    throw new Error(
      "Invalid permissions.json: modules must be a non-empty array",
    );

  const moduleKeys = new Set<string>();
  const permissionKeys = new Set<string>();
  for (const [mIndex, mod] of raw.modules.entries()) {
    if (!isPlainObject(mod))
      throw new Error(
        `Invalid permissions.json: modules[${mIndex}] must be an object`,
      );
    if (typeof mod.key !== "string" || !mod.key.trim())
      throw new Error(
        `Invalid permissions.json: modules[${mIndex}].key must be a non-empty string`,
      );
    if (moduleKeys.has(mod.key))
      throw new Error(
        `Invalid permissions.json: duplicate module key "${mod.key}"`,
      );
    moduleKeys.add(mod.key);

    if (!Array.isArray(mod.permissions))
      throw new Error(
        `Invalid permissions.json: modules["${mod.key}"].permissions must be an array`,
      );

    for (const [pIndex, perm] of mod.permissions.entries()) {
      if (!isPlainObject(perm))
        throw new Error(
          `Invalid permissions.json: modules["${mod.key}"].permissions[${pIndex}] must be an object`,
        );
      if (
        typeof perm.key !== "string" ||
        !/^[a-z][a-z0-9-]*:[a-z][a-z0-9-]*$/.test(perm.key)
      )
        throw new Error(
          `Invalid permissions.json: invalid permission key "${String(perm.key)}" in module "${mod.key}"`,
        );
      if (permissionKeys.has(perm.key))
        throw new Error(
          `Invalid permissions.json: duplicate permission key "${perm.key}"`,
        );
      permissionKeys.add(perm.key);

      if (!isPlainObject(perm.grants))
        throw new Error(
          `Invalid permissions.json: permissions["${perm.key}"].grants must be an object`,
        );

      for (const [role, scope] of Object.entries(perm.grants)) {
        if (!roleSet.has(role))
          throw new Error(
            `Invalid permissions.json: unknown role "${role}" in permission "${perm.key}"`,
          );
        if (
          typeof scope !== "string" ||
          !(VALID_PERMISSION_SCOPES as readonly string[]).includes(scope)
        )
          throw new Error(
            `Invalid permissions.json: invalid scope "${String(scope)}" for role "${role}" in permission "${perm.key}" (expected one of: ${VALID_PERMISSION_SCOPES.join(", ")})`,
          );
        if (
          !scopeWithin(
            scope as PermissionScope,
            raw.maxScope[role] as PermissionScope,
          )
        )
          throw new Error(
            `Invalid permissions.json: scope exceeds maxScope for role "${role}"`,
          );
      }
    }
  }

  if (raw.recordScopes !== undefined) {
    if (!isPlainObject(raw.recordScopes))
      throw new Error(
        "Invalid permissions.json: recordScopes must be an object mapping resource names to rules",
      );
    for (const [resource, rule] of Object.entries(raw.recordScopes)) {
      if (!resource.trim())
        throw new Error(
          "Invalid permissions.json: recordScopes keys must be non-empty strings",
        );
      if (!isPlainObject(rule))
        throw new Error(
          `Invalid permissions.json: recordScopes["${resource}"] must be an object`,
        );
      for (const [field, list] of Object.entries(rule)) {
        if (!ALLOWED_RECORD_SCOPE_KEYS.has(field as keyof RecordScopeRule))
          throw new Error(
            `Invalid permissions.json: unknown key "${field}" in recordScopes["${resource}"]`,
          );
        assertNonEmptyStringArray(list, `recordScopes["${resource}"].${field}`);
      }
    }
  }

  return raw as unknown as PermissionMatrix;
}

function defaultMatrixPath() {
  return (
    process.env.PERMISSIONS_PATH ??
    resolve(repoRoot(), "packages/contracts/permissions.json")
  );
}

/** Reads and validates a permission matrix file without altering global state. */
export function loadPermissionMatrix(
  filePath = defaultMatrixPath(),
): PermissionMatrix {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(filePath, "utf8"));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Invalid permissions.json: failed to read/parse "${filePath}": ${detail}`,
    );
  }
  return validatePermissionMatrix(parsed);
}

/** own and assigned overlap but neither contains the other. */
export function scopeWithin(
  scope: PermissionScope,
  ceiling: PermissionScope,
): boolean {
  return (
    scope === ceiling ||
    ceiling === "all" ||
    (ceiling === "org" && scope !== "all")
  );
}

export let matrix: PermissionMatrix = {
  roles: [],
  modules: [],
  maxScope: {} as Record<Role, PermissionScope>,
};
const granted = new Map<Role, Map<string, PermissionScope>>();
const recordScopes = new Map<string, Required<RecordScopeRule>>();

/** Reloads and validates `permissions.json` at startup or when config changes without code edits. */
export function reloadPermissions(
  source: string | PermissionMatrix = defaultMatrixPath(),
): PermissionMatrix {
  const next =
    typeof source === "string"
      ? loadPermissionMatrix(source)
      : validatePermissionMatrix(structuredClone(source));
  granted.clear();
  for (const module of next.modules)
    for (const permission of module.permissions)
      for (const [role, scope] of Object.entries(permission.grants)) {
        if (!granted.has(role as Role)) granted.set(role as Role, new Map());
        granted
          .get(role as Role)!
          .set(permission.key, scope as PermissionScope);
      }
  recordScopes.clear();
  for (const [resource, rule] of Object.entries(next.recordScopes ?? {}))
    recordScopes.set(resource, {
      orgFields: rule.orgFields ?? DEFAULT_RECORD_SCOPE.orgFields,
      ownerFields: rule.ownerFields ?? DEFAULT_RECORD_SCOPE.ownerFields,
      memberFields: rule.memberFields ?? DEFAULT_RECORD_SCOPE.memberFields,
      memberIdKeys: rule.memberIdKeys ?? DEFAULT_RECORD_SCOPE.memberIdKeys,
      assignedFields:
        rule.assignedFields ?? DEFAULT_RECORD_SCOPE.assignedFields,
    });
  matrix = next;
  return next;
}

reloadPermissions();

export function getPermissionMatrix(): PermissionMatrix {
  return structuredClone(matrix);
}

export function can(role: Role, permission: string): boolean {
  return granted.get(role)?.has(permission) ?? false;
}

export function scopeOf(
  role: Role,
  permission: string,
): PermissionScope | undefined {
  return granted.get(role)?.get(permission);
}

export function permissionsFor(role: Role): string[] {
  return [...(granted.get(role)?.keys() ?? [])].sort();
}

export function recordScopeRule(resource: string): Required<RecordScopeRule> {
  return (
    recordScopes.get(resource) ?? {
      ...DEFAULT_RECORD_SCOPE,
      orgFields:
        resource === "organizations" ? ["id"] : DEFAULT_RECORD_SCOPE.orgFields,
    }
  );
}

function entryMatchesUser(
  entry: unknown,
  userId: string,
  idKeys: string[],
): boolean {
  if (typeof entry === "string") return entry === userId;
  if (!isPlainObject(entry)) return false;
  return idKeys.some((key) => entry[key] === userId);
}

function fieldMatchesUser(
  value: unknown,
  userId: string,
  idKeys: string[],
): boolean {
  if (Array.isArray(value))
    return value.some((item) => entryMatchesUser(item, userId, idKeys));
  return entryMatchesUser(value, userId, idKeys);
}

/**
 * Evaluates row-level access from `permissions.json` (`all`, `org`, `own`, `assigned`) using
 * the resource's configured `recordScopes` fields so list queries and single-record lookups
 * enforce identical record visibility.
 */
export function isRecordVisible(
  resource: string,
  operation: string,
  item: Record<string, unknown>,
  actor: Pick<Actor, "id" | "role" | "organizationId">,
): boolean {
  const scope = scopeOf(actor.role, `${resource}:${operation}`);
  if (!scope) return false;
  if (scope === "all") return true;

  const rule = recordScopeRule(resource);
  const inOrg = rule.orgFields.some(
    (field) => item[field] === actor.organizationId,
  );
  if (!inOrg) return false;
  if (scope === "org") return true;

  if (scope === "own") {
    const isOwner = rule.ownerFields.some((field) =>
      fieldMatchesUser(item[field], actor.id, rule.memberIdKeys),
    );
    const isMember = rule.memberFields.some((field) =>
      fieldMatchesUser(item[field], actor.id, rule.memberIdKeys),
    );
    return isOwner || isMember;
  }

  return (
    rule.assignedFields.some((field) =>
      fieldMatchesUser(item[field], actor.id, rule.memberIdKeys),
    ) ||
    rule.ownerFields.some((field) =>
      fieldMatchesUser(item[field], actor.id, rule.memberIdKeys),
    )
  );
}

export const PERMISSION_KEY = "permission";
/** Requires a permission from the matrix; checked by RolesGuard after authentication. */
export const RequirePermission = (permission: string) =>
  SetMetadata(PERMISSION_KEY, permission);
