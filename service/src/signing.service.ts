import { auditEntry } from "./audit";
import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { randomInt, randomUUID } from "node:crypto";
import {
  DEMO_TOKEN_PIN,
  deviceConfirmationMode,
  type DeviceConfirmationMode,
} from "./device-confirmation";
import {
  Repository,
  ServiceClient,
  ValidationProblem,
  can,
  enqueue,
  newEvent,
  notifyData,
  type Actor,
  type ContractPackageV1,
  type RecordEntity,
  type Role,
} from "@sc/nest-common";
import {
  canonical,
  createLocalProof,
  sha256,
  verifySignerProof,
  type LocalProof,
} from "./crypto";
import {
  checkPdfSignaturePages,
  DocumentsService,
  type DocumentRecord,
  type SignaturePosition,
} from "./documents.service";

export type SignMethod =
  "USB_TOKEN" | "VNPT_SMARTCA" | "VIETTEL_MYSIGN" | "IMAGE";

const VALID_METHODS: SignMethod[] = [
  "USB_TOKEN",
  "VNPT_SMARTCA",
  "VIETTEL_MYSIGN",
  "IMAGE",
];

export interface SigningStep {
  stepNo: number;
  signerUserId: string;
  signerName: string;
  party: "BUYER" | "SUPPLIER";
  organizationId: string;
  status: "WAITING" | "CURRENT" | "SIGNED";
  lastRejection?: { reason: string; at: string; revision: number };
  method: SignMethod | null;
  signedAt: string | null;
  proof: LocalProof | null;
}

const lacksSignerName = (step: SigningStep) => {
  const name = step.signerName?.trim();
  return !name || name === step.signerUserId;
};

export interface SigningSessionRecord extends RecordEntity {
  contractId: string;
  createdByUserId?: string;
  previousSessionId?: string;
  supersededBySessionId?: string;
  organizationId: string;
  documentId: string;
  documentSha256: string;
  signaturePositions?: SignaturePosition[];
  digitalSignatureRequired: boolean;
  status: "IN_PROGRESS" | "CHANGES_REQUIRED" | "COMPLETED" | "CANCELLED";
  sagaId: string;
  steps: SigningStep[];
  contractSnapshot?: Partial<ContractPackageV1>;
  cancelled?: boolean;
}

export interface SigningRequestRecord extends RecordEntity {
  sessionId: string;
  contractId: string;
  stepNo: number;
  signerUserId: string;
  method: SignMethod;
  status: "PENDING_PROVIDER" | "COMPLETED" | "FAILED" | "REJECTED";
  hash: string;
  payload: Record<string, unknown>;
  transactionId: string | null;
  idempotencyKey: string;
  actor: Actor;
  deviceApproval?: boolean;
  confirmationMode?: DeviceConfirmationMode;
  localChallenge?: LocalDeviceChallenge;
}

interface LocalDeviceChallenge {
  code?: string;
  expiresAt: string;
  attempts: number;
  approved: boolean;
  rejected?: boolean;
}

const DEVICE_CHALLENGE_DURATION_MS = 5 * 60_000;
const DEVICE_CHALLENGE_MAX_ATTEMPTS = 5;

function localChallengeStatus(challenge: LocalDeviceChallenge) {
  if (challenge.approved) return "APPROVED";
  if (challenge.rejected || challenge.attempts >= DEVICE_CHALLENGE_MAX_ATTEMPTS)
    return "REJECTED";
  if (Date.parse(challenge.expiresAt) <= Date.now()) return "EXPIRED";
  return "PENDING";
}

function stepReadyEvent(sessionId: string, step: SigningStep, actor: Actor) {
  return newEvent({
    type: "signing.step_ready",
    source: "signing",
    organizationId: step.organizationId,
    actor,
    subject: { resource: "signing", id: sessionId },
    data: {
      sessionId,
      step: step.stepNo,
      signerId: step.signerUserId,
      recipientIds: [step.signerUserId],
    },
  });
}

function signingStatus(
  session: SigningSessionRecord,
): SigningSessionRecord["status"] {
  // Sessions saved before CHANGES_REQUIRED used a refusal on the current step.
  if (
    session.status === "IN_PROGRESS" &&
    session.steps.some(
      (step) => step.status === "CURRENT" && step.lastRejection,
    )
  ) {
    return "CHANGES_REQUIRED";
  }
  return session.status;
}

export interface CreateSigningSessionInput {
  contractId?: string;
  documentId?: string;
  digitalSignatureRequired?: boolean;
  signers?: Array<{
    stepNo?: number;
    signerUserId?: string;
    signerName?: string;
    party?: "BUYER" | "SUPPLIER";
    organizationId?: string;
  }>;
}

export interface SignStepInput {
  method?: string;
  documentSha256?: string;
  deviceApproval?: boolean;
}

interface ContractSigningSetup {
  title: string;
  status: string;
  version: number;
  documentId?: string;
  signers: NonNullable<CreateSigningSessionInput["signers"]>;
  signersFromContract?: boolean;
  snapshot?: Partial<ContractPackageV1>;
  digitalSignatureRequired?: boolean;
}

type SigningTransitionAction =
  "START_SIGNING" | "COMPENSATE_SIGNING" | "ACTIVATE";
type ContractTransitionAction = "LOCK" | "UNLOCK" | "ACTIVATE";

const CONTRACT_TRANSITION_ACTIONS: Record<
  SigningTransitionAction,
  ContractTransitionAction
> = {
  START_SIGNING: "LOCK",
  COMPENSATE_SIGNING: "UNLOCK",
  ACTIVATE: "ACTIVATE",
};

const PACKAGE_ELIGIBLE_STATES = new Set(["AGREED", "SIGNING", "ACTIVE"]);

interface ContractApiMember {
  userId: string;
  party: "BUYER" | "SUPPLIER";
  role?: string;
}

interface ContractApiView {
  id: string;
  code?: string;
  title: string;
  state: string;
  version: number;
  organizationId: string;
  supplierId: string;
  documentId?: string;
  signers?: Array<{ party: "BUYER" | "SUPPLIER"; userId: string }>;
  members?: ContractApiMember[];
}

type ContractPackageTermsResponse = Pick<
  ContractPackageV1,
  "contract" | "parties" | "milestones" | "members" | "ruleSet"
>;

function packageIncomplete(errors: { field: string; code: string }[]) {
  return new ConflictException({
    message: "CONTRACT_PACKAGE_INCOMPLETE",
    errors,
  });
}

/** Validate required upstream data; never substitute organization codes or a rule release. */
function requireContractPackage(value: unknown): ContractPackageTermsResponse {
  const snapshot = value as Partial<ContractPackageTermsResponse> | undefined;
  const errors: { field: string; code: string }[] = [];
  const requiredString = (value: unknown, field: string) => {
    if (typeof value !== "string" || !value.trim())
      errors.push({ field, code: "REQUIRED" });
  };
  if (!snapshot?.contract) errors.push({ field: "contract", code: "REQUIRED" });
  else
    for (const key of [
      "id",
      "code",
      "title",
      "type",
      "valueVnd",
      "start",
      "end",
      "approvalPolicy",
    ] as const)
      requiredString(snapshot.contract[key], `contract.${key}`);
  for (const side of ["buyer", "supplier"] as const) {
    requiredString(snapshot?.parties?.[side]?.id, `parties.${side}.id`);
    requiredString(snapshot?.parties?.[side]?.name, `parties.${side}.name`);
    if (
      snapshot?.parties?.[side]?.name &&
      snapshot.parties[side].name === snapshot.parties[side].id
    )
      errors.push({ field: `parties.${side}.name`, code: "INVALID_STRING" });
  }
  if (!snapshot?.ruleSet) errors.push({ field: "ruleSet", code: "REQUIRED" });
  else {
    requiredString(snapshot.ruleSet.id, "ruleSet.id");
    requiredString(snapshot.ruleSet.version, "ruleSet.version");
    // Old fallback snapshots need repair, even though their placeholder is a non-empty string.
    if (snapshot.ruleSet.id === "default")
      errors.push({ field: "ruleSet.id", code: "INVALID_OPTION" });
  }
  if (!Array.isArray(snapshot?.milestones) || !snapshot.milestones.length)
    errors.push({ field: "milestones", code: "REQUIRED" });
  if (!Array.isArray(snapshot?.members))
    errors.push({ field: "members", code: "REQUIRED" });
  if (errors.length) throw packageIncomplete(errors);
  return structuredClone(snapshot) as ContractPackageTermsResponse;
}

