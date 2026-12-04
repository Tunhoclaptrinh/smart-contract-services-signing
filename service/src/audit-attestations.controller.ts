import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Param,
  Post,
  ServiceUnavailableException,
  UnauthorizedException,
  UseGuards,
  type CanActivate,
  type ExecutionContext,
} from "@nestjs/common";
import { Public } from "@sc/nest-common";
import { IsString, Length, Matches } from "class-validator";
import { createHash, timingSafeEqual } from "node:crypto";
import type { Request } from "express";
import { AuditAttestationsService } from "./audit-attestations.service";

function hashKey(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

@Injectable()
export class AuditSigningGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const expected = process.env.AUDIT_SIGNING_KEY;
    if (!expected?.trim())
      throw new ServiceUnavailableException("AUDIT_ATTESTATION_NOT_CONFIGURED");

    const provided = context.switchToHttp().getRequest<Request>().headers[
      "x-audit-key"
    ];
    if (
      typeof provided !== "string" ||
      !timingSafeEqual(hashKey(provided), hashKey(expected))
    ) {
      throw new UnauthorizedException("AUDIT_SIGNING_KEY_INVALID");
    }
    return true;
  }
}

class AttestAuditDigestDto {
  @IsString() @Length(64, 64) @Matches(/^[a-f0-9]+$/) digestSha256!: string;
}

class AuditAttestationKeyDto {
  @IsString() @Length(64, 64) @Matches(/^[a-f0-9]+$/) keyId!: string;
}

// Service-key authentication replaces user JWT authentication on these routes.
@Public()
@UseGuards(AuditSigningGuard)
@Controller("internal/audit/attestations")
export class AuditAttestationsController {
  constructor(
    @Inject(AuditAttestationsService)
    private readonly attestations: AuditAttestationsService,
  ) {}

  @Post()
  @HttpCode(200)
  attest(@Body() body: AttestAuditDigestDto) {
    return this.attestations.attest(body.digestSha256);
  }

  @Get("keys/:keyId")
  publicKey(@Param() params: AuditAttestationKeyDto) {
    return this.attestations.publicKey(params.keyId);
  }
}
