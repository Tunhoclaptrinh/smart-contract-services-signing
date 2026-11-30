import { CreateVerificationDto } from "./signing.dto";
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
} from "@nestjs/common";
import {
  CurrentUser,
  Public,
  RequirePermission,
  type Actor,
} from "@sc/nest-common";
import { VerificationsService } from "./verifications.service";

@Controller()
export class VerificationsController {
  constructor(
    @Inject(VerificationsService)
    private readonly verifications: VerificationsService,
  ) {}

  @Post("verifications")
  @HttpCode(202)
  @RequirePermission("signing:verify")
  create(@Body() body: CreateVerificationDto, @CurrentUser() actor: Actor) {
    return this.verifications.create(body, actor);
  }

  @Get("verifications/:id")
  @RequirePermission("signing:verify")
  get(@Param("id") id: string, @CurrentUser() actor: Actor) {
    return this.verifications.get(id, actor);
  }

  @Public()
  @Get("public/verify")
  publicVerify(@Query("hash") hash: string) {
    return this.verifications.publicVerify(hash);
  }
}