function hasErrorCode(error: unknown, code: string): error is HttpException {
  if (!(error instanceof HttpException)) return false;
  const response = error.getResponse();
  return (
    (typeof response === "string"
      ? response
      : (response as { message?: unknown }).message) === code
  );
}

function isVersionConflictError(error: unknown): boolean {
  if (!(error instanceof HttpException) || error.getStatus() !== 409) {
    return false;
  }
  const response = error.getResponse();
  const code =
    typeof response === "string"
      ? response
      : typeof (response as { message?: unknown })?.message === "string"
        ? (response as { message: string }).message
        : "";
  return code === "VERSION_CONFLICT" || code === "UPSTREAM_409";
}

interface PendingActivation extends RecordEntity {
  sessionId: string;
  actor: Actor;
}

interface SigningRecovery extends RecordEntity {
  contractId: string;
  sagaId: string;
  step: "S1_RECOVERY";
  status: "ACTIVE" | "PENDING" | "COMPENSATED" | "DONE";
  retryAfter: number;
  documentId?: string;
  createdInSaga?: boolean;
  previousContractId?: string | null;
}

interface SimulatorTransaction {
  id: string;
  status: "PENDING" | "SIGNED" | "REJECTED";
  hash: string;
  confirmationCode?: string;
  expiresAt?: string;
  result?: {
    algorithm: string;
    signature: string;
    publicKey: string;
    keyFingerprint: string;
  };
}

