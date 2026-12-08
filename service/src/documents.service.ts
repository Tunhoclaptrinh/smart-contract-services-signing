import { auditEntry } from "./audit";
import {
  BadRequestException,
  BadGatewayException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  Repository,
  ServiceClient,
  type Actor,
  type RecordEntity,
  type ContractPackageV1,
} from "@sc/nest-common";
import { PDFDocument } from "pdf-lib";
import { renderContractPdf, renderSignedPdf } from "./contract-pdf";
import { sha256, validStepProof } from "./crypto";
import type { UploadedFilePart } from "./multipart";
import type { SigningSessionRecord } from "./signing.service";

export const DOCUMENT_MAX_BYTES = 20 * 1024 * 1024;
const UUID_RE = /^[a-f0-9-]{36}$/i;

export type DocumentPurpose = "PRIMARY" | "APPENDIX" | "EVIDENCE";

export interface SignaturePosition {
  signerUserId: string;
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DocumentRecord extends RecordEntity {
  name: string;
  contractId: string | null;
  organizationId: string;
  sha256: string;
  purpose: DocumentPurpose;
  size: number;
  mediaType: string;
  kind: "PDF" | "DOCX" | "XLSX" | "PNG" | "JPEG";
  frozen: boolean;
  sealed: boolean;
  sealedAt: string | null;
  signaturePositions?: SignaturePosition[];
  signedExportHashes?: string[];
  cancelled?: boolean;
  evidence?: { milestoneId: string; eventType: string; signerId: string };
}

export async function checkPdfSignaturePages(
  bytes: Buffer,
  positions: SignaturePosition[],
) {
  const pdf = await PDFDocument.load(bytes).catch(() => {
    throw new BadRequestException("INVALID_PDF");
  });
  if (positions.some((position) => position.page > pdf.getPageCount()))
    throw new BadRequestException("INVALID_SIGNATURE_POSITIONS");
}

/**
 * Inspects file magic bytes (BR-A11) so renamed executables (e.g. .exe -> .pdf) are rejected
 * with 415 UNSUPPORTED_MEDIA_TYPE.
 */
export function detectDocumentMediaType(
  bytes: Buffer,
  fileName: string,
): { mediaType: string; kind: DocumentRecord["kind"] } | null {
  if (!bytes.length) return null;
  const head = bytes.subarray(0, 8);
  if (head.subarray(0, 5).toString("latin1") === "%PDF-") {
    return { mediaType: "application/pdf", kind: "PDF" };
  }
  if (head.equals(Buffer.from("89504e470d0a1a0a", "hex"))) {
    return { mediaType: "image/png", kind: "PNG" };
  }
  if (head.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"))) {
    return { mediaType: "image/jpeg", kind: "JPEG" };
  }
  if (head.subarray(0, 4).equals(Buffer.from("504b0304", "hex"))) {
    const lower = fileName.toLowerCase();
    if (lower.endsWith(".docx")) {
      return {
        mediaType:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        kind: "DOCX",
      };
    }
    if (lower.endsWith(".xlsx")) {
      return {
        mediaType:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        kind: "XLSX",
      };
    }
  }
  return null;
}

@Injectable()
export class DocumentsService {
  constructor(@Inject(Repository) private readonly repo: Repository) {}

  private uploadsDir(): string {
    const root = process.env.REPO_ROOT || process.cwd();
    return resolve(root, process.env.DATA_DIR ?? ".data", "uploads");
  }

  private filePath(id: string): string {
    return resolve(this.uploadsDir(), id);
  }

