import { randomUUID } from "node:crypto";
import { auditContext } from "./audit-events";
import type { Actor } from "./types";

/**
 * Events between services (v1; packages/contracts/schemas/event-envelope.v1.json is the
 * contract, packages/contracts/events.json the catalogue). Consumers deduplicate by `id`.
 */
export type ServiceName =
  | "identity"
  | "contract"
  | "signing"
  | "execution"
  | "decision"
  | "payment"
  | "audit";

/** Event `data` shape for events that notify specific users in audit. */
export type NotifyData<T extends object = Record<string, unknown>> = T & {
  recipientIds: string[];
};

/** Attaches deduplicated non-empty user IDs as `recipientIds` for notification-triggering events. */
export function notifyData<T extends object = Record<string, unknown>>(
  recipientIds: readonly string[],
  rest: T = {} as T,
): NotifyData<T> {
  const unique = [
    ...new Set(recipientIds.map((id) => id.trim()).filter(Boolean)),
  ];
  if (!unique.length)
    throw new Error("notifyData requires at least one recipientId");
  return { ...rest, recipientIds: unique };
}

/** Type guard checking whether an event's `data` carries a non-empty `recipientIds` array. */
export function hasRecipientIds(
  data: unknown,
): data is NotifyData<Record<string, unknown>> {
  if (!data || typeof data !== "object") return false;
  const ids = (data as { recipientIds?: unknown }).recipientIds;
  return (
    Array.isArray(ids) &&
    ids.length > 0 &&
    ids.every((id) => typeof id === "string" && id.trim().length > 0)
  );
}

export interface EventEnvelope<T extends object = Record<string, unknown>> {
  id: string;
  type: string;
  version: number;
  occurredAt: string;
  source: ServiceName;
  organizationId: string;
  actor: { id: string; role: string; organizationId?: string } | null;
  subject: { resource: string; id: string };
  requestId: string | null;
  data: T;
}

/** A new envelope; actor and request id come from the current request when there is one. */
export function newEvent<T extends object>(input: {
  type: string;
  source: ServiceName;
  subject: { resource: string; id: string };
  data: T;
  organizationId?: string;
  actor?: Actor | null;
  version?: number;
}): EventEnvelope<T> {
  const context = auditContext.getStore();
  const actor = input.actor ?? (context?.actor as Actor | undefined) ?? null;
  return {
    id: randomUUID(),
    type: input.type,
    version: input.version ?? 1,
    occurredAt: new Date().toISOString(),
    source: input.source,
    organizationId: input.organizationId ?? actor?.organizationId ?? "OPS",
    actor: actor
      ? { id: actor.id, role: actor.role, organizationId: actor.organizationId }
      : null,
    subject: input.subject,
    requestId: context?.requestId ?? null,
    data: input.data,
  };
}

const TYPE = /^[a-z]+(_[a-z]+)*\.[a-z]+(_[a-z]+)*$/;
/** Shape check for a received envelope (the consumer still checks the data of its own types). */
export function isEventEnvelope(value: unknown): value is EventEnvelope {
  const e = value as Partial<EventEnvelope> | null;
  return Boolean(
    e &&
    typeof e === "object" &&
    typeof e.id === "string" &&
    typeof e.type === "string" &&
    TYPE.test(e.type) &&
    Number.isInteger(e.version) &&
    typeof e.occurredAt === "string" &&
    typeof e.source === "string" &&
    typeof e.organizationId === "string" &&
    e.subject &&
    typeof e.subject.resource === "string" &&
    typeof e.subject.id === "string" &&
    e.data &&
    typeof e.data === "object",
  );
}

