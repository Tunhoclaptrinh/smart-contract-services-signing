import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type { Actor, RecordEntity, Role } from "./types";
import { Repository } from "./repository";
import { enqueue } from "./outbox";
import { newEvent, type EventEnvelope } from "./events";
import { consume, type EventBus } from "./bus";
import type { ServiceName } from "./events";
import {
  can,
  getPermissionMatrix,
  loadPermissionMatrix,
  reloadPermissions,
  scopeWithin,
  validatePermissionMatrix,
  type PermissionMatrix,
  type PermissionScope,
} from "./permissions";

const VERSIONS = "permission-versions";
export type EditableScope = PermissionScope | "none";
export interface PermissionChange {
  role: Role;
  permissionKey: string;
  before: EditableScope;
  after: EditableScope;
}

/** The identity store owns revisions; replicas persist snapshots in their own database. */
export class PermissionStore {
  constructor(
    private repo: Repository,
    private owner = process.env.SERVICE_NAME === "identity",
  ) {}

  async current(): Promise<PermissionMatrix> {
    const versions = await this.repo.list(VERSIONS);
    const latest = versions.reduce<RecordEntity | undefined>(
      (a, b) => (!a || b.version > a.version ? b : a),
      undefined,
    );
    return latest
      ? validatePermissionMatrix(latest.matrix)
      : { ...loadPermissionMatrix(), version: 0 };
  }

  async load() {
    reloadPermissions(await this.current());
  }

  async history() {
    return (await this.repo.list(VERSIONS))
      .sort((a, b) => b.version - a.version)
      .map(({ matrix: _matrix, ...entry }) => entry);
  }

  async update(
    actor: Actor,
    role: string,
    permissionKey: string,
    scope: EditableScope,
    reason: string,
    version: number,
  ) {
    return this.write(actor, reason, version, (next) => {
      if (!next.roles.includes(role as Role))
        throw new BadRequestException("INVALID_ROLE");
      const permission = next.modules
        .flatMap((m) => m.permissions)
        .find((p) => p.key === permissionKey);
      if (!permission) throw new BadRequestException("INVALID_PERMISSION_KEY");
      if (
        scope !== "none" &&
        !["own", "assigned", "org", "all"].includes(scope)
      )
        throw new BadRequestException("INVALID_SCOPE");
      if (scope === "none") delete permission.grants[role as Role];
      else permission.grants[role as Role] = scope;
    });
  }

  async reset(actor: Actor, reason: string, version: number) {
    return this.write(actor, reason, version, (next) => {
      next.modules = loadPermissionMatrix().modules;
    });
  }