  async upload(
    file: UploadedFilePart | undefined,
    fields: Record<string, string>,
    actor: Actor,
    evidence?: DocumentRecord["evidence"],
  ): Promise<DocumentRecord> {
    if (!file) throw new BadRequestException("FILE_REQUIRED");
    if (file.size > DOCUMENT_MAX_BYTES) {
      throw new PayloadTooLargeException("FILE_TOO_LARGE");
    }
    const detected = detectDocumentMediaType(file.buffer, file.originalname);
    if (!detected) {
      throw new UnsupportedMediaTypeException("UNSUPPORTED_MEDIA_TYPE");
    }
    const purpose = (fields.purpose as DocumentPurpose) || "PRIMARY";
    if (!["PRIMARY", "APPENDIX", "EVIDENCE"].includes(purpose)) {
      throw new BadRequestException("INVALID_PURPOSE");
    }
    if (
      purpose !== "EVIDENCE" &&
      detected.kind !== "PDF" &&
      detected.kind !== "DOCX"
    ) {
      throw new UnsupportedMediaTypeException("UNSUPPORTED_MEDIA_TYPE");
    }

    const digest = sha256(file.buffer);
    const id = randomUUID();
    const now = new Date().toISOString();
    const record: DocumentRecord = {
      id,
      name: file.originalname.slice(0, 255),
      contractId: fields.contractId || null,
      organizationId: actor.organizationId,
      sha256: digest,
      purpose,
      ...(evidence ? { evidence } : {}),
      size: file.size,
      mediaType: detected.mediaType,
      kind: detected.kind,
      frozen: false,
      sealed: false,
      sealedAt: null,
      version: 1,
      createdAt: now,
      updatedAt: now,
    };

    await mkdir(this.uploadsDir(), { recursive: true });
    await writeFile(this.filePath(id), file.buffer, { flag: "wx" });
    await this.repo.mutate(
      "documents",
      (items) => {
        items.push(record);
      },
      auditEntry("UPLOAD_DOCUMENT", "documents", id, actor),
    );
    return record;
  }

  /** Bind an evidence upload to Execution's authoritative actor/milestone/type scope. */
  async uploadEvidence(
    file: UploadedFilePart | undefined,
    fields: Record<string, string>,
    actor: Actor,
    token: string,
  ) {
    if (!file) throw new BadRequestException("FILE_REQUIRED");
    const { milestoneId, eventType } = fields;
    if (
      !milestoneId?.trim() ||
      milestoneId.length > 2000 ||
      !/^[A-Z][A-Z0-9_]{1,59}$/.test(eventType ?? "")
    )
      throw new BadRequestException("INVALID_EVIDENCE_SCOPE");
    const scope = await ServiceClient.fromEnv("execution").get<{
      contractId: string;
    }>(
      `/milestones/${encodeURIComponent(milestoneId)}/evidence-upload/${encodeURIComponent(eventType)}`,
      { token },
    );
    if (typeof scope.contractId !== "string" || !scope.contractId)
      throw new BadGatewayException("INVALID_EVIDENCE_SCOPE");
    return this.upload(
      file,
      { purpose: "EVIDENCE", contractId: scope.contractId },
      actor,
      { milestoneId, eventType, signerId: actor.id },
    );
  }

  async evidenceUpload(id: string, actor: Actor) {
    const row = await this.get(id, actor);
    if (row.purpose !== "EVIDENCE" || row.evidence?.signerId !== actor.id)
      throw new NotFoundException("DOCUMENT_NOT_FOUND");
    return row;
  }

  async evidenceContent(id: string, token: string) {
    const row = await this.get(id);
    if (row.purpose !== "EVIDENCE" || !row.evidence)
      throw new NotFoundException("DOCUMENT_NOT_FOUND");
    // Execution checks membership and tenant scope using this caller's JWT, including buyers.
    const milestone = await ServiceClient.fromEnv("execution").get<{
      contractId: string;
    }>(`/milestones/${encodeURIComponent(row.evidence.milestoneId)}`, {
      token,
    });
    if (milestone.contractId !== row.contractId)
      throw new NotFoundException("DOCUMENT_NOT_FOUND");
    return this.readVerifiedContent(id);
  }

  async get(id: string, actor?: Actor): Promise<DocumentRecord> {
    if (!UUID_RE.test(id)) throw new NotFoundException("DOCUMENT_NOT_FOUND");
    const found = (await this.repo.list("documents")).find(
      (d) => d.id === id && !d.cancelled,
    ) as DocumentRecord | undefined;
    if (!found) throw new NotFoundException("DOCUMENT_NOT_FOUND");
    if (actor && found.organizationId !== actor.organizationId) {
      const sessions = await this.repo.list("signing");
      const assigned = sessions.some(
        (session) =>
          session.documentId === id &&
          !session.cancelled &&
          Array.isArray(session.steps) &&
          session.steps.some(
            (step: { signerUserId: string }) => step.signerUserId === actor.id,
          ),
      );
      if (!assigned) throw new ForbiddenException("DOCUMENT_ACCESS_DENIED");
    }
    return found;
  }

