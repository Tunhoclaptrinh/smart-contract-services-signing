import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import {
  BaseController,
  BaseService,
  bootstrapService,
  HealthController,
  JwtAuthGuard,
  PermissionsController,
  Repository,
  RolesGuard,
} from "@sc/nest-common";
import { DocumentsController } from "./documents.controller";
import { DocumentsService } from "./documents.service";
import { SigningController } from "./signing.controller";
import { SigningService } from "./signing.service";

@Module({
  controllers: [
    HealthController,
    BaseController,
    PermissionsController,
    DocumentsController,
    SigningController,
  ],
  providers: [
    Repository,
    BaseService,
    DocumentsService,
    SigningService,
    // Order matters: the token sets req.user, then roles and permissions are checked.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class ServiceModule {}

if (require.main === module) {
  void bootstrapService({ module: ServiceModule, name: "signing", port: 3004 });
}