@Injectable()
export class SigningService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger("SigningService");
  private reconcileTimer?: NodeJS.Timeout;
  private reconciling = false;
  private readonly activeSagas = new Set<string>();
  private readonly recoveryDelayMs =
    Number(process.env.S1_RECOVERY_DELAY_MS) || 60_000;
  private readonly contractClient = ServiceClient.fromEnv("contract", {
    timeoutMs: 2000,
    retries: 2,
  });
  private readonly identityClient = ServiceClient.fromEnv("identity", {
    timeoutMs: 1500,
    retries: 0,
  });
  private readonly signerClient = ServiceClient.fromEnv("signer", {
    timeoutMs: 3000,
    retries: 0,
    breaker: { failures: 3, windowMs: 10_000, openMs: 10_000 },
  });

  constructor(
    @Inject(Repository) private readonly repo: Repository,
    @Inject(DocumentsService) private readonly documents: DocumentsService,
  ) {}

  onModuleInit() {
    const intervalMs = Number(process.env.RECONCILE_INTERVAL_MS || 2000);
    this.reconcileTimer = setInterval(() => {
      if (this.reconciling) return;
      this.reconciling = true;
      void this.reconcileOnce()
        .catch((err: Error) => this.log.warn(err.message))
        .finally(() => {
          this.reconciling = false;
        });
    }, intervalMs);
    this.reconcileTimer.unref();
  }

  onModuleDestroy() {
    if (this.reconcileTimer) clearInterval(this.reconcileTimer);
  }

  private async logSaga(
    sagaId: string,
    contractId: string,
    step: string,
    status: "OK" | "FAILED" | "COMPENSATED",
    detail?: string,
  ) {
    const now = new Date().toISOString();
    await this.repo.mutate("saga-log", (items) => {
      items.push({
        id: randomUUID(),
        sagaId,
        contractId,
        step,
        status,
        detail: detail ?? null,
        version: 1,
        createdAt: now,
        updatedAt: now,
      });
    });
  }

  /** Foreground calls forward JWT; jobs and expired sessions use the internal pair key. */
  private async contractCall<T>(
    method: "GET" | "POST",
    path: string,
    token?: string,
    options: { body?: unknown; idempotencyKey?: string } = {},
  ): Promise<T> {
    if (!process.env.CONTRACT_URL)
      throw new ServiceUnavailableException("CONTRACT_SERVICE_NOT_CONFIGURED");
    if (token) {
      try {
        return await this.contractClient.call<T>(method, `/contracts/${path}`, {
          ...options,
          token,
        });
      } catch (error) {
        if (!(error instanceof HttpException) || error.getStatus() !== 401)
          throw error;
      }
    }
    const key = process.env.SIGNING_CONTRACT_KEY;
    if (!key || key.length < 32)
      throw new ServiceUnavailableException("SIGNING_KEY_NOT_CONFIGURED");
    if (
      method === "POST" &&
      !["ACTIVATE", "UNLOCK"].includes(
        String((options.body as { action?: string })?.action),
      )
    )
      throw new ForbiddenException("SIGNING_ACTION_FORBIDDEN");
    return this.contractClient.call<T>(
      method,
      `/internal/signing/contracts/${path}`,
      {
        ...options,
        headers: { "x-signing-key": key },
      },
    );
  }

  private getContract(contractId: string, token?: string) {
    return this.contractCall<ContractApiView>(
      "GET",
      encodeURIComponent(contractId),
      token,
    );
  }

  private async transitionContract(
    contractId: string,
    action: SigningTransitionAction,
    sagaId: string,
    token?: string,
  ): Promise<ContractApiView> {
    if (!process.env.CONTRACT_URL) {
      throw new ServiceUnavailableException("CONTRACT_SERVICE_NOT_CONFIGURED");
    }
    const mappedAction = CONTRACT_TRANSITION_ACTIONS[action];
    const encodedId = encodeURIComponent(contractId);
    // Only LOCK is a person's step (opening the session, on their token). ACTIVATE, once every
    // signature is in, and UNLOCK, undoing the lock, are this service's own: the contract service
    // takes them on its internal route with the pair key only, never on a member's token.
    const transitionToken = mappedAction === "LOCK" ? token : undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      const current = await this.getContract(contractId, token);
      try {
        return await this.contractCall<ContractApiView>(
          "POST",
          `${encodedId}/transitions`,
          transitionToken,
          {
            body: { action: mappedAction, version: current.version },
            idempotencyKey: `${sagaId}:${action}`,
          },
        );
      } catch (error) {
        if (attempt === 0 && isVersionConflictError(error)) {
          continue;
        }
        throw error;
      }
    }
    throw new ConflictException("VERSION_CONFLICT");
  }

  private buildSignersFromContract(
    contract: ContractApiView,
    pkg?: ContractPackageTermsResponse,
  ): {
    signers: NonNullable<CreateSigningSessionInput["signers"]>;
    signersFromContract: boolean;
  } {
    const orgForSide = (party: "BUYER" | "SUPPLIER") =>
      party === "BUYER"
        ? (contract.organizationId ?? pkg?.parties?.buyer?.id ?? "")
        : (contract.supplierId ?? pkg?.parties?.supplier?.id ?? "");

    if (contract.signers?.length) {
      return {
        signers: contract.signers
          .filter((signer) => Boolean(signer.userId?.trim()))
          .map((signer, index) => ({
            stepNo: index + 1,
            signerUserId: signer.userId,
            signerName: signer.userId,
            party: signer.party,
            organizationId: orgForSide(signer.party),
          })),
        signersFromContract: true,
      };
    }

    const rawMembers: ContractApiMember[] = contract.members?.length
      ? contract.members
      : (pkg?.members ?? []).map((member) => ({
          userId: member.userId,
          party: member.side,
        }));

    const seen = new Set<string>();
    const eligible = rawMembers.filter((member) => {
      if (!member.userId || seen.has(member.userId)) return false;
      if (member.role && !can(member.role as Role, "signing:sign"))
        return false;
      seen.add(member.userId);
      return true;
    });

    const ordered = [
      ...eligible.filter((member) => member.party === "BUYER"),
      ...eligible.filter((member) => member.party === "SUPPLIER"),
    ];

    return {
      signers: ordered.map((member, index) => ({
        stepNo: index + 1,
        signerUserId: member.userId,
        signerName: member.userId,
        party: member.party,
        organizationId: orgForSide(member.party),
      })),
      signersFromContract: false,
    };
  }

  private async fetchSetup(
    contractId: string,
    token?: string,
  ): Promise<ContractSigningSetup> {
    const contract = await this.getContract(contractId, token);
    let pkg: ContractPackageTermsResponse | undefined;
    if (PACKAGE_ELIGIBLE_STATES.has(contract.state)) {
      pkg = requireContractPackage(
        await this.contractClient.get<ContractPackageTermsResponse>(
          `/contracts/${encodeURIComponent(contractId)}/package`,
          { token },
        ),
      );
    }
    const { signers, signersFromContract } = this.buildSignersFromContract(
      contract,
      pkg,
    );
    const snapshot = pkg;
    return {
      title: contract.title,
      status: contract.state,
      version: contract.version,
      documentId: contract.documentId,
      signers,
      signersFromContract,
      snapshot,
    };
  }

  private async resolveSignerNames<
    T extends {
      signerUserId?: string;
      signerName?: string;
      organizationId?: string;
    },
  >(signers: T[], actor: Actor, token?: string) {
    const names = new Map<string, Map<string, string>>();
    if (
      process.env.IDENTITY_URL &&
      token &&
      can(actor.role, "contracts:draft-write")
    ) {
      const organizations = new Set(
        signers
          .filter(
            ({ signerUserId }) => signerUserId && signerUserId !== actor.id,
          )
          .flatMap(({ organizationId }) =>
            organizationId ? [organizationId] : [],
          ),
      );
      await Promise.all(
        [...organizations].map(async (organizationId) => {
          const query =
            organizationId === actor.organizationId
              ? ""
              : `?organizationId=${encodeURIComponent(organizationId)}`;
          const directory = await this.identityClient
            .get<{ items: Array<{ userId: string; name: string }> }>(
              `/directory/people${query}`,
              { token },
            )
            .catch(() => undefined);
          if (Array.isArray(directory?.items)) {
            names.set(
              organizationId,
              new Map(
                directory.items.map(({ userId, name }) => [userId, name]),
              ),
            );
          }
        }),
      );
    }
    return signers.map((signer) => {
      const accountName =
        signer.signerUserId === actor.id
          ? actor.displayName
          : names
              .get(signer.organizationId ?? "")
              ?.get(signer.signerUserId ?? "");
      return {
        ...signer,
        signerName:
          accountName?.trim() || signer.signerName || signer.signerUserId || "",
      };
    });
  }

  async getSetup(contractId: string, actor: Actor, token?: string) {
    const { title, status, documentId, signers } = await this.fetchSetup(
      contractId,
      token,
    );
    return {
      title,
      status,
      documentId,
      signers: await this.resolveSignerNames(signers, actor, token),
    };
  }

  async generateDocument(contractId: string, actor: Actor, token?: string) {
    const { snapshot } = await this.fetchSetup(contractId, token);
    if (
      !snapshot?.contract ||
      !snapshot.parties ||
      !snapshot.milestones?.length
    )
      throw new ConflictException("CONTRACT_PACKAGE_REQUIRED");
    return this.documents.generateContract(contractId, snapshot, actor);
  }

  /**
   * Saga S1:
   * 1. Lock contract AGREED -> SIGNING
   * 2. Freeze document + compute SHA-256
   * 3. Create signing session & ordered steps
   * On failure at step 2 or 3: reverse compensation (cancel session -> unfreeze doc -> revert contract to AGREED).
   */
  async createSession(
    input: CreateSigningSessionInput,
    actor: Actor,
    token?: string,
  ): Promise<SigningSessionRecord> {
    if (!input.contractId || typeof input.contractId !== "string") {
      throw new ValidationProblem(["REQUIRED:contractId"]);
    }
    const contractId = input.contractId.trim();
    if (!contractId) throw new ValidationProblem(["REQUIRED:contractId"]);
    if (
      input.signers?.some(
        (signer, index) =>
          !signer.signerUserId?.trim() ||
          (signer.stepNo !== undefined && signer.stepNo !== index + 1),
      )
    ) {
      throw new ValidationProblem(["INVALID_SIGNING_ORDER:signers"]);
    }
    const existing = (await this.repo.list("signing")).find(
      (s) =>
        s.contractId === contractId && !s.cancelled && s.status !== "CANCELLED",
    );
    if (existing) {
      throw new ConflictException("SIGNING_ALREADY_EXISTS");
    }
    if (!process.env.CONTRACT_URL)
      throw new ServiceUnavailableException("CONTRACT_SERVICE_NOT_CONFIGURED");

    const initial = await this.fetchSetup(contractId, token);
    if (initial.status !== "AGREED")
      throw new ConflictException("CONTRACT_NOT_AGREED");
    requireContractPackage(initial.snapshot);

    const sagaId = randomUUID();
    const startedAt = new Date().toISOString();
    const recovery: SigningRecovery = {
      id: sagaId,
      sagaId,
      contractId,
      step: "S1_RECOVERY",
      status: "ACTIVE",
      retryAfter: Date.now() + this.recoveryDelayMs,
      version: 1,
      createdAt: startedAt,
      updatedAt: startedAt,
    };
    this.activeSagas.add(sagaId);
    let recoveryStored = false;
    let contractLocked = false;
    try {
      await this.repo.mutate("saga-log", (items) => items.push(recovery));
      recoveryStored = true;
      await this.transitionContract(contractId, "START_SIGNING", sagaId, token);
      contractLocked = true;
      await this.logSaga(sagaId, contractId, "STEP_1_LOCK_CONTRACT", "OK");
      const locked = await this.fetchSetup(contractId, token);
      requireContractPackage(locked.snapshot);
      // Step 2: Freeze document
      const agreedDocumentId = locked.documentId;
      if (
        agreedDocumentId &&
        input.documentId &&
        input.documentId !== agreedDocumentId
      ) {
        throw new ConflictException("DOCUMENT_CONTRACT_MISMATCH");
      }
      const frozen = await this.documents.freezeForContract(
        contractId,
        agreedDocumentId ?? input.documentId,
        actor,
        sagaId,
        locked.snapshot,
      );
      await this.logSaga(sagaId, contractId, "STEP_2_FREEZE_DOCUMENT", "OK");

      // Fault injection hook for Experiment F3
      if (process.env.SIMULATE_S1_FAIL_STEP === "3") {
        throw new ServiceUnavailableException("SIMULATED_S1_STEP3_FAILURE");
      }

      // Step 3: Create signing session
      const agreedSigners = locked.signersFromContract
        ? locked.signers
        : undefined;
      const selectedSigners =
        agreedSigners ??
        (input.signers?.length
          ? input.signers
          : locked.signers.length
            ? locked.signers
            : undefined);
      if (
        frozen.signaturePositions?.some(
          (position) =>
            !selectedSigners?.some(
              (signer) => signer.signerUserId === position.signerUserId,
            ),
        )
      )
        throw new ConflictException("SIGNATURE_POSITION_UNKNOWN_SIGNER");
      if (
        process.env.SIGNING_DEMO_MODE !== "1" &&
        !agreedSigners &&
        (!selectedSigners?.length ||
          !selectedSigners.every((signer) =>
            locked.snapshot?.members?.some(
              (member) =>
                member.userId === signer.signerUserId &&
                member.side === signer.party &&
                locked.snapshot?.parties?.[
                  member.side === "BUYER" ? "buyer" : "supplier"
                ].id ===
                  (signer.organizationId ??
                    locked.snapshot?.parties?.[
                      member.side === "BUYER" ? "buyer" : "supplier"
                    ].id),
            ),
          ))
      )
        throw new ConflictException("CONTRACT_SIGNERS_REQUIRED");
      if (agreedSigners && !agreedSigners.length)
        throw new ConflictException("CONTRACT_SIGNERS_REQUIRED");
      const rawSigners =
        selectedSigners && selectedSigners.length > 0
          ? selectedSigners
          : [
              {
                stepNo: 1,
                signerUserId: actor.id,
                signerName: actor.displayName,
                party: "BUYER" as const,
                organizationId: actor.organizationId,
              },
            ];

      const assignedSteps = rawSigners.map<SigningStep>((s, idx) => {
        const party = s.party ?? (idx === 0 ? "BUYER" : "SUPPLIER");
        const partyOrg =
          locked.snapshot?.parties?.[party === "BUYER" ? "buyer" : "supplier"]
            ?.id;
        return {
          stepNo: s.stepNo ?? idx + 1,
          signerUserId: s.signerUserId || actor.id,
          signerName: s.signerName || s.signerUserId || actor.displayName,
          party,
          organizationId: s.organizationId || partyOrg || actor.organizationId,
          status: idx === 0 ? "CURRENT" : "WAITING",
          method: null,
          signedAt: null,
          proof: null,
        };
      });
      const steps = await this.resolveSignerNames(assignedSteps, actor, token);

      const now = new Date().toISOString();
      const session: SigningSessionRecord = {
        id: randomUUID(),
        contractId,
        createdByUserId: actor.id,
        organizationId: actor.organizationId,
        documentId: frozen.id,
        documentSha256: frozen.sha256,
        signaturePositions: frozen.signaturePositions,
        digitalSignatureRequired:
          locked.digitalSignatureRequired ??
          (process.env.SIGNING_DEMO_MODE === "1"
            ? input.digitalSignatureRequired
            : undefined) ??
          true,
        status: "IN_PROGRESS",
        sagaId,
        steps,
        contractSnapshot: requireContractPackage(locked.snapshot),
        version: 1,
        createdAt: now,
        updatedAt: now,
      };

      await this.repo.transact(
        ["signing", "saga-log", "outbox"],
        (tables) => {
          const pending = tables["saga-log"].find((row) => row.id === sagaId);
          if (pending?.status !== "ACTIVE")
            throw new ConflictException("SIGNING_ATTEMPT_CLOSED");
          tables.signing.push(session);
          enqueue(tables, stepReadyEvent(session.id, steps[0], actor));
          pending.status = "DONE";
          delete pending.token;
          pending.updatedAt = new Date().toISOString();
          pending.version++;
        },
        [auditEntry("CREATE_SIGNING_SESSION", "signing", session.id, actor)],
      );
      return session;
    } catch (error) {
      if (!recoveryStored) throw error;
      if (
        !contractLocked &&
        error instanceof HttpException &&
        error.getStatus() < 500 &&
        ![408, 429].includes(error.getStatus())
      ) {
        await this.finishRecovery(sagaId, "DONE");
        throw error;
      }
      try {
        await this.compensateSigning(sagaId);
      } catch {
        throw new ServiceUnavailableException("SAGA_COMPENSATION_PENDING");
      }

      if (error instanceof HttpException && error.getStatus() < 500) {
        throw error;
      }
      throw new ServiceUnavailableException("SAGA_COMPENSATED");
    } finally {
      this.activeSagas.delete(sagaId);
    }
  }

  private async finishRecovery(sagaId: string, status: "DONE" | "COMPENSATED") {
    await this.repo.mutate("saga-log", (items) => {
      const row = items.find((item) => item.id === sagaId);
      if (!row || row.status === "DONE" || row.status === "COMPENSATED") return;
      row.status = status;
      delete row.token;
      row.updatedAt = new Date().toISOString();
      row.version++;
    });
  }

  private async compensateSigning(sagaId: string, staleBefore?: number) {
    const pending = await this.repo.transact(
      ["saga-log", "documents"],
      (tables) => {
        const row = tables["saga-log"].find((item) => item.id === sagaId) as
          SigningRecovery | undefined;
        if (!row || row.status === "DONE" || row.status === "COMPENSATED")
          return;
        if (staleBefore !== undefined && row.retryAfter > staleBefore) return;
        if (row.documentId) {
          const document = tables.documents.find(
            (item) => item.id === row.documentId,
          );
          if (document && !document.sealed) {
            document.frozen = false;
            if (row.createdInSaga) document.cancelled = true;
            else if (row.previousContractId !== undefined)
              document.contractId = row.previousContractId;
            document.updatedAt = new Date().toISOString();
            document.version++;
          }
          delete row.documentId;
          delete row.createdInSaga;
          delete row.previousContractId;
        }
        row.status = "PENDING";
        row.retryAfter = Date.now() + 2000;
        row.updatedAt = new Date().toISOString();
        row.version++;
        return row;
      },
    );
    if (!pending) return;
    await this.transitionContract(
      pending.contractId,
      "COMPENSATE_SIGNING",
      sagaId,
    );
    await this.finishRecovery(sagaId, "COMPENSATED");
  }

  async listSessions(actor: Actor) {
    const sessions = (await this.repo.list(
      "signing",
    )) as SigningSessionRecord[];
    return sessions
      .filter(
        (session) =>
          !session.cancelled &&
          !session.supersededBySessionId &&
          (session.organizationId === actor.organizationId ||
            session.steps.some((step) => step.signerUserId === actor.id)),
      )
      .map((session) => {
        const status = signingStatus(session);
        return {
          id: session.id,
          contractId: session.contractId,
          contractCode:
            session.contractSnapshot?.contract?.code ?? session.contractId,
          title:
            session.contractSnapshot?.contract?.title ?? session.contractId,
          status,
          nextSignerName:
            status === "IN_PROGRESS"
              ? (session.steps.find((step) => step.status === "CURRENT")
                  ?.signerName ?? null)
              : null,
          userStepStatus:
            status === "CHANGES_REQUIRED"
              ? null
              : (session.steps.find(
                  (step) =>
                    step.signerUserId === actor.id && step.status !== "SIGNED",
                )?.status ??
                (session.steps.some((step) => step.signerUserId === actor.id)
                  ? "SIGNED"
                  : null)),
        };
      });
  }

  async getSession(
    idOrContractId: string,
    actor?: Actor,
  ): Promise<SigningSessionRecord> {
    const sessions = (await this.repo.list(
      "signing",
    )) as SigningSessionRecord[];
    const found =
      sessions.find(
        (session) => session.id === idOrContractId && !session.cancelled,
      ) ??
      sessions.find(
        (session) =>
          session.contractId === idOrContractId &&
          !session.cancelled &&
          session.status !== "CANCELLED",
      );
    if (!found) throw new NotFoundException("SIGNING_NOT_FOUND");
    if (
      actor &&
      found.organizationId !== actor.organizationId &&
      !found.steps.some((step) => step.signerUserId === actor.id)
    ) {
      throw new ForbiddenException("SIGNING_ACCESS_DENIED");
    }
    const needsNames =
      Boolean(actor) &&
      found.steps.some(
        (step) => step.status === "SIGNED" && lacksSignerName(step),
      );
    const history =
      actor && (!found.createdByUserId || needsNames)
        ? (await this.repo.list("audit")).filter(
            (entry) =>
              entry.resource === "signing" && entry.recordId === found.id,
          )
        : [];
    return {
      ...found,
      status: signingStatus(found),
      createdByUserId: actor
        ? await this.findSessionCreator(found, history)
        : found.createdByUserId,
      steps: needsNames
        ? found.steps.map((step) => {
            if (step.status !== "SIGNED" || !lacksSignerName(step)) return step;
            const signingEntry = history.find((entry) => {
              const signer = entry.actor as Actor | undefined;
              const name = signer?.displayName?.trim();
              return (
                entry.action === "SIGN_STEP" &&
                (!step.signedAt || entry.createdAt >= step.signedAt) &&
                signer?.id === step.signerUserId &&
                name &&
                name !== signer.id
              );
            });
            const name = (
              signingEntry?.actor as Actor | undefined
            )?.displayName.trim();
            return name ? { ...step, signerName: name } : step;
          })
        : found.steps,
    };
  }

  private async findSessionCreator(
    session: SigningSessionRecord,
    history?: RecordEntity[],
  ) {
    if (session.createdByUserId) return session.createdByUserId;
    const creation = (history ?? (await this.repo.list("audit"))).find(
      (entry) =>
        entry.action === "CREATE_SIGNING_SESSION" &&
        entry.resource === "signing" &&
        entry.recordId === session.id,
    );
    const actor = creation?.actor as { id?: string } | undefined;
    return (
      actor?.id ??
      (typeof creation?.actorId === "string" ? creation.actorId : undefined)
    );
  }

  async correctSession(id: string, documentId: string, actor: Actor) {
    const session = await this.getSession(id, actor);
    if (session.createdByUserId !== actor.id)
      throw new ForbiddenException("SIGNING_CORRECTION_NOT_ALLOWED");
    const { record: document, bytes } =
      await this.documents.readVerifiedContent(documentId);
    if (document.organizationId !== actor.organizationId)
      throw new ForbiddenException("DOCUMENT_ACCESS_DENIED");
    if (
      document.contractId !== session.contractId ||
      document.purpose !== "PRIMARY"
    )
      throw new ConflictException("DOCUMENT_CONTRACT_MISMATCH");
    if (document.kind !== "PDF")
      throw new ValidationProblem(["PDF_REQUIRED:documentId"]);
    if (document.sha256 === session.documentSha256)
      throw new ConflictException("REPLACEMENT_DOCUMENT_UNCHANGED");
    const positions = session.signaturePositions ?? [];
    await checkPdfSignaturePages(bytes, positions);

    const newId = randomUUID();
    return this.repo.transact(
      ["signing", "documents", "signing-requests", "outbox"],
      (tables) => {
        const sessions = tables.signing as SigningSessionRecord[];
        const current = sessions.find((entry) => entry.id === session.id);
        if (!current) throw new NotFoundException("SIGNING_NOT_FOUND");
        if (current.supersededBySessionId) {
          const replacement = sessions.find(
            (entry) => entry.id === current.supersededBySessionId,
          );
          if (replacement?.documentId === documentId) return replacement;
          throw new ConflictException("SIGNING_ALREADY_REPLACED");
        }
        if (
          signingStatus(current) !== "CHANGES_REQUIRED" ||
          !current.steps.some(
            (step) => step.status === "CURRENT" && step.lastRejection,
          )
        )
          throw new ConflictException("SIGNING_REJECTION_REQUIRED");
        const target = (tables.documents as DocumentRecord[]).find(
          (entry) => entry.id === documentId && !entry.cancelled,
        );
        if (!target) throw new NotFoundException("DOCUMENT_NOT_FOUND");
        if (
          sessions.some(
            (entry) =>
              entry.contractId === current.contractId &&
              entry.supersededBySessionId &&
              entry.documentSha256 === target.sha256,
          )
        ) {
          throw new ConflictException("REPLACEMENT_DOCUMENT_UNCHANGED");
        }
        if (target.frozen || target.sealed)
          throw new ConflictException("DOCUMENT_FROZEN");
        const now = new Date().toISOString();
        target.signaturePositions = positions;
        target.frozen = true;
        target.updatedAt = now;
        target.version = Number(target.version ?? 1) + 1;

        const replacement: SigningSessionRecord = {
          ...current,
          id: newId,
          createdByUserId: actor.id,
          previousSessionId: current.id,
          documentId,
          documentSha256: target.sha256,
          signaturePositions: positions,
          status: "IN_PROGRESS",
          version: 1,
          createdAt: now,
          updatedAt: now,
          steps: current.steps.map((step, index) => ({
            ...step,
            status: index === 0 ? "CURRENT" : "WAITING",
            lastRejection: undefined,
            method: null,
            proof: null,
            signedAt: null,
          })),
        };
        current.status = "CANCELLED";
        current.supersededBySessionId = replacement.id;
        current.updatedAt = now;
        current.version = Number(current.version ?? 1) + 1;
        this.closePendingRequests(tables["signing-requests"], current.id, now);
        sessions.push(replacement);
        enqueue(
          tables,
          stepReadyEvent(replacement.id, replacement.steps[0], actor),
        );
        return replacement;
      },
      (result) =>
        result.id === newId
          ? [
              {
                ...auditEntry(
                  "CORRECT_SIGNING_SESSION",
                  "signing",
                  newId,
                  actor,
                ),
                previousSessionId: session.id,
              },
            ]
          : [],
    );
  }

  private closePendingRequests(
    requests: RecordEntity[],
    sessionId: string,
    now: string,
  ) {
    for (const request of requests) {
      if (
        request.sessionId !== sessionId ||
        request.status !== "PENDING_PROVIDER"
      )
        continue;
      request.status = "REJECTED";
      request.updatedAt = now;
      request.version = Number(request.version ?? 1) + 1;
      delete request.token;
    }
  }

  async rejectStep(id: string, stepNo: number, reason: string, actor: Actor) {
    const session = await this.getSession(id);
    const creator = await this.findSessionCreator(session);
    return this.repo.transact(
      ["signing", "signing-requests"],
      (tables) => {
        const current = tables.signing.find(
          (item) => item.id === session.id && !item.cancelled,
        ) as SigningSessionRecord | undefined;
        if (!current) throw new NotFoundException("SIGNING_NOT_FOUND");
        const step = current.steps.find((item) => item.stepNo === stepNo);
        if (!step) throw new NotFoundException("STEP_NOT_FOUND");
        if (step.signerUserId !== actor.id)
          throw new ForbiddenException("NOT_ASSIGNED_SIGNER");
        if (!creator || creator === actor.id || stepNo < 2)
          throw new ForbiddenException("SIGNING_REJECTION_NOT_ALLOWED");
        if (step.status === "SIGNED")
          throw new ConflictException("ALREADY_SIGNED");
        if (signingStatus(current) === "CHANGES_REQUIRED")
          throw new ConflictException("SIGNING_CHANGES_REQUIRED");
        if (step.status !== "CURRENT" || current.status !== "IN_PROGRESS")
          throw new ConflictException("NOT_YOUR_TURN");
        const now = new Date().toISOString();
        current.createdByUserId = creator;
        current.status = "CHANGES_REQUIRED";
        step.lastRejection = {
          reason,
          at: now,
          revision: (step.lastRejection?.revision ?? 0) + 1,
        };
        current.updatedAt = now;
        current.version = Number(current.version ?? 1) + 1;
        this.closePendingRequests(tables["signing-requests"], current.id, now);
        return current;
      },
      [
        {
          ...auditEntry("REJECT_SIGNING_STEP", "signing", session.id, actor),
          stepNo,
          reason,
        },
      ],
    );
  }

  async signStep(
    idOrContractId: string,
    stepNo: number,
    input: SignStepInput,
    actor: Actor,
    idempotencyKey: string,
    token?: string,
  ): Promise<{ httpStatus: 200 | 202; body: Record<string, unknown> }> {
    const method = input.method as SignMethod;
    if (!method || !VALID_METHODS.includes(method)) {
      throw new ValidationProblem(["INVALID_OPTION:method"]);
    }
    if (input.deviceApproval && method === "IMAGE")
      throw new ConflictException("DEVICE_APPROVAL_UNAVAILABLE");

    const session = await this.getSession(idOrContractId);
    if (session.status === "CHANGES_REQUIRED")
      throw new ConflictException("SIGNING_CHANGES_REQUIRED");
    if (session.status === "CANCELLED")
      throw new ConflictException("SIGNING_ATTEMPT_CLOSED");
    const step = session.steps.find((s) => s.stepNo === stepNo);
    if (!step) throw new NotFoundException("STEP_NOT_FOUND");

    // BR-A09: Assigned signer & turn order
    if (step.signerUserId !== actor.id) {
      throw new ForbiddenException("NOT_ASSIGNED_SIGNER");
    }
    if (step.status === "SIGNED") {
      throw new ConflictException("ALREADY_SIGNED");
    }
    if (step.status !== "CURRENT") {
      throw new ConflictException("NOT_YOUR_TURN");
    }
    if (
      method === "IMAGE" &&
      (session.digitalSignatureRequired || stepNo === session.steps.length)
    ) {
      throw new ConflictException("IMAGE_NOT_ALLOWED");
    }

    // BR-A10: Verify document integrity (1-byte change -> 409 DOCUMENT_CHANGED)
    if (
      input.documentSha256 &&
      input.documentSha256 !== session.documentSha256
    ) {
      throw new ConflictException("DOCUMENT_CHANGED");
    }
    const { record: doc } = await this.documents.readVerifiedContent(
      session.documentId,
    );
    if (doc.sha256 !== session.documentSha256) {
      throw new ConflictException("DOCUMENT_CHANGED");
    }
    const pending = (await this.repo.list("signing-requests")).find(
      (request) =>
        request.sessionId === session.id &&
        request.stepNo === stepNo &&
        request.status === "PENDING_PROVIDER",
    ) as SigningRequestRecord | undefined;
    if (pending) {
      const status =
        pending.localChallenge && localChallengeStatus(pending.localChallenge);
      if (
        !pending.deviceApproval ||
        status === "EXPIRED" ||
        status === "REJECTED"
      ) {
        await this.failSigningRequest(pending.id);
      } else {
        return {
          httpStatus: 202,
          body: {
            status: "PENDING_PROVIDER",
            requestId: pending.id,
            transactionId: pending.transactionId,
            stepNo,
          },
        };
      }
    }

    const previous = session.steps.find((s) => s.stepNo === stepNo - 1)?.proof;
    const payload = {
      kind: "CONTRACT_SIGNATURE",
      sessionId: session.id,
      contractId: session.contractId,
      stepNo,
      signerUserId: actor.id,
      method,
      attemptRevision: step.lastRejection?.revision ?? 0,
      documentSha256: session.documentSha256,
      ...(doc.signaturePositions?.length
        ? {
            signaturePosition:
              doc.signaturePositions.find(
                (position) => position.signerUserId === actor.id,
              ) ?? null,
          }
        : {}),
      previousSignatureHash: previous ? sha256(canonical(previous)) : null,
      requestedAt: new Date().toISOString(),
    };
    const hash = sha256(canonical(payload));
    const confirmationMode = deviceConfirmationMode(method);

    // If SIGNER_URL is configured and method is not IMAGE, call simulator with 3s timeout + breaker.
    if (process.env.SIGNER_URL && method !== "IMAGE") {
      if (!/^[a-f0-9]{64}$/.test(process.env.SIGNER_KEY_FINGERPRINT ?? ""))
        throw new ConflictException("INVALID_SIGNATURE_PROOF");
      try {
        const tx = await this.signerClient.post<SimulatorTransaction>(
          "/signatures",
          {
            body: {
              subscriberId: actor.id,
              hash,
              channel: method === "USB_TOKEN" ? "USB_TOKEN" : "MOBILE_APP",
              requiresConfirmation: true,
              confirmationMode,
            },
            idempotencyKey: `${session.id}:${stepNo}:${hash}`,
          },
        );
        if (tx.status !== "PENDING" || tx.hash !== hash)
          throw new ConflictException("INVALID_SIGNATURE_PROOF");
        // Async PENDING from simulator -> queue for reconciliation
        const request = await this.savePendingRequest({
          sessionId: session.id,
          contractId: session.contractId,
          stepNo,
          signerUserId: actor.id,
          method,
          hash,
          payload,
          transactionId: tx.id,
          idempotencyKey,
          actor,
          deviceApproval: true,
          confirmationMode,
        });
        return {
          httpStatus: 202,
          body: {
            status: "PENDING_PROVIDER",
            requestId: request.id,
            transactionId: request.transactionId,
            stepNo,
          },
        };
      } catch (err) {
        if (hasErrorCode(err, "SAGA_COMPENSATION_PENDING")) throw err;
        const status = err instanceof HttpException ? err.getStatus() : 500;
        if (status >= 500) {
          // Timeout (504), unavailable (503), or circuit open (503) -> 202 PENDING_PROVIDER + reconcile later
          const request = await this.savePendingRequest({
            sessionId: session.id,
            contractId: session.contractId,
            stepNo,
            signerUserId: actor.id,
            method,
            hash,
            payload,
            transactionId: null,
            idempotencyKey,
            actor,
            deviceApproval: true,
            confirmationMode,
          });
          return {
            httpStatus: 202,
            body: {
              status: "PENDING_PROVIDER",
              requestId: request.id,
              transactionId: request.transactionId,
              stepNo,
            },
          };
        }
        throw err;
      }
    }

    if (method !== "IMAGE") {
      const request = await this.savePendingRequest({
        sessionId: session.id,
        contractId: session.contractId,
        stepNo,
        signerUserId: actor.id,
        method,
        hash,
        payload,
        transactionId: null,
        idempotencyKey,
        actor,
        deviceApproval: true,
        confirmationMode,
        localChallenge: {
          ...(confirmationMode === "MESSAGE_OTP"
            ? { code: String(randomInt(1000, 10_000)) }
            : {}),
          expiresAt: new Date(
            Date.now() + DEVICE_CHALLENGE_DURATION_MS,
          ).toISOString(),
          attempts: 0,
          approved: false,
        },
      });
      return {
        httpStatus: 202,
        body: { status: "PENDING_PROVIDER", requestId: request.id, stepNo },
      };
    }

    // The image-signature option does not use device confirmation.
    const proof = createLocalProof(`signer:${actor.id}`, payload);
    const updated = await this.completeStep(
      session.id,
      stepNo,
      method,
      proof,
      actor,
      token,
    );
    return { httpStatus: 200, body: { status: "SIGNED", session: updated } };
  }

  private async savePendingRequest(input: {
    sessionId: string;
    contractId: string;
    stepNo: number;
    signerUserId: string;
    method: SignMethod;
    hash: string;
    payload: Record<string, unknown>;
    transactionId: string | null;
    idempotencyKey: string;
    actor: Actor;
    deviceApproval?: boolean;
    confirmationMode?: DeviceConfirmationMode;
    localChallenge?: LocalDeviceChallenge;
  }): Promise<SigningRequestRecord> {
    const now = new Date().toISOString();
    const record: SigningRequestRecord = {
      id: randomUUID(),
      ...input,
      status: "PENDING_PROVIDER",
      version: 1,
      createdAt: now,
      updatedAt: now,
    };
    return this.repo.transact(["signing", "signing-requests"], (tables) => {
      const session = tables.signing.find(
        (item) => item.id === input.sessionId,
      ) as SigningSessionRecord | undefined;
      const step = session?.steps.find((item) => item.stepNo === input.stepNo);
      if (
        !session ||
        signingStatus(session) !== "IN_PROGRESS" ||
        !step ||
        step.status !== "CURRENT" ||
        (step.lastRejection?.revision ?? 0) !==
          (input.payload.attemptRevision ?? 0)
      )
        throw new ConflictException("SIGNING_ATTEMPT_CLOSED");
      const pending = tables["signing-requests"].find(
        (row) =>
          row.sessionId === input.sessionId &&
          row.stepNo === input.stepNo &&
          row.status === "PENDING_PROVIDER",
      ) as SigningRequestRecord | undefined;
      if (pending) return pending;
      tables["signing-requests"].push(record);
      return record;
    });
  }

  private async getDeviceRequest(
    id: string,
    step: number,
    actor: Actor,
    includeFailed = false,
  ) {
    const session = await this.getSession(id, actor);
    const signingStep = session.steps.find((entry) => entry.stepNo === step);
    if (signingStep?.signerUserId !== actor.id)
      throw new ForbiddenException("NOT_ASSIGNED_SIGNER");
    if (session.status !== "IN_PROGRESS" || signingStep.status !== "CURRENT")
      throw new NotFoundException("DEVICE_CHALLENGE_NOT_FOUND");
    const requests = (await this.repo.list(
      "signing-requests",
    )) as SigningRequestRecord[];
    const candidates = requests.filter(
      (entry) =>
        entry.sessionId === session.id &&
        entry.stepNo === step &&
        (entry.payload.attemptRevision ?? 0) ===
          (signingStep.lastRejection?.revision ?? 0),
    );
    const request =
      candidates.find((entry) => entry.status === "PENDING_PROVIDER") ??
      (includeFailed
        ? candidates.filter((entry) => entry.status === "FAILED").at(-1)
        : undefined);
    if (!request?.deviceApproval)
      throw new NotFoundException("DEVICE_CHALLENGE_NOT_FOUND");
    return request;
  }

  async deviceChallenge(
    id: string,
    step: number,
    actor: Actor,
    includeCode = true,
  ) {
    const request = await this.getDeviceRequest(id, step, actor, true);
    const metadata = {
      method: request.method,
      confirmationMode: request.confirmationMode,
      transactionId: request.transactionId ?? request.id,
      hash: request.hash,
    };
    if (request.localChallenge) {
      const challenge = request.localChallenge;
      const status =
        request.status === "FAILED" && challenge.approved
          ? "REJECTED"
          : localChallengeStatus(challenge);
      return {
        ...metadata,
        status,
        code: includeCode && status === "PENDING" ? challenge.code : undefined,
        expiresAt: challenge.expiresAt,
      };
    }
    if (request.status === "FAILED") return { ...metadata, status: "REJECTED" };
    if (!request.transactionId)
      return { ...metadata, status: "PENDING_PROVIDER" };
    const tx = await this.signerClient.get<SimulatorTransaction>(
      `/signatures/${encodeURIComponent(request.transactionId)}`,
    );
    return {
      ...metadata,
      status: tx.status === "SIGNED" ? "APPROVED" : tx.status,
      code:
        includeCode && tx.status === "PENDING"
          ? tx.confirmationCode
          : undefined,
      expiresAt: tx.expiresAt,
    };
  }

  async approveDevice(
    id: string,
    step: number,
    input: {
      code?: string;
      transactionId?: string;
      decision?: "APPROVE" | "REJECT";
    },
    actor: Actor,
    _token?: string,
  ) {
    const request = await this.getDeviceRequest(id, step, actor);
    if (
      ((request.confirmationMode || input.transactionId) &&
        input.transactionId !== (request.transactionId ?? request.id)) ||
      (request.confirmationMode === "APP_APPROVAL" && !input.decision)
    ) {
      throw new ConflictException("DEVICE_CHALLENGE_EXPIRED");
    }
    const reject = input.decision === "REJECT";
    if (request.localChallenge) {
      const error = await this.repo.mutate("signing-requests", (items) => {
        const pending = items.find(
          (row) => row.id === request.id && row.status === "PENDING_PROVIDER",
        ) as SigningRequestRecord | undefined;
        const challenge = pending?.localChallenge;
        if (!pending || !challenge) return "DEVICE_CHALLENGE_EXPIRED";
        const status = localChallengeStatus(challenge);
        if (status === "EXPIRED" || status === "REJECTED")
          return "DEVICE_CHALLENGE_EXPIRED";
        if (reject) {
          if (status !== "PENDING") return "DEVICE_CHALLENGE_EXPIRED";
          challenge.rejected = true;
          return null;
        }
        const expectedCode =
          request.confirmationMode === "TOKEN_PIN"
            ? DEMO_TOKEN_PIN
            : challenge.code;
        if (
          request.confirmationMode !== "APP_APPROVAL" &&
          (!input.code || input.code !== expectedCode)
        ) {
          if (status === "PENDING") challenge.attempts++;
          return "DEVICE_CODE_INVALID";
        }
        challenge.approved = true;
        delete pending.token;
        return null;
      });
      if (error === "DEVICE_CODE_INVALID")
        throw new UnprocessableEntityException(error);
      if (error) throw new ConflictException(error);
      if (reject) await this.failSigningRequest(request.id);
      return { status: reject ? "REJECTED" : "APPROVED" };
    }
    if (!request.transactionId)
      throw new ConflictException("DEVICE_CHALLENGE_PENDING");
    await this.signerClient.post(
      `/signatures/${encodeURIComponent(request.transactionId)}/approve`,
      { body: { code: input.code, decision: input.decision } },
    );
    if (reject) {
      await this.failSigningRequest(request.id);
      return { status: "REJECTED" };
    }
    await this.repo.mutate("signing-requests", (items) => {
      const pending = items.find(
        (entry) =>
          entry.id === request.id && entry.status === "PENDING_PROVIDER",
      );
      if (pending) delete pending.token;
    });
    return { status: "APPROVED" };
  }

  async reconcileOnce(): Promise<number> {
    for (const activation of (await this.repo.list(
      "signing-activations",
    )) as PendingActivation[]) {
      await this.activateSignedSession(activation).catch(() => undefined);
    }
    const journal = await this.repo.list("saga-log");
    const now = Date.now();
    for (const row of journal) {
      if (row.step !== "S1_RECOVERY") continue;
      const recovery = row as SigningRecovery;
      if (
        (recovery.status === "ACTIVE" || recovery.status === "PENDING") &&
        recovery.retryAfter <= now &&
        !this.activeSagas.has(recovery.id)
      ) {
        await this.compensateSigning(recovery.id, now).catch(() => undefined);
      }
    }
    const compensations = journal.filter(
      (row) =>
        ["COMPENSATE_STEP_1", "COMPENSATE_S2"].includes(String(row.step)) &&
        row.status === "PENDING",
    );
    for (const row of compensations) {
      await this.retryCompensation(row).catch(() => undefined);
    }
    const hasRemoteProvider = Boolean(process.env.SIGNER_URL);
    const pending = (
      (await this.repo.list("signing-requests")) as SigningRequestRecord[]
    ).filter(
      (r) =>
        r.status === "PENDING_PROVIDER" &&
        (r.localChallenge || hasRemoteProvider),
    );
    let completed = 0;

    for (const req of pending) {
      try {
        if (!req.deviceApproval) {
          await this.failSigningRequest(req.id);
          continue;
        }
        if (req.localChallenge) {
          const status = localChallengeStatus(req.localChallenge);
          if (status === "APPROVED") {
            const proof = createLocalProof(
              `signer:${req.signerUserId}`,
              req.payload,
            );
            await this.completeSigningRequest(req, proof);
            completed++;
          } else if (status !== "PENDING") {
            await this.failSigningRequest(req.id);
          }
          continue;
        }
        let tx: SimulatorTransaction;
        const knownTx = req.transactionId
          ? await this.signerClient
              .get<SimulatorTransaction>(
                `/signatures/${encodeURIComponent(req.transactionId)}`,
              )
              .catch((error: unknown) => {
                if (error instanceof HttpException && error.getStatus() === 404)
                  return undefined;
                throw error;
              })
          : undefined;
        if (knownTx) {
          tx = knownTx;
        } else {
          tx = await this.signerClient.post<SimulatorTransaction>(
            "/signatures",
            {
              body: {
                subscriberId: req.signerUserId,
                hash: req.hash,
                requiresConfirmation: true,
                confirmationMode: req.confirmationMode,
                channel:
                  req.method === "USB_TOKEN" ? "USB_TOKEN" : "MOBILE_APP",
              },
              idempotencyKey: `${req.sessionId}:${req.stepNo}:${req.hash}`,
            },
          );
          await this.repo.mutate("signing-requests", (items) => {
            const row = items.find((x) => x.id === req.id);
            if (row) row.transactionId = tx.id;
          });
        }

        if (tx.status === "REJECTED") {
          await this.failSigningRequest(req.id);
          continue;
        }

        if (tx.status === "SIGNED" && tx.result) {
          const proof: LocalProof = {
            provider: "REMOTE_CA",
            payload: req.payload,
            publicKey: tx.result.publicKey,
            keyFingerprint: tx.result.keyFingerprint,
            signature: tx.result.signature,
            transactionId: tx.id,
          };
          await this.completeSigningRequest(req, proof);
          completed++;
        }
      } catch (error) {
        if (
          ["INVALID_SIGNATURE_PROOF", "DOCUMENT_CHANGED"].some((code) =>
            hasErrorCode(error, code),
          )
        ) {
          await this.failSigningRequest(req.id);
        }
        // Transient provider failures leave the request pending for the next tick.
      }
    }
    return completed;
  }

  private async completeSigningRequest(
    req: SigningRequestRecord,
    proof: LocalProof,
  ) {
    await this.completeStep(
      req.sessionId,
      req.stepNo,
      req.method,
      proof,
      req.actor,
    );
    await this.repo.mutate("signing-requests", (items) => {
      const row = items.find(
        (item) => item.id === req.id && item.status === "PENDING_PROVIDER",
      );
      if (!row) return;
      row.status = "COMPLETED";
      delete row.token;
      row.updatedAt = new Date().toISOString();
    });
  }

  private async failSigningRequest(id: string) {
    await this.repo.mutate("signing-requests", (items) => {
      const row = items.find(
        (item) => item.id === id && item.status === "PENDING_PROVIDER",
      );
      if (!row) return;
      row.status = "FAILED";
      row.updatedAt = new Date().toISOString();
      row.version++;
      delete row.token;
    });
  }

  private async completeStep(
    sessionId: string,
    stepNo: number,
    method: SignMethod,
    proof: LocalProof,
    actor: Actor,
    token?: string,
  ): Promise<SigningSessionRecord> {
    if (!verifySignerProof(proof, actor.id)) {
      throw new ConflictException("INVALID_SIGNATURE_PROOF");
    }
    const signedAt = new Date().toISOString();
    const sessionBefore = await this.getSession(sessionId);
    await this.documents.readVerifiedContent(sessionBefore.documentId);
    let updatedSession!: SigningSessionRecord;
    let activation: PendingActivation | undefined;
    await this.repo.transact(
      ["signing", "documents", "outbox", "signing-activations"],
      (tables) => {
        const s = tables.signing.find(
          (x) => x.id === sessionId,
        ) as SigningSessionRecord;
        const step = s.steps.find((st) => st.stepNo === stepNo)!;
        if (signingStatus(s) === "CHANGES_REQUIRED")
          throw new ConflictException("SIGNING_CHANGES_REQUIRED");
        if (s.status === "CANCELLED")
          throw new ConflictException("SIGNING_ATTEMPT_CLOSED");
        if (
          (step.lastRejection?.revision ?? 0) !==
          (proof.payload.attemptRevision ?? 0)
        ) {
          throw new ConflictException("SIGNING_ATTEMPT_CLOSED");
        }
        if (step.status === "SIGNED") {
          updatedSession = s;
          activation = tables["signing-activations"].find(
            (item) => item.id === s.id,
          ) as PendingActivation | undefined;
          return;
        }
        step.status = "SIGNED";
        const name = actor.displayName?.trim();
        if (lacksSignerName(step) && step.signerUserId === actor.id && name)
          step.signerName = name;
        step.method = method;
        step.signedAt = signedAt;
        step.proof = proof;

        const next = s.steps.find((st) => st.stepNo === stepNo + 1);
        if (next) {
          next.status = "CURRENT";
          s.updatedAt = signedAt;
          s.version = Number(s.version ?? 1) + 1;
          enqueue(tables, stepReadyEvent(s.id, next, actor));
        } else {
          s.updatedAt = signedAt;
          s.version = Number(s.version ?? 1) + 1;
          const doc = tables.documents.find((d) => d.id === s.documentId);
          if (doc) {
            doc.sealed = true;
            doc.sealedAt = signedAt;
            doc.updatedAt = signedAt;
          }
          activation = {
            id: s.id,
            sessionId: s.id,
            actor,
            version: 1,
            createdAt: signedAt,
            updatedAt: signedAt,
          };
          tables["signing-activations"].push(activation);
        }
        updatedSession = s;
      },
      [auditEntry("SIGN_STEP", "signing", sessionId, actor)],
    );
    if (!activation) return updatedSession;
    return this.activateSignedSession(activation, token).catch(
      (error: Error) => {
        if (
          hasErrorCode(error, "CONTRACT_PACKAGE_INCOMPLETE") ||
          hasErrorCode(error, "SAGA_COMPENSATION_PENDING")
        )
          throw error;
        this.log.warn(`Pending activation for ${sessionId}: ${error.message}`);
        return updatedSession;
      },
    );
  }

  private async activateSignedSession(
    activation: PendingActivation,
    token?: string,
  ) {
    const session = await this.getSession(activation.sessionId);
    if (session.status === "COMPLETED") return session;
    if (session.status === "CANCELLED")
      throw new ConflictException("SIGNING_ATTEMPT_CLOSED");
    let pkg: ContractPackageV1;
    try {
      pkg = this.buildContractPackage(session, activation.createdAt);
    } catch (error) {
      if (!hasErrorCode(error, "CONTRACT_PACKAGE_INCOMPLETE")) throw error;
      await this.cancelInvalidActivation(session, activation, error);
      throw error;
    }
    await this.transitionContract(
      session.contractId,
      "ACTIVATE",
      session.sagaId,
      token,
    );
    let updated = session;
    await this.repo.transact(
      ["signing", "signing-activations", "outbox"],
      (tables) => {
        const index = tables["signing-activations"].findIndex(
          (item) => item.id === activation.id,
        );
        updated = tables.signing.find(
          (item) => item.id === session.id,
        ) as SigningSessionRecord;
        if (index < 0) return;
        updated.status = "COMPLETED";
        updated.updatedAt = new Date().toISOString();
        updated.version = Number(updated.version ?? 1) + 1;
        enqueue(
          tables,
          newEvent({
            type: "contract.activated",
            source: "signing",
            organizationId: session.organizationId,
            actor: activation.actor,
            subject: { resource: "contracts", id: session.contractId },
            data: notifyData(
              session.steps.map((step) => step.signerUserId),
              { package: pkg },
            ),
          }),
        );
        tables["signing-activations"].splice(index, 1);
      },
      [
        auditEntry(
          "ACTIVATE_SIGNED_CONTRACT",
          "signing",
          session.id,
          activation.actor,
        ),
      ],
    );
    return updated;
  }

  private async retryCompensation(row: RecordEntity) {
    const current =
      row.step === "COMPENSATE_S2"
        ? await this.getContract(String(row.contractId))
        : undefined;
    if (current?.state !== "AGREED")
      await this.transitionContract(
        String(row.contractId),
        "COMPENSATE_SIGNING",
        String(row.sagaId),
      );
    await this.repo.mutate("saga-log", (items) => {
      const target = items.find((item) => item.id === row.id);
      if (!target || target.status !== "PENDING") return;
      target.status = "COMPENSATED";
      delete target.token;
      target.updatedAt = new Date().toISOString();
      target.version++;
    });
  }

  private async cancelInvalidActivation(
    session: SigningSessionRecord,
    activation: PendingActivation,
    error: HttpException,
  ) {
    const response = error.getResponse() as {
      errors: { field: string; code: string }[];
    };
    const errors = response.errors;
    const detail = `CONTRACT_PACKAGE_INCOMPLETE: ${errors.map((issue) => issue.field).join(", ")}`;
    // Persist cancellation and the unlock obligation together so restart cannot reactivate bad data.
    const compensation = await this.repo.transact(
      ["signing", "signing-activations", "signing-requests", "saga-log"],
      (tables) => {
        const existing = tables["saga-log"].find(
          (row) => row.id === `${activation.id}:compensate`,
        );
        if (existing) return existing;
        const target = tables.signing.find((row) => row.id === session.id)!;
        target.status = "CANCELLED";
        target.cancelReason = "CONTRACT_PACKAGE_INCOMPLETE";
        target.updatedAt = new Date().toISOString();
        target.version++;
        for (const request of tables["signing-requests"])
          if (
            request.sessionId === session.id &&
            request.status === "PENDING_PROVIDER"
          ) {
            request.status = "FAILED";
            delete request.token;
            request.version++;
          }
        const now = new Date().toISOString();
        tables["saga-log"].push({
          id: `${activation.id}:invalid-package`,
          sagaId: session.sagaId,
          contractId: session.contractId,
          step: "S2_BUILD_PACKAGE",
          status: "FAILED",
          detail,
          errors,
          version: 1,
          createdAt: now,
          updatedAt: now,
        });
        const recovery: RecordEntity = {
          id: `${activation.id}:compensate`,
          sagaId: session.sagaId,
          contractId: session.contractId,
          step: "COMPENSATE_S2",
          status: "PENDING",
          detail,
          version: 1,
          createdAt: now,
          updatedAt: now,
        };
        tables["saga-log"].push(recovery);
        tables["signing-activations"] = tables["signing-activations"].filter(
          (row) => row.id !== activation.id,
        );
        return recovery;
      },
      [
        {
          ...auditEntry(
            "CANCEL_SIGNING_INVALID_SNAPSHOT",
            "signing",
            session.id,
            activation.actor,
          ),
          errors,
        },
      ],
    );
    if (compensation.status !== "PENDING") return;
    await this.retryCompensation(compensation).catch(() => {
      throw new ServiceUnavailableException("SAGA_COMPENSATION_PENDING");
    });
  }

  private buildContractPackage(
    session: SigningSessionRecord,
    sealedAt: string,
  ): ContractPackageV1 {
    const snap = requireContractPackage(session.contractSnapshot);
    const invalidSignatures = session.steps.flatMap((step, index) =>
      step.status !== "SIGNED" || !step.signedAt
        ? [{ field: `signatures.${index}.signedAt`, code: "REQUIRED" }]
        : [],
    );
    if (invalidSignatures.length) throw packageIncomplete(invalidSignatures);
    return {
      schema: "SCW_CONTRACT_PACKAGE_V1",
      contract: snap.contract,
      parties: snap.parties,
      milestones: snap.milestones,
      members: snap.members,
      ruleSet: snap.ruleSet,
      document: {
        id: session.documentId,
        sha256: session.documentSha256,
        sealedAt,
      },
      signatures: session.steps.map((step) => ({
        step: step.stepNo,
        signerId: step.signerUserId,
        signedAt: step.signedAt!,
        level: "SIMULATED",
      })),
    };
  }
}