  async readVerifiedContent(
    id: string,
  ): Promise<{ record: DocumentRecord; bytes: Buffer }> {
    const record = await this.get(id);
    let bytes: Buffer;
    try {
      bytes = await readFile(this.filePath(id));
    } catch {
      throw new ConflictException("DOCUMENT_CHANGED");
    }
    if (sha256(bytes) !== record.sha256) {
      throw new ConflictException("DOCUMENT_CHANGED");
    }
    return { record, bytes };
  }

  async downloadSignedPdf(id: string, actor: Actor): Promise<Buffer> {
    await this.get(id, actor);
    const { record, bytes } = await this.readVerifiedContent(id);
    if (record.kind !== "PDF")
      throw new UnsupportedMediaTypeException("UNSUPPORTED_MEDIA_TYPE");
    const sessions = (await this.repo.list(
      "signing",
    )) as SigningSessionRecord[];
    const session = sessions.find(
      (candidate) =>
        candidate.documentId === id &&
        candidate.status === "COMPLETED" &&
        !candidate.cancelled &&
        !candidate.supersededBySessionId,
    );
    if (!record.sealed || !record.sealedAt || !session)
      throw new ConflictException("SIGNING_INCOMPLETE");
    if (record.sha256 !== session.documentSha256)
      throw new ConflictException("DOCUMENT_CHANGED");
    if (
      !session.steps.length ||
      session.steps.some(
        (step) => step.status !== "SIGNED" || !validStepProof(session, step),
      )
    )
      throw new ConflictException("INVALID_SIGNATURE_PROOF");

    const exportBytes = await renderSignedPdf(bytes, session, record.sealedAt);
    const exportHash = sha256(exportBytes);
    if (!record.signedExportHashes?.includes(exportHash)) {
      await this.repo.mutate("documents", (items) => {
        const current = items.find((item) => item.id === id) as
          DocumentRecord | undefined;
        if (
          !current?.sealed ||
          current.cancelled ||
          current.sha256 !== record.sha256
        )
          throw new ConflictException("DOCUMENT_CHANGED");
        current.signedExportHashes = [
          ...new Set([...(current.signedExportHashes ?? []), exportHash]),
        ];
      });
    }
    return exportBytes;
  }

  async savePositions(
    id: string,
    positions: SignaturePosition[],
    actor: Actor,
  ) {
    if (
      new Set(positions.map((position) => position.signerUserId)).size !==
        positions.length ||
      positions.some(
        (position) =>
          position.x + position.width > 1.000001 ||
          position.y + position.height > 1.000001,
      )
    ) {
      throw new BadRequestException("INVALID_SIGNATURE_POSITIONS");
    }
    if (
      positions.some((position, index) =>
        positions
          .slice(index + 1)
          .some(
            (other) =>
              position.page === other.page &&
              position.x < other.x + other.width &&
              other.x < position.x + position.width &&
              position.y < other.y + other.height &&
              other.y < position.y + position.height,
          ),
      )
    )
      throw new BadRequestException("SLOT_OVERLAP");
    const existing = await this.get(id, actor);
    if (existing.organizationId !== actor.organizationId)
      throw new ForbiddenException("DOCUMENT_ACCESS_DENIED");
    if (existing.frozen || existing.sealed)
      throw new ConflictException("DOCUMENT_FROZEN");
    if (positions.length) {
      if (existing.kind !== "PDF")
        throw new BadRequestException("PDF_REQUIRED");
      const { bytes } = await this.readVerifiedContent(id);
      await checkPdfSignaturePages(bytes, positions);
    }
    await this.repo.mutate(
      "documents",
      (items) => {
        const doc = items.find((item) => item.id === id && !item.cancelled) as
          DocumentRecord | undefined;
        if (!doc) throw new NotFoundException("DOCUMENT_NOT_FOUND");
        if (doc.organizationId !== actor.organizationId)
          throw new ForbiddenException("DOCUMENT_ACCESS_DENIED");
        if (doc.frozen || doc.sealed)
          throw new ConflictException("DOCUMENT_FROZEN");
        if (doc.purpose !== "PRIMARY")
          throw new BadRequestException("PRIMARY_DOCUMENT_REQUIRED");
        doc.signaturePositions = positions;
        doc.updatedAt = new Date().toISOString();
        doc.version = Number(doc.version ?? 1) + 1;
      },
      auditEntry("SAVE_SIGNATURE_POSITIONS", "documents", id, actor),
    );
    return this.get(id, actor);
  }

