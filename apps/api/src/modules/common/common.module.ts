import { Global, Module } from '@nestjs/common';
import { AuditService } from '../../common/audit/audit.service';
import { NumberService } from '../../common/number/number.service';
import { ScopeService } from '../../common/security/scope.service';
import { FieldPermissionService } from '../../common/security/field-permission.service';
import { StatusGuardService } from '../../common/dict/status-guard.service';
import { ConfigService } from '../../common/config/config.service';

/** 跨模块公共能力：数据范围、字段权限、审计、单号、状态守卫、运行配置。全局导出，业务模块直接注入。 */
@Global()
@Module({
  providers: [AuditService, NumberService, ScopeService, FieldPermissionService, StatusGuardService, ConfigService],
  exports: [AuditService, NumberService, ScopeService, FieldPermissionService, StatusGuardService, ConfigService],
})
export class CommonModule {}
