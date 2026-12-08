import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Post,
  Put,
  Req,
  Res,
} from "@nestjs/common";
import type { Response } from "express";
import {
  bearerToken,
  CurrentUser,
  RequirePermission,
  type Actor,
} from "@sc/nest-common";
import type { Request } from "express";
import { DOCUMENT_MAX_BYTES, DocumentsService } from "./documents.service";
import { parseMultipart } from "./multipart";
import { SaveSignaturePositionsDto } from "./signing.dto";

@Controller("documents")
export class DocumentsController {
  constructor(
    @Inject(DocumentsService) private readonly documents: DocumentsService,
  ) {}

  @Post()
  @RequirePermission("documents:upload")
  async upload(@Req() req: Request, @CurrentUser() actor: Actor) {
    const { file, fields } = await parseMultipart(req, DOCUMENT_MAX_BYTES);
    return this.documents.upload(file, fields, actor);
  }

  @Post("evidence")
  @RequirePermission("evidence:submit")
  async uploadEvidence(@Req() req: Request, @CurrentUser() actor: Actor) {
    const { file, fields } = await parseMultipart(req, DOCUMENT_MAX_BYTES);
    return this.documents.uploadEvidence(
      file,
      fields,
      actor,
      bearerToken(req.headers.authorization),
    );
  }

  @Get(":id/evidence-upload")
  @RequirePermission("evidence:submit")
  evidenceUpload(@Param("id") id: string, @CurrentUser() actor: Actor) {
    return this.documents.evidenceUpload(id, actor);
  }

  @Get(":id/evidence-content")
  @RequirePermission("contracts:read")
  async evidenceContent(
    @Param("id") id: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const { record, bytes } = await this.documents.evidenceContent(
      id,
      bearerToken(req.headers.authorization),
    );
    res.setHeader("Content-Type", record.mediaType);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("ETag", `"${record.sha256}"`);
    res.send(bytes);
  }

  @Get(":id")
  @RequirePermission("documents:read")
  get(@Param("id") id: string, @CurrentUser() actor: Actor) {
    return this.documents.get(id, actor);
  }

  @Put(":id/signature-positions")
  @RequirePermission("documents:upload")
  savePositions(
    @Param("id") id: string,
    @Body() body: SaveSignaturePositionsDto,
    @CurrentUser() actor: Actor,
  ) {
    return this.documents.savePositions(id, body.positions, actor);
  }

  @Get(":id/content")
  @RequirePermission("documents:download")
  async content(
    @Param("id") id: string,
    @CurrentUser() actor: Actor,
    @Res() res: Response,
  ) {
    await this.documents.get(id, actor);
    const { record, bytes } = await this.documents.readVerifiedContent(id);
    res.setHeader("Content-Type", record.mediaType);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("ETag", `"${record.sha256}"`);
    res.send(bytes);
  }

  @Get(":id/signed-content")
  @RequirePermission("documents:download")
  async signedContent(
    @Param("id") id: string,
    @CurrentUser() actor: Actor,
    @Res() res: Response,
  ) {
    const bytes = await this.documents.downloadSignedPdf(id, actor);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", "attachment");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    res.send(bytes);
  }
}