  async freezeForContract(
    contractId: string,
    documentId: string | undefined,
    actor: Actor,
    sagaId: string,
    snapshot?: Partial<ContractPackageV1>,
  ): Promise<DocumentRecord> {
    const trackFreeze = (
      journal: RecordEntity[],
      id: string,
      createdInSaga: boolean,
      previousContractId?: string | null,
    ) => {
      const recovery = journal.find((item) => item.id === sagaId);
      if (recovery?.status !== "ACTIVE")
        throw new ConflictException("SIGNING_ATTEMPT_CLOSED");
      recovery.documentId = id;
      recovery.createdInSaga = createdInSaga;
      recovery.previousContractId = previousContractId;
      recovery.updatedAt = new Date().toISOString();
      recovery.version++;
    };
    if (documentId) {
      const existing = await this.get(documentId, actor);
      if (existing.organizationId !== actor.organizationId)
        throw new ForbiddenException("DOCUMENT_ACCESS_DENIED");
      if (
        existing.purpose !== "PRIMARY" ||
        (existing.contractId && existing.contractId !== contractId)
      )
        throw new ConflictException("DOCUMENT_CONTRACT_MISMATCH");
      if (existing.frozen || existing.sealed)
        throw new ConflictException("DOCUMENT_FROZEN");
      const { record } = await this.readVerifiedContent(documentId);
      return this.repo.transact(["documents", "saga-log"], (tables) => {
        const target = (tables.documents as DocumentRecord[]).find(
          (d) => d.id === record.id && !d.cancelled,
        );
        if (!target) throw new NotFoundException("DOCUMENT_NOT_FOUND");
        if (target.frozen || target.sealed)
          throw new ConflictException("DOCUMENT_FROZEN");
        trackFreeze(tables["saga-log"], target.id, false, target.contractId);
        target.contractId = contractId;
        target.frozen = true;
        target.version++;
        target.updatedAt = new Date().toISOString();
        return target;
      });
    }

    const pdf = await renderContractPdf(contractId, snapshot);
    const id = randomUUID();
    const now = new Date().toISOString();
    const record: DocumentRecord = {
      id,
      name: `${contractId}.pdf`,
      contractId,
      organizationId: actor.organizationId,
      sha256: sha256(pdf),
      purpose: "PRIMARY",
      size: pdf.length,
      mediaType: "application/pdf",
      kind: "PDF",
      frozen: true,
      sealed: false,
      sealedAt: null,
      version: 1,
      createdAt: now,
      updatedAt: now,
    };
    await mkdir(this.uploadsDir(), { recursive: true });
    await writeFile(this.filePath(id), pdf, { flag: "wx" });
    await this.repo.transact(["documents", "saga-log"], (tables) => {
      trackFreeze(tables["saga-log"], record.id, true);
      tables.documents.push(record);
    });
    return record;
  }

  async generateContract(
    contractId: string,
    snapshot: Partial<ContractPackageV1>,
    actor: Actor,
  ) {
    const buffer = await renderContractPdf(contractId, snapshot);
    return this.upload(
      {
        buffer,
        size: buffer.length,
        originalname: `${contractId}.pdf`,
        mimetype: "application/pdf",
      },
      { purpose: "PRIMARY", contractId },
      actor,
    );
  }

  async findBySealedHash(hash: string): Promise<DocumentRecord[]> {
    const items = (await this.repo.list("documents")) as DocumentRecord[];
    return items.filter(
      (d) =>
        d.sealed === true &&
        !d.cancelled &&
        (d.sha256 === hash || d.signedExportHashes?.includes(hash)),
    );
  }
}
