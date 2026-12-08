import { auditEntry } from "./audit";
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  OnModuleDestroy,
  UnprocessableEntityException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import {
  Repository,
  consume,
  createBus,
  enqueue,
  newEvent,
  type Actor,
  type EventEnvelope,
  type RecordEntity,
} from "@sc/nest-common";
import { verifySignerProof } from "./crypto";
import { DocumentsService } from "./documents.service";
import { SigningService, type SigningSessionRecord } from "./signing.service";

export type VerificationKind =
  "SIGNATURE" | "CERTIFICATE" | "INVOICE" | "DOCUMENT";

export interface CreateVerificationInput {
  documentId?: string;
  signingSessionId?: string;
  evidenceId?: string;
  kind?: VerificationKind;
}

export interface VerificationRecord extends RecordEntity {
  documentId: string | null;
  signingSessionId: string | null;
  evidenceId: string | null;
  kind: VerificationKind;
  status: "VERIFYING" | "VERIFIED" | "REJECTED";
  organizationId: string;
  reason?: string | null;
  requestedByUserId?: string;
  evidence?: {
    checkedAt: string;
    contentIntact: boolean;
    certificateStatus: "VALID" | "REVOKED" | "EXPIRED" | "NOT_CHECKED";
    mode: "SIMULATED" | "CONTENT_ONLY";
    revocationChecked: boolean;
    timestampVerified: boolean;
    timestampAt?: string;
    invoiceLookup: { matched: boolean; source: string } | null;
    signatures: Array<{
      stepNo: number;
      signerUserId: string;
      cryptoValid: boolean;
    }>;
  };
}

interface VerificationFixture {
  signatureDigest: string;
  signedAt: string;
  certificateValidFrom: string;
  certificateValidUntil: string;
  revokedAt?: string;
  timestampDigest: string;
  timestampAt: string;
  invoiceFound: boolean;
}