  private async write(
    actor: Actor,
    reason: string,
    version: number,
    edit: (next: PermissionMatrix) => void,
  ) {
    if (
      !this.owner ||
      actor.role !== "SYSTEM_ADMIN" ||
      !can(actor.role, "administration:update")
    )
      throw new ForbiddenException("PERMISSION_DENIED");
    if (typeof reason !== "string" || !reason.trim() || reason.length > 1000)
      throw new BadRequestException("REASON_REQUIRED");
    if (!Number.isInteger(version) || version < 0)
      throw new BadRequestException("INVALID_VERSION");
    const result = await this.repo.transact(
      [VERSIONS, "outbox"],
      (tables) => {
        const latest = tables[VERSIONS].reduce<RecordEntity | undefined>(
          (a, b) => (!a || b.version > a.version ? b : a),
          undefined,
        );
        const before = latest
          ? validatePermissionMatrix(latest.matrix)
          : { ...loadPermissionMatrix(), version: 0 };
        if (version !== (before.version ?? 0))
          throw new ConflictException("VERSION_CONFLICT");
        const next = structuredClone(before);
        edit(next);
        const changes: PermissionChange[] = [];
        for (const module of next.modules)
          for (const permission of module.permissions)
            for (const role of next.roles) {
              const prev =
                before.modules
                  .flatMap((m) => m.permissions)
                  .find((p) => p.key === permission.key)?.grants[role] ??
                "none";
              const after = permission.grants[role] ?? "none";
              if (prev === after) continue;
              // A role-level revocation affects every administrator, including the last one.
              if (
                role === "SYSTEM_ADMIN" &&
                permission.key.startsWith("administration:") &&
                after !== "all"
              )
                throw new ConflictException("LAST_SYSTEM_ADMIN_PROTECTED");
              if (
                role === actor.role &&
                after !== "none" &&
                (prev === "none" || !scopeWithin(after, prev))
              )
                throw new ForbiddenException("SELF_ESCALATION_FORBIDDEN");
              if (after !== "none" && !scopeWithin(after, next.maxScope[role]))
                throw new BadRequestException("MAX_SCOPE_EXCEEDED");
              changes.push({
                role,
                permissionKey: permission.key,
                before: prev,
                after,
              });
            }
        validatePermissionMatrix(next);
        next.version = version + 1;
        const now = new Date().toISOString();
        const revision: RecordEntity = {
          id: `permissions-${next.version}`,
          version: next.version,
          createdAt: now,
          updatedAt: now,
          matrix: next,
          actorId: actor.id,
          actorRole: actor.role,
          reason: reason.trim(),
          changes,
        };
        tables[VERSIONS].push(revision);
        enqueue(
          tables,
          newEvent({
            type: "permissions.changed",
            source: "identity",
            subject: { resource: VERSIONS, id: revision.id },
            actor,
            data: { matrix: next },
          }),
        );
        return { next, revision, changes };
      },
      ({ revision, changes }) =>
        (changes.length
          ? changes
          : [
              {
                role: "SYSTEM_ADMIN",
                permissionKey: "*",
                before: "none",
                after: "none",
              },
            ]
        ).map((change) => ({
          id: randomUUID(),
          version: 1,
          createdAt: revision.createdAt,
          updatedAt: revision.updatedAt,
          action: "PERMISSIONS_CHANGED",
          resource: VERSIONS,
          recordId: revision.id,
          actorId: actor.id,
          actorRole: actor.role,
          organizationId: actor.organizationId,
          reason: reason.trim(),
          matrixVersion: revision.version,
          ...change,
        })),
    );
    // Concurrent commits may finish in a different order; only apply a newer revision.
    if ((getPermissionMatrix().version ?? 0) < result.next.version!)
      reloadPermissions(result.next);
    return result.next;
  }

  async receive(event: EventEnvelope) {
    if (event.type !== "permissions.changed" || event.source !== "identity")
      throw new BadRequestException("INVALID_PERMISSION_EVENT");
    if (this.owner) {
      await this.load();
      return;
    }
    const next = validatePermissionMatrix(event.data.matrix);
    if (!Number.isInteger(next.version) || next.version! < 1)
      throw new BadRequestException("INVALID_VERSION");
    const defaults = loadPermissionMatrix();
    if (
      JSON.stringify(next.maxScope) !== JSON.stringify(defaults.maxScope) ||
      JSON.stringify(next.roles) !== JSON.stringify(defaults.roles)
    )
      throw new BadRequestException("INVALID_PERMISSION_EVENT");
    await this.repo.transact([VERSIONS], (tables) => {
      if (tables[VERSIONS].some((v) => v.version >= next.version!)) return;
      const now = new Date().toISOString();
      tables[VERSIONS].splice(0, tables[VERSIONS].length, {
        id: event.id,
        version: next.version!,
        createdAt: now,
        updatedAt: now,
        matrix: next,
      });
    });
    await this.load();
  }
}

/** Durable fanout plus a startup request gives new replicas the current owner snapshot. */
export async function syncPermissions(
  bus: EventBus,
  repo: Repository,
  name: ServiceName,
) {
  const store = new PermissionStore(repo, name === "identity");
  const publish = async () => {
    const matrix = await store.current();
    if (!matrix.version) return;
    await bus.publish(
      newEvent({
        type: "permissions.changed",
        source: "identity",
        subject: { resource: VERSIONS, id: String(matrix.version) },
        data: { matrix },
      }),
    );
  };
  await consume(bus, repo, {
    queue: `${name}.permissions`,
    types: ["permissions.changed"],
    handle: (event) => store.receive(event),
  });
  if (name === "identity") {
    await consume(bus, repo, {
      queue: "identity.permission-sync",
      types: ["permissions.sync_requested"],
      handle: publish,
    });
    await publish();
  } else {
    await bus.publish(
      newEvent({
        type: "permissions.sync_requested",
        source: name,
        subject: { resource: VERSIONS, id: name },
        data: {},
      }),
    );
  }
}
