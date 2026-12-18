import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { AuthModule } from './modules/auth/auth.module';
import { JwtAuthGuard } from './common/auth/jwt-auth.guard';
import { PermGuard } from './common/auth/perm.guard';
import { PrismaModule } from './common/prisma/prisma.module';
import { RedisModule } from './common/redis/redis.module';
import { StorageModule } from './common/storage/storage.module';
import { ResponseInterceptor } from './common/interceptors/response.interceptor';
import { SerializeInterceptor } from './common/interceptors/serialize.interceptor';
import { WriteAuditInterceptor } from './common/interceptors/write-audit.interceptor';
import { CommonModule } from './modules/common/common.module';
import { HealthController } from './modules/health/health.controller';
import { SystemModule } from './modules/system/system.module';
import { EngineModule } from './modules/engine/engine.module';
import { CrmModule } from './modules/crm/crm.module';
import { BaseModule } from './modules/base/base.module';
import { EquipmentModule } from './modules/equipment/equipment.controller';
import { ContractModule } from './modules/contract/contract.module';
import { OrderModule } from './modules/order/order.controller';
import { ExecutionModule } from './modules/execution/execution.module';
import { SettlementModule } from './modules/settlement/settlement.module';
import { FinanceModule } from './modules/finance/finance.module';
import { ReportModule } from './modules/report/report.module';
import { MetricsModule } from './common/metrics/metrics.module';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    PrismaModule,
    RedisModule,
    StorageModule,
    CommonModule,
    AuthModule,
    SystemModule,
    EngineModule,
    CrmModule,
    BaseModule,
    EquipmentModule,
    ContractModule,
    OrderModule,
    ExecutionModule,
    SettlementModule,
    FinanceModule,
    ReportModule,
    MetricsModule,
  ],
  controllers: [HealthController],
  providers: [
    // 顺序不可变：JWT 主体校验 → 功能权限点 → 业务逻辑
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: PermGuard },
    // 响应：先序列化（BigInt/Decimal/Date），再包统一响应体
    { provide: APP_INTERCEPTOR, useClass: ResponseInterceptor },
    { provide: APP_INTERCEPTOR, useClass: SerializeInterceptor },
    { provide: APP_INTERCEPTOR, useClass: WriteAuditInterceptor },
  ],
})
export class AppModule {}
