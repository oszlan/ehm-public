import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.module';
import { ScopeService } from '../../common/security/scope.service';
import { NumberService } from '../../common/number/number.service';
import { BizException } from '../../common/errors/biz.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { UserContext } from '../../common/auth/user-context';
import { pageResult, type PageQueryDto } from '../../common/dto/page.dto';
import { toDecimalString } from '../../common/dto/validators';
import { DEFAULT_TAX_RATE, orderClauseOptions } from '../../common/clauses';
import type { InvoiceDto } from './settlement.dto';

/** 发票：开票申请 / 可开票余额 / 红冲 */
@Injectable()
export class InvoiceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly number: NumberService,
  ) {}

// ---------------- 发票 ----------------
async listInvoices(query: PageQueryDto, user: UserContext) {
  const where: Prisma.st_invoiceWhereInput = { is_deleted: 0, ...(await this.scope.where(user, { ownerField: null, selfAsOrg: true })) };
  const [total, rows] = await Promise.all([
    this.prisma.st_invoice.count({ where }),
    this.prisma.st_invoice.findMany({ where, orderBy: { id: 'desc' }, skip: query.skip, take: query.pageSize }),
  ]);
  const customerIds = [...new Set(rows.map((r) => r.customer_id))];
  const customers = customerIds.length
    ? await this.prisma.crm_customer.findMany({ where: { id: { in: customerIds } }, select: { id: true, name: true } })
    : [];
  const customerName = new Map(customers.map((c) => [c.id, c.name]));
  return pageResult(rows.map((r) => ({ ...r, customerName: customerName.get(r.customer_id) ?? null })), total, query);
}

/** 可开票余额 = 未作废应收金额 − 已申请/已开票金额（红票为负，自动回冲） */
async invoiceable(customerId: bigint, orderId?: bigint | null): Promise<{ receivable: Prisma.Decimal; invoiced: Prisma.Decimal; available: Prisma.Decimal }> {
  const receivable = await this.prisma.st_receivable.aggregate({ where: { customer_id: customerId, is_deleted: 0, status: { notIn: ['VOID'] }, ...(orderId ? { order_id: orderId } : {}) }, _sum: { amount: true } });
  const invoiced = await this.prisma.st_invoice.aggregate({ where: { customer_id: customerId, is_deleted: 0, status: { notIn: ['FAILED', 'VOID'] }, ...(orderId ? { order_id: orderId } : {}) }, _sum: { amount: true } });
  const r = new Prisma.Decimal(receivable._sum.amount ?? 0);
  const i = new Prisma.Decimal(invoiced._sum.amount ?? 0);
  return { receivable: r, invoiced: i, available: r.minus(i) };
}

async createInvoice(dto: InvoiceDto, user: UserContext) {
  const customerId = BigInt(dto.customerId);
  const customer = await this.prisma.crm_customer.findFirst({ where: { id: customerId, is_deleted: 0 } });
  if (!customer) throw BizException.notFound('客户不存在');
  await this.scope.assertCustomer(user, customerId);
  if (user.type !== 'CUSTOMER') await this.scope.assertOrg(user, customer.org_id);
  let orderId: bigint | null = null;
  if (dto.orderId) {
    orderId = BigInt(dto.orderId);
    const order = await this.scope.assertOrder(user, orderId);
    if (order.customer_id !== customerId) throw BizException.param('发票订单与客户不一致');
  }
  const amount = new Prisma.Decimal(toDecimalString(dto.amount, '开票金额'));
  if (amount.lessThanOrEqualTo(0)) throw BizException.param('开票金额必须大于 0');
  const { available } = await this.invoiceable(customerId, orderId);
  if (amount.greaterThan(available)) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, `开票金额超过可开票余额 ${available.toFixed(2)}（应收未开票部分）`);
  // 税率口径：订单条款快照/合同付款条款 → 系统默认，禁止写死
  let taxRate = DEFAULT_TAX_RATE;
  if (orderId) {
    const snapshot = await this.prisma.so_order_clause_snapshot.findFirst({ where: { order_id: orderId }, orderBy: { version: 'desc' } });
    const clauses = (snapshot?.snapshot as Record<string, unknown> | null)?.clauses ?? [];
    taxRate = (await orderClauseOptions(this.prisma, orderId, clauses)).taxRate;
  }
  const rate = dto.taxRate !== undefined ? new Prisma.Decimal(toDecimalString(dto.taxRate, '税率')).toFixed(4) : new Prisma.Decimal(taxRate).toFixed(4);
  if (new Prisma.Decimal(rate).lessThan(0) || new Prisma.Decimal(rate).greaterThanOrEqualTo(1)) throw BizException.param('税率需在 0~1 之间');
  const tax = amount.minus(amount.dividedBy(new Prisma.Decimal(1).plus(rate))).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  const invoiceDate = dto.invoiceDate ? new Date(`${dto.invoiceDate}T00:00:00+08:00`) : null;
  const issued = Boolean(dto.invoiceNo?.trim() && invoiceDate);
  return this.prisma.st_invoice.create({
    data: {
      code: await this.number.next('INVOICE'),
      customer_id: customerId,
      order_id: orderId,
      settlement_id: dto.settlementId ? BigInt(dto.settlementId) : null,
      invoice_type: dto.invoiceType ?? 'BLUE',
      amount,
      tax_rate: new Prisma.Decimal(rate),
      tax_amount: tax,
      invoice_no: dto.invoiceNo?.trim() || null,
      invoice_date: invoiceDate,
      status: issued ? 'ISSUED' : 'APPLIED',
      apply_by: BigInt(user.userId),
      file_id: dto.fileId ? BigInt(dto.fileId) : null,
      sync_status: 'PENDING',
      org_id: customer.org_id,
      remark: dto.remark,
      created_by: BigInt(user.userId),
    },
  });
}

