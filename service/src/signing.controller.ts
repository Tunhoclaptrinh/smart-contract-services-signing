import {
  ApproveSigningDeviceDto,
  CreateSigningSessionDto,
  SignStepDto,
  RejectSigningStepDto,
  CorrectSigningSessionDto,
} from "./signing.dto";
import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  Inject,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import type { Request, Response } from "express";
import {
  CurrentUser,
  Idempotent,
  RequirePermission,
  type Actor,
} from "@sc/nest-common";
import { SigningService } from "./signing.service";

@Controller("signing-sessions")
export class SigningController {
  constructor(
    @Inject(SigningService) private readonly signing: SigningService,
  ) {}

  @Post()
  @RequirePermission("signing:sign")
  create(
    @Body() body: CreateSigningSessionDto,
    @CurrentUser() actor: Actor,
    @Req() req: Request,
  ) {
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, "");
    return this.signing.createSession(body, actor, token);
  }

  @Get()
  @RequirePermission("signing:verify")
  list(@CurrentUser() actor: Actor) {
    return this.signing.listSessions(actor);
  }

  @Get("contracts/:contractId/setup")
  @RequirePermission("signing:sign")
  setup(
    @Param("contractId") contractId: string,
    @CurrentUser() actor: Actor,
    @Req() req: Request,
  ) {
    return this.signing.getSetup(
      contractId,
      actor,
      req.headers.authorization?.replace(/^Bearer\s+/i, ""),
    );
  }

  @Post("contracts/:contractId/document")
  @RequirePermission("documents:upload")
  generate(
    @Param("contractId") contractId: string,
    @CurrentUser() actor: Actor,
    @Req() req: Request,
  ) {
    return this.signing.generateDocument(
      contractId,
      actor,
      req.headers.authorization?.replace(/^Bearer\s+/i, ""),
    );
  }

  @Get(":id")
  @RequirePermission("signing:verify")
  get(@Param("id") id: string, @CurrentUser() actor: Actor) {
    return this.signing.getSession(id, actor);
  }

  @Post(":id/steps/:n/sign")
  @Idempotent()
  @RequirePermission("signing:sign")
  async signStep(
    @Param("id") id: string,
    @Param("n", ParseIntPipe) stepNo: number,
    @Body() body: SignStepDto,
    @CurrentUser() actor: Actor,
    @Headers("idempotency-key") idempotencyKey: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, "");
    const outcome = await this.signing.signStep(
      id,
      stepNo,
      body,
      actor,
      idempotencyKey,
      token,
    );
    res.status(outcome.httpStatus);
    return outcome.body;
  }

  @Get(":id/steps/:n/challenge")
  @Header("Cache-Control", "no-store")
  @RequirePermission("signing:sign")
  challenge(
    @Param("id") id: string,
    @Param("n", ParseIntPipe) step: number,
    @CurrentUser() actor: Actor,
    @Query("view") view?: string,
  ) {
    return this.signing.deviceChallenge(id, step, actor, view !== "status");
  }

  @Post(":id/steps/:n/reject")
  @Idempotent()
  @RequirePermission("signing:sign")
  reject(
    @Param("id") id: string,
    @Param("n", ParseIntPipe) step: number,
    @Body() body: RejectSigningStepDto,
    @CurrentUser() actor: Actor,
  ) {
    return this.signing.rejectStep(id, step, body.reason.trim(), actor);
  }

  @Post(":id/correct")
  @Idempotent()
  @RequirePermission("signing:sign")
  correct(
    @Param("id") id: string,
    @Body() body: CorrectSigningSessionDto,
    @CurrentUser() actor: Actor,
  ) {
    return this.signing.correctSession(id, body.documentId, actor);
  }

  @Post(":id/steps/:n/challenge")
  @RequirePermission("signing:sign")
  approve(
    @Param("id") id: string,
    @Param("n", ParseIntPipe) step: number,
    @Body() body: ApproveSigningDeviceDto,
    @CurrentUser() actor: Actor,
    @Req() req: Request,
  ) {
    return this.signing.approveDevice(
      id,
      step,
      body,
      actor,
      req.headers.authorization?.replace(/^Bearer\s+/i, ""),
    );
  }
}