@Injectable()
export class VerificationsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(VerificationsService.name);
  private timer?: NodeJS.Timeout;
  private running = false;
  private bus?: ReturnType<typeof createBus>;
  private readonly fixtures = JSON.parse(
    process.env.VERIFICATION_FIXTURES_JSON || "{}",
  ) as Record<string, VerificationFixture | undefined>;
  private readonly verifyDemoSessions =
    process.env.SIGNING_VERIFY_SIMULATED_SESSIONS === "1";
  private readonly demoRevocations = JSON.parse(
    process.env.SIGNING_SIMULATED_REVOKED_KEYS_JSON || "{}",
  ) as Record<string, string | undefined>;
  constructor(
    @Inject(Repository) private readonly repo: Repository,
    @Inject(DocumentsService) private readonly documents: DocumentsService,
    @Inject(SigningService) private readonly signing: SigningService,
  ) {}

  onModuleInit() {
    if (process.env.BUS_URL) {
      this.bus = createBus();
      void consume(this.bus, this.repo, {
        queue: "signing.verifications",
        types: ["verification.requested"],
        handle: (event) => this.acceptRequest(event),
      }).catch((error: Error) => this.logger.error(error.message));
    }
    this.timer = setInterval(() => {
      void this.resumePending();
    }, 1000);
    this.timer.unref();
  }

  async onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    await this.bus?.close();
  }

  async acceptRequest(event: EventEnvelope) {
    const { documentId, evidenceId, kind } = event.data;
    if (
      event.source !== "execution" ||
      typeof documentId !== "string" ||
      typeof evidenceId !== "string" ||
      !evidenceId ||
      !["DOCUMENT", "SIGNATURE", "CERTIFICATE", "INVOICE"].includes(
        String(kind),
      )
    ) {
      throw new UnprocessableEntityException("INVALID_VERIFICATION_EVENT");
    }
    const document = await this.documents.get(documentId);
    if (
      document.organizationId !== event.organizationId ||
      document.purpose !== "EVIDENCE"
    )
      throw new ForbiddenException("EVIDENCE_ACCESS_DENIED");
    const now = new Date().toISOString();
    await this.repo.mutate("verifications", (items) => {
      const id = `event-${event.id}`;
      if (items.some((item) => item.id === id)) return;
      items.push({
        id,
        documentId,
        evidenceId,
        requestedByUserId:
          typeof event.actor?.id === "string" ? event.actor.id : undefined,
        signingSessionId: null,
        kind: kind as VerificationKind,
        organizationId: event.organizationId,
        status: "VERIFYING",
        version: 1,
        createdAt: now,
        updatedAt: now,
      } satisfies VerificationRecord);
    });
  }

  private async resumePending() {
    if (this.running) return;
    this.running = true;
    try {
      for (const record of await this.repo.list("verifications")) {
        if (record.status === "VERIFYING")
          await this.executeVerification(record.id);
      }
    } catch {
      // Leave durable jobs pending for the next tick after storage recovers.
    } finally {
      this.running = false;
    }
  }

  async create(
    input: CreateVerificationInput,
    actor: Actor,
  ): Promise<VerificationRecord> {
    if (!input.documentId && !input.signingSessionId) {
      throw new UnprocessableEntityException("NOTHING_TO_VERIFY");
    }

    if (input.documentId) {
      await this.documents.get(input.documentId, actor);
    }
    let signingSessionId = input.signingSessionId;
    if (
      !signingSessionId &&
      input.documentId &&
      (input.kind === "SIGNATURE" || input.kind === "CERTIFICATE")
    ) {
      const session = (await this.repo.list("signing")).find(
        (item) => item.documentId === input.documentId && !item.cancelled,
      );
      signingSessionId = session?.id;
    }
    if (signingSessionId)
      await this.signing.getSession(signingSessionId, actor);

    const now = new Date().toISOString();
    const record: VerificationRecord = {
      id: randomUUID(),
      documentId: input.documentId ?? null,
      signingSessionId: signingSessionId ?? null,
      evidenceId: input.evidenceId ?? null,
      kind: input.kind ?? "DOCUMENT",
      status: "VERIFYING",
      organizationId: actor.organizationId,
      version: 1,
      createdAt: now,
      updatedAt: now,
    };

    await this.repo.mutate(
      "verifications",
      (items) => {
        items.push(record);
      },
      auditEntry("REQUEST_VERIFICATION", "verifications", record.id, actor),
    );

    // Run asynchronously so caller receives 202 VERIFYING immediately.
    setTimeout(() => {
      void this.executeVerification(record.id, actor).catch(() => undefined);
    }, 10).unref();

    return record;
  }

  async executeVerification(verificationId: string, actor?: Actor) {
    const record = (await this.repo.list("verifications")).find(
      (v) => v.id === verificationId,
    ) as VerificationRecord | undefined;
    if (!record || record.status !== "VERIFYING") return;

    let contentIntact = true;
    let reason: string | null = null;
    let digest: string | undefined;
    let signaturesVoided = false;
    if (record.documentId) {
      try {
        digest = (await this.documents.readVerifiedContent(record.documentId))
          .record.sha256;
      } catch {
        contentIntact = false;
        reason = "DOCUMENT_CHANGED";
      }
    }

    const signatures: Array<{
      stepNo: number;
      signerUserId: string;
      cryptoValid: boolean;
    }> = [];
    let demoCheck: ReturnType<VerificationsService["checkDemoSession"]>;
    if (record.signingSessionId) {
      try {
        const session = await this.signing.getSession(record.signingSessionId);
        signaturesVoided =
          session.status === "CHANGES_REQUIRED" ||
          Boolean(session.supersededBySessionId);
        const document = await this.documents.readVerifiedContent(
          session.documentId,
        );
        digest = document.record.sha256;
        if (
          document.record.sha256 !== session.documentSha256 ||
          (record.documentId && record.documentId !== session.documentId)
        ) {
          contentIntact = false;
          reason = "DOCUMENT_CHANGED";
        }
        if (signaturesVoided) {
          reason ??= "SIGNING_SIGNATURES_VOID";
        } else if (session.status !== "COMPLETED") {
          contentIntact = false;
          reason = "SIGNING_INCOMPLETE";
        }
        for (const step of signaturesVoided ? [] : session.steps) {
          if (step.status === "SIGNED" && step.proof) {
            const valid = this.validStepProof(session, step);
            signatures.push({
              stepNo: step.stepNo,
              signerUserId: step.signerUserId,
              cryptoValid: valid,
            });
            if (!valid) {
              contentIntact = false;
              reason = reason ?? "INVALID_SIGNATURE_PROOF";
            }
          }
        }
        if (
          session.status === "COMPLETED" &&
          signatures.length !== session.steps.length
        ) {
          reason = reason ?? "SIGNATURE_INVALID";
        }
        if (
          this.verifyDemoSessions &&
          !reason &&
          signatures.length &&
          (record.kind === "SIGNATURE" || record.kind === "CERTIFICATE")
        ) {
          demoCheck = this.checkDemoSession(session, document.record.sealedAt);
        }
      } catch {
        contentIntact = false;
        reason = reason ?? "SIGNING_NOT_FOUND";
      }
    }

    const fixture =
      digest && !signaturesVoided ? this.fixtures[digest] : undefined;
    const signedAt = Date.parse(fixture?.signedAt ?? "");
    const validCertificate = Boolean(
      fixture &&
      Date.parse(fixture.certificateValidFrom) <= signedAt &&
      signedAt <= Date.parse(fixture.certificateValidUntil),
    );
    const revoked = Boolean(
      fixture?.revokedAt && Date.parse(fixture.revokedAt) <= signedAt,
    );
    const timestampVerified = Boolean(
      fixture &&
      fixture.timestampDigest === digest &&
      Date.parse(fixture.timestampAt) >= signedAt,
    );
    if (!reason && record.kind !== "DOCUMENT") {
      if (!fixture && demoCheck?.revoked) reason = "CERTIFICATE_REVOKED";
      else if (!fixture && demoCheck && !demoCheck.timestampAt)
        reason = "TIMESTAMP_INVALID";
      else if (
        !fixture &&
        !demoCheck &&
        record.kind === "CERTIFICATE" &&
        signatures.length
      )
        reason = "CERTIFICATE_EVIDENCE_MISSING";
      else if (
        !fixture &&
        !demoCheck &&
        (record.kind !== "SIGNATURE" || !signatures.length)
      )
        reason = "SIGNATURE_INVALID";
      else if (fixture && fixture.signatureDigest !== digest)
        reason = "SIGNATURE_INVALID";
      else if (revoked) reason = "CERTIFICATE_REVOKED";
      else if (fixture && !validCertificate) reason = "CERTIFICATE_EXPIRED";
      else if (fixture && !timestampVerified) reason = "TIMESTAMP_INVALID";
      else if (record.kind === "INVOICE" && !fixture?.invoiceFound)
        reason = "INVOICE_NOT_FOUND";
    }
    const checkedAt = new Date().toISOString();
    const finalStatus = reason ? "REJECTED" : "VERIFIED";
    const evidence: NonNullable<VerificationRecord["evidence"]> = {
      checkedAt,
      contentIntact,
      mode: fixture || signatures.length ? "SIMULATED" : "CONTENT_ONLY",
      certificateStatus: fixture
        ? revoked
          ? "REVOKED"
          : validCertificate
            ? "VALID"
            : "EXPIRED"
        : demoCheck
          ? demoCheck.revoked
            ? "REVOKED"
            : "VALID"
          : "NOT_CHECKED",
      revocationChecked: Boolean(fixture || demoCheck),
      timestampVerified: fixture
        ? timestampVerified
        : Boolean(demoCheck?.timestampAt),
      timestampAt: fixture
        ? timestampVerified
          ? fixture.timestampAt
          : undefined
        : demoCheck?.timestampAt,
      invoiceLookup:
        record.kind === "INVOICE"
          ? { matched: Boolean(fixture?.invoiceFound), source: "SIMULATED_GDT" }
          : null,
      signatures,
    };

    await this.repo.transact(["verifications", "outbox"], (tables) => {
      const target = tables.verifications.find(
        (v) => v.id === verificationId,
      ) as VerificationRecord | undefined;
      if (!target || target.status !== "VERIFYING") return;
      target.status = finalStatus;
      target.reason = reason;
      target.evidence = evidence;
      target.updatedAt = checkedAt;
      target.version = Number(target.version ?? 1) + 1;

      enqueue(
        tables,
        newEvent({
          type:
            finalStatus === "VERIFIED"
              ? "evidence.verified"
              : "evidence.rejected",
          source: "signing",
          organizationId: target.organizationId,
          actor,
          subject: {
            resource: "verifications",
            id: target.id,
          },
          data: {
            evidenceId: target.evidenceId,
            recipientIds: target.requestedByUserId
              ? [target.requestedByUserId]
              : [],
            verificationId: target.id,
            ...(reason ? { reason } : {}),
          },
        }),
      );
    });
  }

  private checkDemoSession(
    session: SigningSessionRecord,
    sealedAt: string | null,
  ) {
    const sealed = Date.parse(sealedAt ?? "");
    const now = Date.now();
    const times = session.steps.map((step) => ({
      requested: Date.parse(String(step.proof?.payload.requestedAt ?? "")),
      signed: Date.parse(step.signedAt ?? ""),
      revoked: Date.parse(
        this.demoRevocations[step.proof?.keyFingerprint ?? ""] ?? "",
      ),
    }));
    if (!times.every(({ signed }) => Number.isFinite(signed))) return undefined;
    const timestampValid = times.every(
      ({ requested, signed }) =>
        requested <= signed && signed <= sealed && sealed <= now,
    );
    return {
      revoked: times.some(({ signed, revoked }) => revoked <= signed),
      timestampAt: timestampValid
        ? new Date(
            Math.max(...times.map(({ requested }) => requested)),
          ).toISOString()
        : undefined,
    };
  }

  async get(id: string, actor?: Actor): Promise<VerificationRecord> {
    const found = (await this.repo.list("verifications")).find(
      (v) => v.id === id,
    ) as VerificationRecord | undefined;
    if (!found) throw new NotFoundException("VERIFICATION_NOT_FOUND");
    if (actor && actor.organizationId !== found.organizationId) {
      throw new ForbiddenException("VERIFICATION_ACCESS_DENIED");
    }
    return found;
  }

  private validStepProof(
    session: SigningSessionRecord,
    step: SigningSessionRecord["steps"][number],
  ) {
    const proof = step.proof;
    return Boolean(
      proof &&
      proof.payload.sessionId === session.id &&
      proof.payload.documentSha256 === session.documentSha256 &&
      proof.payload.signerUserId === step.signerUserId &&
      proof.payload.stepNo === step.stepNo &&
      verifySignerProof(proof, step.signerUserId),
    );
  }

  async publicVerify(hash: string) {
    if (!hash || !/^[a-f0-9]{64}$/i.test(hash)) {
      throw new BadRequestException("INVALID_HASH");
    }
    const normalized = hash.toLowerCase();
    const documents = await this.documents.findBySealedHash(normalized);
    if (!documents.length) return { status: "UNKNOWN", sha256: normalized };
    const sessions = (await this.repo.list(
      "signing",
    )) as SigningSessionRecord[];
    const completed = new Map(
      sessions
        .filter((session) => session.status === "COMPLETED")
        .map((session) => [session.documentId, session]),
    );
    const candidates = documents.flatMap((doc) => {
      const session = completed.get(doc.id);
      return session ? [{ doc, session }] : [];
    });
    if (!candidates.length) {
      return { status: "UNKNOWN", sha256: normalized };
    }
    const valid = { status: "VALID", level: "SIMULATED", sha256: normalized };
    let match: (typeof documents)[number] | undefined;
    let invalidProof = false;
    for (const { doc, session } of candidates) {
      try {
        await this.documents.readVerifiedContent(doc.id);
      } catch {
        continue;
      }
      if (
        session.documentSha256 !== normalized ||
        !session.steps.length ||
        !session.steps.every(
          (step) =>
            step.status === "SIGNED" && this.validStepProof(session, step),
        )
      ) {
        invalidProof = true;
        continue;
      }
      if (match) return { ...valid, multipleMatches: true };
      match = doc;
    }
    if (!match) {
      return {
        status: "INVALID",
        sha256: normalized,
        reason: invalidProof ? "INVALID_SIGNATURE_PROOF" : "DOCUMENT_CHANGED",
      };
    }
    return {
      ...valid,
      documentId: match.id,
      contractId: match.contractId,
      sealedAt: match.sealedAt,
    };
  }
}
