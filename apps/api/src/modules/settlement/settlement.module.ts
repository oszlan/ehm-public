import { Body, Controller, Get, Module, OnModuleInit, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { SettlementService } from './settlement.service';
import { FinanceService } from './finance.service';
import { DepositService } from './deposit.service';
import { InvoiceService } from './invoice.service';
import { SettlementAdjustHook } from './settlement-adjust.hook';
import { HookRegistry } from '../engine/hook.registry';
import { PageQueryDto } from '../../common/dto/page.dto';
import { Perm } from '../../common/decorators/auth.decorators';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { UserContext } from '../../common/auth/user-context';
import { AuditService } from '../../common/audit/audit.service';
import { toId, toDate } from '../../common/utils/id';
import { OrderModule } from '../order/order.controller';
// DTO 必须运行时导入，否则 ValidationPipe 拿不到 metatype 而跳过校验
import { PeriodDto, AdjustDto, WriteoffDto, ReceiptDto, DepositDto, RefundDto, OffsetDto, InvoiceDto, RedDto } from './settlement.dto';

class ReasonDto {
  @IsString() @IsNotEmpty() @MaxLength(500) reason!: string;
}

class IssueInvoiceDto {
  @IsString() @IsNotEmpty() @MaxLength(64) invoiceNo!: string;
  @IsString() @MaxLength(20) @IsOptional() invoiceDate?: string;
  @IsString() @MaxLength(32) @IsOptional() fileId?: string;
}

/** 结算周期 → [开始日, 结束日 23:59:59 北京时间] */
function periodRange(dto: PeriodDto): [Date, Date] {
  const start = toDate(dto.periodStart, '结算开始日期')!;
  const end = toDate(dto.periodEnd, '结算结束日期')!;
  return [start, new Date(`${dto.periodEnd}T23:59:59+08:00`)];
}

@ApiTags('结算与财务')
@Controller('settlements')
export class SettlementController {
  constructor(
    private readonly service: SettlementService,
    private readonly finance: FinanceService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @Perm('settlement:list')
  @ApiOperation({ summary: '结算单列表' })
  list(@Query() query: PageQueryDto, @CurrentUser() user: UserContext) {
    return this.service.list(query, user);
  }

  @Post('preview')
  @Perm('settlement:preview')
  @ApiOperation({ summary: '系统预演算（不落库，财务复核前先看数）' })
  preview(@Body() dto: PeriodDto, @CurrentUser() user: UserContext) {
    const [start, end] = periodRange(dto);
    return this.service.preview(toId(dto.orderId), start, end, user);
  }

  @Post()
  @Perm('settlement:create')
  @ApiOperation({ summary: '生成结算单（含逐条明细；周期不得与已有结算单重叠）' })
  async create(@Body() dto: PeriodDto, @CurrentUser() user: UserContext) {
    const [start, end] = periodRange(dto);
    const r = await this.service.create(toId(dto.orderId), start, end, user);
    await this.audit.log({ module: 'settlement', action: 'CREATE', targetType: 'st_settlement', targetId: r.settlementId, after: { code: r.code, total: r.result.totalAmount }, operator: user });
    return r;
  }

  @Get('aging')
  @Perm('finance:receivable:list')
  @ApiOperation({ summary: '应收账龄分析（金额为两位小数字符串）' })
  aging(@CurrentUser() user: UserContext) {
    return this.finance.aging(user);
  }

  @Get(':id')
  @Perm('settlement:list')
  @ApiOperation({ summary: '结算单详情（明细逐条可审计，含在途调整审批）' })
  detail(@Param('id') id: string, @CurrentUser() user: UserContext) {
    return this.service.detail(toId(id), user);
  }

  @Post(':id/lines/:lineId/adjust')
  @Perm('settlement:adjust')
  @ApiOperation({ summary: '调整明细（单行差额超 5% 或超 5000 元任一满足即发起审批）' })
  async adjust(@Param('id') id: string, @Param('lineId') lineId: string, @Body() dto: AdjustDto, @CurrentUser() user: UserContext) {
    const r = await this.service.adjustLine(toId(id), toId(lineId), dto, user);
    await this.audit.log({ module: 'settlement', action: 'ADJUST', targetType: 'st_settlement_line', targetId: lineId, after: { ...r, reason: dto.reason }, operator: user });
    return r;
  }

  @Post(':id/confirm')
  @Perm('settlement:confirm')
  @ApiOperation({ summary: '财务复核确认（锁定并生成应收；调整人与复核人不得为同一人）' })
  async confirm(@Param('id') id: string, @CurrentUser() user: UserContext) {
    const r = await this.service.confirm(toId(id), user);
    await this.audit.log({ module: 'settlement', action: 'CONFIRM', targetType: 'st_settlement', targetId: id, after: r, operator: user });
    return r;
  }

  @Post(':id/reject')
  @Perm('settlement:confirm')
  @ApiOperation({ summary: '财务复核驳回（作废结算单，需说明原因）' })
  async reject(@Param('id') id: string, @Body() dto: ReasonDto, @CurrentUser() user: UserContext) {
    const r = await this.service.reject(toId(id), dto.reason, user);
    await this.audit.log({ module: 'settlement', action: 'REJECT', targetType: 'st_settlement', targetId: id, after: { reason: dto.reason }, operator: user });
    return r;
  }
}

@ApiTags('结算与财务')
@Controller('finance')
export class FinanceFlowController {
  constructor(
    private readonly finance: FinanceService,
    private readonly deposit: DepositService,
    private readonly invoice: InvoiceService,
    private readonly audit: AuditService,
  ) {}

  @Get('receivables')
  @Perm('finance:receivable:list')
  @ApiOperation({ summary: '应收列表' })
  receivables(@Query() query: PageQueryDto, @CurrentUser() user: UserContext) {
    return this.finance.listReceivables(query, user);
  }

  @Get('receipts')
  @Perm('finance:receipt:list')
  @ApiOperation({ summary: '收款列表' })
  receipts(@Query() query: PageQueryDto, @CurrentUser() user: UserContext) {
    return this.finance.listReceipts(query, user);
  }

  @Post('receipts')
  @Perm('finance:receipt:create')
  @ApiOperation({ summary: '登记收款（同一订单累计不得超过未收金额）' })
  async createReceipt(@Body() dto: ReceiptDto, @CurrentUser() user: UserContext) {
    const row = await this.finance.createReceipt(dto, user);
    await this.audit.log({ module: 'finance.receipt', action: 'CREATE', targetType: 'st_receipt', targetId: row.id, after: { amount: row.amount.toFixed(2) }, operator: user });
    return row;
  }

  @Post('receipts/:id/confirm')
  @Perm('finance:receipt:confirm')
  @ApiOperation({ summary: '收款复核通过（确认后才可核销应收）' })
  async confirmReceipt(@Param('id') id: string, @CurrentUser() user: UserContext) {
    const row = await this.finance.confirmReceipt(toId(id), user);
    await this.audit.log({ module: 'finance.receipt', action: 'CONFIRM', targetType: 'st_receipt', targetId: id, after: { status: row.status }, operator: user });
    return row;
  }

  @Post('receipts/:id/reject')
  @Perm('finance:receipt:confirm')
  @ApiOperation({ summary: '收款复核驳回（需说明原因）' })
  async rejectReceipt(@Param('id') id: string, @Body() dto: ReasonDto, @CurrentUser() user: UserContext) {
    const row = await this.finance.rejectReceipt(toId(id), dto.reason, user);
    await this.audit.log({ module: 'finance.receipt', action: 'REJECT', targetType: 'st_receipt', targetId: id, after: { reason: dto.reason }, operator: user });
    return row;
  }

  @Post('receipts/:id/writeoff')
  @Perm('finance:writeoff')
  @ApiOperation({ summary: '收款核销（指定应收或按账龄 FIFO；行锁防并发）' })
  async writeoff(@Param('id') id: string, @Body() dto: WriteoffDto, @CurrentUser() user: UserContext) {
    const r = await this.finance.writeoff(toId(id), dto.receivableId ? toId(dto.receivableId) : null, dto.amount ?? null, user);
    await this.audit.log({ module: 'finance.writeoff', action: 'WRITEOFF', targetType: 'st_receipt', targetId: id, after: r, operator: user });
    return r;
  }

  @Post('writeoffs/:id/reverse')
  @Perm('finance:writeoff:reverse')
  @ApiOperation({ summary: '反核销（红冲）：回退一条已生效核销，需填原因并留前后值审计' })
  async reverseWriteoff(@Param('id') id: string, @Body() dto: ReasonDto, @CurrentUser() user: UserContext) {
    const r = await this.finance.reverseWriteoff(toId(id), dto.reason, user);
    await this.audit.log({ module: 'finance.writeoff', action: 'REVERSE', targetType: 'st_writeoff', targetId: id, after: r, operator: user });
    return r;
  }

  @Get('deposits')
  @Perm('finance:deposit:list')
  @ApiOperation({ summary: '押金流水（含可用余额）' })
  deposits(@Query() query: PageQueryDto, @CurrentUser() user: UserContext) {
    return this.deposit.listDeposits(query, user);
  }

  @Post('deposits')
  @Perm('finance:deposit:create')
  @ApiOperation({ summary: '登记押金（随订单，走收款审批）' })
  async createDeposit(@Body() dto: DepositDto, @CurrentUser() user: UserContext) {
    const r = await this.deposit.createDeposit(dto, user);
    await this.audit.log({ module: 'finance.deposit', action: 'CREATE', targetType: 'st_deposit', targetId: r.depositId, after: { code: r.code }, operator: user });
    return r;
  }

  @Post('deposits/:id/submit')
  @Perm('finance:deposit:create')
  @ApiOperation({ summary: '为已登记但未发起审批的押金单补发收款审批' })
  async submitDeposit(@Param('id') id: string, @CurrentUser() user: UserContext) {
    const r = await this.deposit.submitReceipt(toId(id), user);
    await this.audit.log({ module: 'finance.deposit', action: 'SUBMIT', targetType: 'st_deposit', targetId: id, after: r, operator: user });
    return r;
  }

  @Post('deposits/:id/refund')
  @Perm('finance:deposit:refund')
  @ApiOperation({ summary: '押金退款（校验可退余额与退场验收，走退款审批）' })
  async refund(@Param('id') id: string, @Body() dto: RefundDto, @CurrentUser() user: UserContext) {
    const r = await this.deposit.refundDeposit(toId(id), dto, user);
    await this.audit.log({ module: 'finance.deposit', action: 'REFUND', targetType: 'st_deposit', targetId: r.depositId, after: { reason: dto.reason }, operator: user });
    return r;
  }

  @Post('deposits/:id/offset')
  @Perm('finance:deposit:offset')
  @ApiOperation({ summary: '押金抵扣应收（仅抵扣未收余额，余额保留）' })
  async offset(@Param('id') id: string, @Body() dto: OffsetDto, @CurrentUser() user: UserContext) {
    const r = await this.deposit.offsetDeposit(toId(id), toId(dto.receivableId), user);
    await this.audit.log({ module: 'finance.deposit', action: 'OFFSET', targetType: 'st_deposit', targetId: id, after: r, operator: user });
    return r;
  }

  @Get('invoices')
  @Perm('finance:invoice:list')
  @ApiOperation({ summary: '发票列表' })
  invoices(@Query() query: PageQueryDto, @CurrentUser() user: UserContext) {
    return this.invoice.listInvoices(query, user);
  }

  @Post('invoices')
  @Perm('finance:invoice:create')
  @ApiOperation({ summary: '开票申请（价税分离，金额不超过可开票余额）' })
  async createInvoice(@Body() dto: InvoiceDto, @CurrentUser() user: UserContext) {
    const row = await this.invoice.createInvoice(dto, user);
    await this.audit.log({ module: 'finance.invoice', action: 'CREATE', targetType: 'st_invoice', targetId: row.id, after: { code: row.code, amount: row.amount.toFixed(2) }, operator: user });
    return row;
  }

  @Post('invoices/:id/issue')
  @Perm('finance:invoice:issue')
  @ApiOperation({ summary: '发票开具回填（申请单转为已开具）' })
  async issueInvoice(@Param('id') id: string, @Body() dto: IssueInvoiceDto, @CurrentUser() user: UserContext) {
    const row = await this.invoice.issueInvoice(toId(id), { ...dto, fileId: dto.fileId }, user);
    await this.audit.log({ module: 'finance.invoice', action: 'ISSUE', targetType: 'st_invoice', targetId: id, after: { invoiceNo: row.invoice_no }, operator: user });
    return row;
  }

  @Post('invoices/:id/red')
  @Perm('finance:invoice:red')
  @ApiOperation({ summary: '发票红冲（生成负数红票，原票置为已红冲）' })
  async red(@Param('id') id: string, @Body() dto: RedDto, @CurrentUser() user: UserContext) {
    const r = await this.invoice.redInvoice(toId(id), dto.reason, user);
    await this.audit.log({ module: 'finance.invoice', action: 'RED', targetType: 'st_invoice', targetId: r.invoiceId, after: r, operator: user });
    return r;
  }
}

@Module({
  imports: [OrderModule],
  controllers: [SettlementController, FinanceFlowController],
  providers: [SettlementService, FinanceService, DepositService, InvoiceService, SettlementAdjustHook],
  exports: [SettlementService, FinanceService, DepositService, InvoiceService],
})
export class SettlementModule implements OnModuleInit {
  constructor(
    private readonly hooks: HookRegistry,
    private readonly hook: SettlementAdjustHook,
  ) {}

  onModuleInit() {
    this.hooks.register(this.hook);
  }
}
