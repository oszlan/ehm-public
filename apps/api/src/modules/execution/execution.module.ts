import { Body, Controller, Get, Module, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ExecutionService } from './execution.service';
import { ServiceRequestStateHook } from './hooks/service-request-state.hook';
import { HookRegistry } from '../engine/hook.registry';
import { PageQueryDto } from '../../common/dto/page.dto';
import { Perm } from '../../common/decorators/auth.decorators';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { UserContext } from '../../common/auth/user-context';
import { AuditService } from '../../common/audit/audit.service';
import { toId } from '../../common/utils/id';
// 注意：DTO 必须运行时导入（不能用 import type），否则 design:type 退化为 Object，ValidationPipe 会跳过校验
import { WorklogDto, BatchWorklogDto, DisputeDto, ResolveDto, ServiceRequestDto, FinishServiceDto } from './execution.dto';

@ApiTags('履约执行')
@Controller('execution')
export class ExecutionController {
  constructor(
    private readonly service: ExecutionService,
    private readonly audit: AuditService,
  ) {}

  @Get('worklogs')
  @Perm('worklog:list')
  @ApiOperation({ summary: '工时列表（按当前用户可见订单收口）' })
  worklogs(@Query() query: PageQueryDto, @CurrentUser() user: UserContext) {
    return this.service.listWorklogs(query, user);
  }

  @Post('worklogs')
  @Perm('worklog:create')
  @ApiOperation({ summary: '报工（客户/业务员，支持 clientRequestId 幂等）' })
  async createWorklog(@Body() dto: WorklogDto, @CurrentUser() user: UserContext) {
    const r = await this.service.createWorklog(dto, user);
    await this.audit.log({ module: 'execution.worklog', action: 'CREATE', targetType: 'ex_worklog', targetId: r.id, after: { duplicate: r.duplicate, status: r.status }, operator: user });
    return r;
  }

  @Post('worklogs/batch')
  @Perm('worklog:create')
  @ApiOperation({ summary: '离线批量补报（逐条幂等，单条失败不影响其余）' })
  batch(@Body() dto: BatchWorklogDto, @CurrentUser() user: UserContext) {
    return this.service.batchWorklogs(dto.items, user);
  }

  @Post('worklogs/:id/confirm')
  @Perm('worklog:confirm')
  @ApiOperation({ summary: '确认工时（客户/公司双方确认后生效）' })
  confirm(@Param('id') id: string, @CurrentUser() user: UserContext) {
    return this.service.confirmWorklog(toId(id), user);
  }

  @Post('worklogs/:id/dispute')
  @Perm('worklog:dispute')
  @ApiOperation({ summary: '工时争议（发起后工时置为争议中）' })
  async dispute(@Param('id') id: string, @Body() dto: DisputeDto, @CurrentUser() user: UserContext) {
    const r = await this.service.disputeWorklog(toId(id), dto.reason, user);
    await this.audit.log({ module: 'execution.worklog', action: 'DISPUTE', targetType: 'ex_worklog', targetId: id, after: { reason: dto.reason }, operator: user });
    return r;
  }

  @Get('disputes')
  @Perm('worklog:list')
  @ApiOperation({ summary: '争议列表（按当前用户可见订单收口）' })
  disputes(@Query() query: PageQueryDto, @CurrentUser() user: UserContext) {
    return this.service.listDisputes(query, user);
  }

  @Post('disputes/:id/resolve')
  @Perm('worklog:resolve')
  @ApiOperation({ summary: '处理工时争议' })
  async resolve(@Param('id') id: string, @Body() dto: ResolveDto, @CurrentUser() user: UserContext) {
    const r = await this.service.resolveDispute(toId(id), dto.result, dto.accept, user);
    await this.audit.log({ module: 'execution.worklog', action: 'RESOLVE', targetType: 'ex_worklog_dispute', targetId: id, after: r, operator: user });
    return r;
  }

  @Get('service-requests')
  @Perm('service:list')
  @ApiOperation({ summary: '服务请求列表' })
  serviceRequests(@Query() query: PageQueryDto, @CurrentUser() user: UserContext) {
    return this.service.listServiceRequests(query, user);
  }

  @Post('service-requests')
  @Perm('service:create')
  @ApiOperation({ summary: '提交服务请求（维修/备件/油料/操作手/运输），自动发起对应单据' })
  async createServiceRequest(@Body() dto: ServiceRequestDto, @CurrentUser() user: UserContext) {
    const r = await this.service.createServiceRequest(dto, user);
    await this.audit.log({ module: 'execution.service', action: 'CREATE', targetType: 'ex_service_request', targetId: r.id, after: { code: r.code, billId: r.bill?.billId }, operator: user });
    return r;
  }

  @Post('service-requests/:id/accept')
  @Perm('service:handle')
  @ApiOperation({ summary: '受理服务请求' })
  async accept(@Param('id') id: string, @CurrentUser() user: UserContext) {
    const r = await this.service.acceptServiceRequest(toId(id), user);
    await this.audit.log({ module: 'execution.service', action: 'ACCEPT', targetType: 'ex_service_request', targetId: id, after: { status: r.status }, operator: user });
    return r;
  }

  @Post('service-requests/:id/finish')
  @Perm('service:handle')
  @ApiOperation({ summary: '完成服务请求（登记费用与承担方）' })
  async finish(@Param('id') id: string, @Body() dto: FinishServiceDto, @CurrentUser() user: UserContext) {
    const r = await this.service.finishServiceRequest(toId(id), dto, user);
    await this.audit.log({ module: 'execution.service', action: 'FINISH', targetType: 'ex_service_request', targetId: id, after: { amount: r.amount.toFixed(2), bearer: r.bearer }, operator: user });
    return r;
  }
}

@Module({
  controllers: [ExecutionController],
  providers: [
    ExecutionService,
    ServiceRequestStateHook,
    // 钩子自注册：报修单据审批通过后回写报修单状态
    {
      provide: 'SERVICE_REQUEST_STATE_HOOK_REGISTER',
      useFactory: (registry: HookRegistry, hook: ServiceRequestStateHook) => {
        registry.register(hook);
        return true;
      },
      inject: [HookRegistry, ServiceRequestStateHook],
    },
  ],
  exports: [ExecutionService],
})
export class ExecutionModule {}
