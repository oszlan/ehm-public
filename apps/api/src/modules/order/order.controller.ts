import { Body, Controller, Delete, Get, Module, Param, Post, Put, Query, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { OrderService } from './order.service';
import { OrderFlowService } from './order-flow.service';
import { OrderStateHook } from './hooks/order-state.hook';
import { OrderLifecycleService } from './order-lifecycle.service';
import { ComplianceService } from './compliance.service';
import { CreditService } from './credit.service';
import { CreditScheduler } from './credit.scheduler';
import { MetricsModule } from '../../common/metrics/metrics.module';
import { HookRegistry } from '../engine/hook.registry';
import { PageQueryDto } from '../../common/dto/page.dto';
import { Perm } from '../../common/decorators/auth.decorators';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { UserContext } from '../../common/auth/user-context';
import { AuditService } from '../../common/audit/audit.service';
import { toId } from '../../common/utils/id';
import { BizException } from '../../common/errors/biz.exception';
// DTO 必须运行时导入，否则 ValidationPipe 拿不到 metatype 而跳过校验
import { CreateOrderDto, UpdateOrderDto, SignOrderDto, ChangeOrderDto, AcceptOrderDto } from './order.dto';

class CancelDto {
  @IsString() @IsNotEmpty() @MaxLength(500) reason!: string;
}

class ReasonDto {
  @IsString() @IsNotEmpty() @MaxLength(500) reason!: string;
}

class OrderItemDto {
  @IsString() @IsNotEmpty() equipmentId!: string;
  @IsString() @IsNotEmpty() unitPrice!: string;
  @IsOptional() @IsString() depositAmount?: string;
  @IsOptional() @IsString() startDate?: string;
  @IsOptional() @IsString() endDate?: string;
}

@ApiTags('租赁订单')
@Controller('orders')
export class OrderController {
  constructor(
    private readonly service: OrderService,
    private readonly flow: OrderFlowService,
    private readonly lifecycle: OrderLifecycleService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @Perm('order:list')
  @ApiOperation({ summary: '订单列表（一单多设备，按数据范围过滤）' })
  list(@Query() query: PageQueryDto, @CurrentUser() user: UserContext) {
    return this.service.list(query, user);
  }

  @Post()
  @Perm('order:create')
  @ApiOperation({ summary: '创建订单（默认创建即提交，submit=false 存草稿）' })
  async create(@Body() dto: CreateOrderDto, @CurrentUser() user: UserContext) {
    // 创建与提交分开：先把校验后的参数落为草稿，再按 submit 决定是否提交
    const result = await this.service.create({ ...dto, submit: false }, user);
    await this.audit.log({ module: 'order', action: 'CREATE', targetType: 'so_order', targetId: result.orderId, after: { code: result.code, totalAmount: result.totalAmount }, operator: user });
    if (dto.submit !== false) {
      try {
        const submitted = await this.flow.submit(toId(result.orderId), user);
        await this.audit.log({ module: 'order', action: 'SUBMIT', targetType: 'so_order', targetId: result.orderId, after: { billId: submitted.bill?.billId }, operator: user });
        return { ...result, status: submitted.status, bill: submitted.bill };
      } catch (e) {
        // 提交被业务规则拦截（授信/审批人未配置/合规校验等）时回收草稿，避免用户重试后堆积重复订单
        await this.service.discardDraft(toId(result.orderId), user).catch(() => undefined);
        throw e;
      }
    }
    return result;
  }

  @Get(':id')
  @Perm('order:list')
  @ApiOperation({ summary: '订单详情（设备行/附加服务/条款快照/变更/验收/单据）' })
  detail(@Param('id') id: string, @CurrentUser() user: UserContext) {
    return this.service.detail(toId(id), user);
  }

  @Put(':id')
  @Perm('order:update')
  @ApiOperation({ summary: '修改草稿订单（总额按计价规则重算）' })
  async update(@Param('id') id: string, @Body() dto: UpdateOrderDto, @CurrentUser() user: UserContext) {
    const r = await this.service.updateDraft(toId(id), dto, user);
    await this.audit.log({ module: 'order', action: 'UPDATE', targetType: 'so_order', targetId: id, after: { totalAmount: r.total_amount.toFixed(2) }, operator: user });
    return r;
  }

  @Post(':id/items')
  @Perm('order:update')
  @ApiOperation({ summary: '草稿订单补设备行（客户自助提单生成的空草稿）' })
  async addItem(@Param('id') id: string, @Body() dto: OrderItemDto, @CurrentUser() user: UserContext) {
    const row = await this.service.addItem(toId(id), dto, user);
    await this.audit.log({ module: 'order', action: 'ADD_ITEM', targetType: 'so_order_equipment', targetId: row.id.toString(), after: { orderId: id, equipmentId: dto.equipmentId, unitPrice: dto.unitPrice }, operator: user });
    return row;
  }

  @Delete(':id/items/:itemId')
  @Perm('order:update')
  @ApiOperation({ summary: '草稿订单移除设备行' })
  async removeItem(@Param('id') id: string, @Param('itemId') itemId: string, @CurrentUser() user: UserContext) {
    const r = await this.service.removeItem(toId(id), toId(itemId), user);
    await this.audit.log({ module: 'order', action: 'REMOVE_ITEM', targetType: 'so_order_equipment', targetId: itemId, after: r, operator: user });
    return r;
  }

  @Post(':id/submit')
  @Perm('order:submit')
  @ApiOperation({ summary: '提交订单审批（重复提交返回同一张审批单）' })
  submit(@Param('id') id: string, @CurrentUser() user: UserContext) {
    return this.flow.submit(toId(id), user);
  }

  @Post(':id/sign')
  @Perm('order:sign')
  @ApiOperation({ summary: '订单签约（生成合同、设备置为在租）' })
  async sign(@Param('id') id: string, @Body() dto: SignOrderDto, @CurrentUser() user: UserContext) {
    const result = await this.flow.sign(toId(id), dto, user);
    await this.audit.log({ module: 'order', action: 'SIGN', targetType: 'so_order', targetId: id, after: result, operator: user });
    return result;
  }

  @Post(':id/cancel')
  @Perm('order:cancel')
  @ApiOperation({ summary: '取消订单（终止在途审批，释放设备）' })
  async cancel(@Param('id') id: string, @Body() dto: CancelDto, @CurrentUser() user: UserContext) {
    const result = await this.flow.cancel(toId(id), dto.reason, user);
    await this.audit.log({ module: 'order', action: 'CANCEL', targetType: 'so_order', targetId: id, after: { reason: dto.reason }, operator: user });
    return result;
  }

  @Post(':id/close')
  @Perm('order:close')
  @ApiOperation({ summary: '关闭订单（应收结清、押金退清后 SETTLING → CLOSED）' })
  async close(@Param('id') id: string, @CurrentUser() user: UserContext) {
    const result = await this.lifecycle.close(toId(id), user);
    await this.audit.log({ module: 'order', action: 'CLOSE', targetType: 'so_order', targetId: id, after: result, operator: user });
    return result;
  }

  @Get(':id/changes')
  @Perm('order:list')
  @ApiOperation({ summary: '订单变更单列表（含增派设备/服务前后快照）' })
  changes(@Param('id') id: string, @CurrentUser() user: UserContext) {
    return this.flow.listChanges(toId(id), user);
  }

  @Post(':id/change')
  @Perm('order:change')
  @ApiOperation({ summary: '订单变更（增派/减派设备、增减服务，生成变更单走审批；总额由系统重算）' })
  async change(@Param('id') id: string, @Body() dto: ChangeOrderDto, @CurrentUser() user: UserContext) {
    const result = await this.flow.change(toId(id), dto, user);
    await this.audit.log({
      module: 'order.change', action: 'CREATE', targetType: 'so_order_change', targetId: result.changeId,
      after: { orderId: id, code: result.code, changeType: dto.changeType }, operator: user,
    });
    return result;
  }

  @Post('changes/:id/cancel')
  @Perm('order:change')
  @ApiOperation({ summary: '撤回审批中的变更单' })
  cancelChange(@Param('id') id: string, @Body() dto: ReasonDto, @CurrentUser() user: UserContext) {
    return this.flow.cancelChange(toId(id), dto.reason, user);
  }

  @Post(':id/acceptances')
  @Perm('order:acceptance')
  @ApiOperation({ summary: '进退场验收（发起验收流程）' })
  accept(@Param('id') id: string, @Body() dto: AcceptOrderDto, @CurrentUser() user: UserContext) {
    return this.flow.accept(toId(id), dto, user);
  }

  @Get(':id/timeline')
  @Perm('order:list')
  @ApiOperation({ summary: '订单时间线（仅本订单的单据与记录）' })
  timeline(@Param('id') id: string, @CurrentUser() user: UserContext) {
    return this.lifecycle.timeline(toId(id), user);
  }

  @Get(':id/export')
  @Perm('order:export')
  @ApiOperation({ summary: '导出订单明细 CSV（含设备行与附加服务）' })
  async export(@Param('id') id: string, @CurrentUser() user: UserContext, @Res() res: Response) {
    const detail = await this.service.detail(toId(id), user) as Record<string, unknown>;
    const orderCode = String(detail.code ?? 'ORDER');
    const cell = (v: unknown) => {
      const s = v === null || v === undefined ? '' : String(v);
      // 防公式注入：以 = + - @ 开头的单元格前置单引号；含逗号/引号/换行时加引号
      const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
      return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };
    const rows: string[] = ['设备编码,设备名称,开始日期,结束日期,租金类型,单价,状态'];
    for (const item of detail.items as Array<Record<string, unknown>>) {
      rows.push([item.equipmentCode, item.equipmentName, String(item.start_date ?? '').slice(0, 10), String(item.end_date ?? '').slice(0, 10), item.rent_type, item.unit_price, item.status].map(cell).join(','));
    }
    rows.push('', '附加服务,计价方式,单价,数量,金额');
    for (const addon of detail.addons as Array<Record<string, unknown>>) {
      rows.push([addon.name, addon.price_type, addon.unit_price, addon.quantity, addon.amount].map(cell).join(','));
    }
    const csv = `\ufeff${rows.join('\n')}`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="order-${orderCode}.csv"`);
    res.send(csv);
  }

  @Get(':id/deposits')
  @Perm('order:list')
  @ApiOperation({ summary: '订单押金流水' })
  deposits(@Param('id') id: string, @CurrentUser() user: UserContext) {
    return this.service.deposits(toId(id), user);
  }

  @Get(':id/allow-actions')
  @Perm('order:list')
  @ApiOperation({ summary: '当前订单可执行动作（前端按钮显隐依据）' })
  actions(@Param('id') id: string, @CurrentUser() user: UserContext) {
    return this.service.allowActions(toId(id), user);
  }
}

@Module({
  imports: [MetricsModule],
  controllers: [OrderController],
  providers: [OrderService, OrderFlowService, OrderLifecycleService, OrderStateHook, ComplianceService, CreditService, CreditScheduler],
  exports: [OrderService, OrderFlowService, OrderLifecycleService, ComplianceService, CreditService],
})
export class OrderModule {
  constructor(
    private readonly hooks: HookRegistry,
    private readonly hook: OrderStateHook,
  ) {}

  onModuleInit() {
    this.hooks.register(this.hook);
  }
}

export { BizException };