/** 开票回填：税控/电子发票开具成功后回填发票号码、日期并置为 ISSUED。 */
async issueInvoice(id: bigint, dto: { invoiceNo: string; invoiceDate?: string; fileId?: string }, user: UserContext) {
  const invoice = await this.prisma.st_invoice.findFirst({ where: { id, is_deleted: 0 } });
  if (!invoice) throw BizException.notFound('发票不存在');
  await this.scope.assertFinanceRow(user, invoice, '发票');
  if (invoice.invoice_type !== 'BLUE') throw BizException.param('仅蓝票需要开具回填');
  if (invoice.status === 'ISSUED') return invoice;
  if (!['APPLIED', 'FAILED'].includes(invoice.status)) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, `发票状态 ${invoice.status} 不能开具`);
  const invoiceNo = dto.invoiceNo.trim();
  if (!invoiceNo) throw BizException.param('发票号码不能为空');
  const duplicate = await this.prisma.st_invoice.findFirst({ where: { invoice_no: invoiceNo, id: { not: id }, is_deleted: 0 } });
  if (duplicate) throw new BizException(ErrorCode.DUPLICATE_DATA, '发票号码已存在');
  return this.prisma.st_invoice.update({
    where: { id },
    data: {
      invoice_no: invoiceNo,
      invoice_date: dto.invoiceDate ? new Date(`${dto.invoiceDate}T00:00:00+08:00`) : new Date(),
      file_id: dto.fileId ? BigInt(dto.fileId) : invoice.file_id,
      status: 'ISSUED',
      sync_status: 'SUCCESS',
      updated_by: BigInt(user.userId),
    },
  });
}

/** 红冲：新建负数 RED 发票关联原蓝票，原票状态改为 REVERSED */
async redInvoice(id: bigint, reason: string, user: UserContext) {
  const origin = await this.prisma.st_invoice.findFirst({ where: { id, is_deleted: 0 } });
  if (!origin) throw BizException.notFound('发票不存在');
  await this.scope.assertFinanceRow(user, origin, '发票');
  if (origin.invoice_type !== 'BLUE' || origin.status !== 'ISSUED') throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '仅已开具的蓝票可以红冲');
  if (await this.prisma.st_invoice.count({ where: { red_for_id: id, is_deleted: 0 } })) throw new BizException(ErrorCode.DUPLICATE_DATA, '该发票已红冲');
  return this.prisma.$transaction(async (tx) => {
    const code = await this.number.nextTx(tx, 'INVOICE');
    const red = await tx.st_invoice.create({
      data: {
        code,
        customer_id: origin.customer_id,
        order_id: origin.order_id,
        settlement_id: origin.settlement_id,
        red_for_id: origin.id,
        invoice_type: 'RED',
        amount: origin.amount.negated(),
        tax_rate: origin.tax_rate,
        tax_amount: origin.tax_amount.negated(),
        invoice_date: new Date(),
        status: 'ISSUED',
        apply_by: BigInt(user.userId),
        sync_status: 'PENDING',
        org_id: origin.org_id,
        remark: `红冲 ${origin.code}：${reason}`.slice(0, 500),
        created_by: BigInt(user.userId),
      },
    });
    await tx.st_invoice.update({ where: { id }, data: { status: 'REVERSED', remark: `${origin.remark ?? ''}\n已红冲：${reason}`.trim().slice(0, 500), updated_by: BigInt(user.userId) } });
    return { invoiceId: red.id.toString(), code: red.code, originId: id.toString(), amount: red.amount.toFixed(2) };
  });
}
}
