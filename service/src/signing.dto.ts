import { Type } from "class-transformer";
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsNotEmpty,
  IsOptional,
  IsString,
  Min,
  Max,
  ArrayMaxSize,
  ValidateNested,
  Matches,
  MaxLength,
} from "class-validator";

class SignerDto {
  @IsOptional() @IsInt() @Min(1) stepNo?: number;
  @IsString() @IsNotEmpty() signerUserId!: string;
  @IsOptional() @IsString() signerName?: string;
  @IsOptional() @IsIn(["BUYER", "SUPPLIER"]) party?: "BUYER" | "SUPPLIER";
  @IsOptional() @IsString() organizationId?: string;
}

export class CreateSigningSessionDto {
  @IsString() @IsNotEmpty() contractId!: string;
  @IsOptional() @IsString() documentId?: string;
  @IsOptional() @IsBoolean() digitalSignatureRequired?: boolean;
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SignerDto)
  signers?: SignerDto[];
}

class SignaturePositionDto {
  @IsString() @IsNotEmpty() signerUserId!: string;
  @IsInt() @Min(1) @Max(10000) page!: number;
  @IsNumber() @Min(0) @Max(1) x!: number;
  @IsNumber() @Min(0) @Max(1) y!: number;
  @IsNumber() @Min(0.01) @Max(1) width!: number;
  @IsNumber() @Min(0.01) @Max(1) height!: number;
}

export class SaveSignaturePositionsDto {
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => SignaturePositionDto)
  positions!: SignaturePositionDto[];
}

export class SignStepDto {
  @IsIn(["USB_TOKEN", "VNPT_SMARTCA", "VIETTEL_MYSIGN", "IMAGE"])
  method!: string;
  @IsOptional() @Matches(/^[a-f0-9]{64}$/i) documentSha256?: string;
  @IsOptional() @IsBoolean() deviceApproval?: boolean;
}

export class ApproveSigningDeviceDto {
  @IsOptional() @Matches(/^\d{4}$/) code?: string;
  @IsOptional() @IsString() @IsNotEmpty() transactionId?: string;
  @IsOptional() @IsIn(["APPROVE", "REJECT"]) decision?: "APPROVE" | "REJECT";
}

export class RejectSigningStepDto {
  @IsString() @Matches(/\S/) @MaxLength(500) reason!: string;
}

export class CorrectSigningSessionDto {
  @IsString() @IsNotEmpty() documentId!: string;
}

export class CreateVerificationDto {
  @IsOptional() @IsString() documentId?: string;
  @IsOptional() @IsString() signingSessionId?: string;
  @IsOptional() @IsString() evidenceId?: string;
  @IsOptional()
  @IsIn(["SIGNATURE", "CERTIFICATE", "INVOICE", "DOCUMENT"])
  kind?: "SIGNATURE" | "CERTIFICATE" | "INVOICE" | "DOCUMENT";
}
