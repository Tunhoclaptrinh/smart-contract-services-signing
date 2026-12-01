import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Post,
  Put,
  Req,
  NotFoundException,
} from "@nestjs/common";
import {
  IsIn,
  IsInt,
  IsString,
  Min,
  MaxLength,
  Matches,
} from "class-validator";
import { RequirePermission, getPermissionMatrix } from "./permissions";
import { Roles } from "./decorators/roles.decorator";
import { Repository } from "./repository";
import { PermissionStore } from "./permission-store";
import type { EditableScope } from "./permission-store";
import type { SessionRequest } from "./types";

export class PermissionReasonDto {
  @IsString() @Matches(/\S/) @MaxLength(1000) reason!: string;
  @IsInt() @Min(0) version!: number;
}
export class PermissionUpdateDto extends PermissionReasonDto {
  @IsIn(["none", "own", "assigned", "org", "all"]) scope!: EditableScope;
}

@Controller("permissions")
export class PermissionsController {
  private store: PermissionStore;
  constructor(@Inject(Repository) repo: Repository) {
    this.store = new PermissionStore(repo);
  }

  @RequirePermission("permissions:read")
  @Get()
  list() {
    return getPermissionMatrix();
  }

  /** Signed-in clients need current grants even when their role cannot administer the matrix. */
  @Get("effective")
  effective() {
    return this.store.current();
  }

  @Roles("SYSTEM_ADMIN")
  @RequirePermission("administration:update")
  @Get("matrix")
  matrix() {
    return this.store.current();
  }

  @Roles("SYSTEM_ADMIN")
  @RequirePermission("administration:update")
  @Get("matrix/history")
  history() {
    this.assertOwner();
    return this.store.history();
  }

  @Roles("SYSTEM_ADMIN")
  @RequirePermission("administration:update")
  @Put("matrix/:role/:permissionKey")
  update(
    @Req() req: SessionRequest,
    @Param("role") role: string,
    @Param("permissionKey") key: string,
    @Body() body: PermissionUpdateDto,
  ) {
    this.assertOwner();
    return this.store.update(
      req.user,
      role,
      key,
      body.scope,
      body.reason,
      body.version,
    );
  }

  @Roles("SYSTEM_ADMIN")
  @RequirePermission("administration:update")
  @Post("matrix/reset")
  reset(@Req() req: SessionRequest, @Body() body: PermissionReasonDto) {
    this.assertOwner();
    return this.store.reset(req.user, body.reason, body.version);
  }

  private assertOwner() {
    if (process.env.SERVICE_NAME !== "identity")
      throw new NotFoundException("PERMISSION_OWNER_REQUIRED");
  }
}
