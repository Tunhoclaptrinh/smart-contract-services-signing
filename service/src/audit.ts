import { randomUUID } from "node:crypto";
import type { Actor, RecordEntity } from "@sc/nest-common";

export function auditEntry(
  action: string,
  resource: string,
  recordId: string,
  actor: Actor,
): RecordEntity {
  const now = new Date().toISOString();
  return {
    id: randomUUID(),
    version: 1,
    createdAt: now,
    updatedAt: now,
    action,
    resource,
    recordId,
    actor,
  };
}