/** Signed contract package v1 (schemas/contract-package.v1.json). Money: whole VND as a string. */
export interface ContractPackageV1 {
  schema: "SCW_CONTRACT_PACKAGE_V1";
  contract: {
    id: string;
    code: string;
    title: string;
    type: string;
    valueVnd: string;
    start: string;
    end: string;
    approvalPolicy: string;
    legalProfile?: string;
    /** `auto_release_allowed`: see {@link withEvaluationTerms}. */
    autoReleaseAllowed?: boolean;
  };
  parties: { buyer: PackageParty; supplier: PackageParty };
  milestones: ({
    sequence: number;
    type: string;
    due: string;
    percent: string;
    plannedVnd: string;
    requiredEvents: string[];
    approvalRoles: string[];
    graceDays?: number;
    penaltyRatePct?: string;
    maxPenaltyPct?: string;
    latePenalty?: boolean;
  } & Partial<MilestoneEvaluationTerms>)[];
  members: {
    userId: string;
    side: "BUYER" | "SUPPLIER";
    duty: string;
    milestones?: number[];
    eventTypes?: string[];
  }[];
  document: { id: string; sha256: string; sealedAt: string };
  signatures: {
    step: number;
    signerId: string;
    signedAt: string;
    level: "SIMULATED" | "DIGITAL";
  }[];
  ruleSet: { id: string; version: string; sha256?: string };
}
/**
 * The evaluation terms of one milestone, as the columns of the data pack's `milestones.csv`
 * (`rule_scope` is its `release_rule_code`). Execution sends them to Decision as signed facts.
 */
export interface MilestoneEvaluationTerms {
  ruleScope: string;
  /** Tokens `EVENT:<type>`, `APPROVAL_QUORUM:<n>`, `NO_OPEN_DISPUTE` joined by " AND ". */
  requiredCondition: string;
  conditionLogic: "ALL";
  invoiceRequired: boolean;
  approvalRequired: boolean;
  approvalQuorum: number;
  holdOnOpenDispute: boolean;
}

/** The approval policy that releases a payment without a person approving it. */
export const AUTO_RELEASE_POLICY = "AUTO_IF_ALL_CONDITIONS";

/**
 * Adds the evaluation terms to package terms before they are frozen and signed, with the rules
 * CodeCash used for contracts drafted in the app (`apps/api/src/domain/factory.ts`, `drafts.ts`):
 * the rule scope is `<rule set>:<milestone type>`, every required event is a condition, the
 * quorum is the number of approval roles, an INVOICE event makes the invoice required, an open
 * dispute always holds the payment, and only the automatic policy allows release without approval.
 * Values already present are kept, so terms read from the data pack are never recomputed.
 */
export function withEvaluationTerms<
  T extends {
    contract: { approvalPolicy: string; autoReleaseAllowed?: boolean };
    milestones: {
      type: string;
      requiredEvents: string[];
      approvalRoles: string[];
    }[];
    ruleSet: { id: string };
  },
>(
  terms: T,
): Omit<T, "contract" | "milestones"> & {
  contract: T["contract"] & { autoReleaseAllowed: boolean };
  milestones: (T["milestones"][number] & MilestoneEvaluationTerms)[];
} {
  return {
    ...terms,
    contract: {
      ...terms.contract,
      autoReleaseAllowed:
        terms.contract.autoReleaseAllowed ??
        terms.contract.approvalPolicy === AUTO_RELEASE_POLICY,
    },
    milestones: terms.milestones.map((milestone) => {
      const quorum = milestone.approvalRoles.length;
      const derived: MilestoneEvaluationTerms = {
        ruleScope: `${terms.ruleSet.id}:${milestone.type}`,
        requiredCondition: [
          ...milestone.requiredEvents.map((type) => `EVENT:${type}`),
          ...(quorum ? [`APPROVAL_QUORUM:${quorum}`] : []),
          "NO_OPEN_DISPUTE",
        ].join(" AND "),
        conditionLogic: "ALL",
        invoiceRequired: milestone.requiredEvents.includes("INVOICE"),
        approvalRequired: quorum > 0,
        approvalQuorum: quorum,
        holdOnOpenDispute: true,
      };
      return { ...derived, ...milestone };
    }),
  };
}

export interface PackageParty {
  id: string;
  name: string;
  taxCode?: string;
  approvalLimitVnd?: string;
}
