import { Module } from '@nestjs/common';
import { OrgController } from './org.controller';
import { UserController } from './user.controller';
import { RoleController } from './role.controller';
import { SystemMiscController } from './system-misc.controller';
import { FileController } from './file.controller';
import { CustomerAccountController } from './account.controller';
import { SystemService } from './system.service';

@Module({
  controllers: [OrgController, UserController, CustomerAccountController, RoleController, SystemMiscController, FileController],
  providers: [SystemService],
  exports: [SystemService],
})
export class SystemModule {}
