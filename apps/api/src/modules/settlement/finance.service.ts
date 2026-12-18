import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.module';
import { ScopeService } from '../../common/security/scope.service';
import { NumberService } from '../../common/number/number.service';
import { InstanceService } from '../engine/instance.service';
import { BizException } from '../../common/errors/biz.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { UserContext } from '../../common/auth/user-context';
import { pageResult, type PageQueryDto } from '../../common/dto/page.dto';
import { toDecimalString } from '../../common/dto/validators';
import { DEFAULT_TAX_RATE, orderClauseOptions } from '../../common/clauses';
import { statusLabel } from '../../common/dict/status-labels';
import { OrderLifecycleService } from '../order/order-lifecycle.service';
import { lockRow } from './finance-locks';
import { assertDistinctActor } from '../../common/security/sod';
import { AuditService } from '../../common/audit/audit.service';
import { StatusGuardService } from '../../common/dict/status-guard.service';
import { StatusObject } from '@equiphare/shared';
import type { ReceiptDto, DepositDto, RefundDto, InvoiceDto } from './settlement.dto';

type Tx = Prisma.TransactionClient;

/** 收款核销 / 应收账龄 / 押金 / 发票 */
@Injectable()
export class FinanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly number: NumberService,
    private readonly instance: InstanceService,
    private readonly lifecycle: OrderLifecycleService,
    private readonly audit: AuditService,
    private readonly guard: StatusGuardService,
  ) {}

  // ---------------- 收款与核销 ----------------
  async listReceipts(query: PageQueryDto, user: UserContext) {
    const where: Prisma.st_receiptWhereInput = { is_deleted: 0, ...(await this.scope.where(user, {})) };
    const [total, rows] = await Promise.all([
      this.prisma.st_receipt.count({ where }),
      this.prisma.st_receipt.findMany({ where, orderBy: { id: 'desc' }, skip: query.skip, take: query.pageSize }),
    ]);
    const customerIds = [...new Set(rows.map((r) => r.customer_id))];
    const customers = customerIds.length
      ? await this.prisma.crm_customer.findMany({ where: { id: { in: customerIds } }, select: { id: true, name: true } })
      : [];
    const customerName = new Map(customers.map((c) => [c.id, c.name]));
    return pageResult(rows.map((r) => ({ ...r, customerName: customerName.get(r.customer_id) ?? null })), total, query);
  }

  /**
   * 订单可登记收款余额 = 订单总额 − 已核销金额 − 已登记未核销的收款余额。
   * 传入 db 时在事务内计算（调用方必须已锁定订单行），保证并发登记不超收。
   */
  private async openReceiptBalance(
    orderId: bigint,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
    lockedOrder?: { total_amount: unknown; received_amount: unknown },
  ): Promise<Prisma.Decimal> {
    const order = lockedOrder ?? (await db.so_order.findUniqueOrThrow({ where: { id: orderId } }));
    const receipts = await db.st_receipt.findMany({ where: { order_id: orderId, is_deleted: 0, status: { in: ['PENDING', 'CONFIRMED'] } }, select: { id: true, amount: true } });
    if (!receipts.length) return new Prisma.Decimal(order.total_amount as never).minus(order.received_amount as never);
    const used = await db.st_writeoff.aggregate({ where: { receipt_id: { in: receipts.map((r) => r.id) }, status: 'ACTIVE' }, _sum: { amount: true } });
    const registered = receipts.reduce((a, r) => a.plus(r.amount), new Prisma.Decimal(0));
    const unallocated = registered.minus(used._sum.amount ?? 0);
    return new Prisma.Decimal(order.total_amount as never).minus(order.received_amount as never).minus(unallocated);
  }

  async createReceipt(dto: ReceiptDto, user: UserContext) {
    const customerId = BigInt(dto.customerId);
    const amount = new Prisma.Decimal(toDecimalString(dto.amount, '收款金额'));
    if (amount.lessThanOrEqualTo(0)) throw BizException.param('收款金额必须大于 0');
    const customer = await this.prisma.crm_customer.findFirst({ where: { id: customerId, is_deleted: 0 } });
    if (!customer) throw BizException.notFound('客户不存在');
    await this.scope.assertCustomer(user, customerId);
    if (user.type !== 'CUSTOMER') await this.scope.assertOrg(user, customer.org_id);
    let orderId: bigint | null = null;
    if (dto.orderId) {
      orderId = BigInt(dto.orderId);
      const order = await this.scope.assertOrder(user, orderId);
      if (order.customer_id !== customerId) throw BizException.param('收款订单与客户不一致');
    }
    const clientRequestId = dto.clientRequestId?.trim() || null;
    if (clientRequestId) {
      const replay = await this.prisma.st_receipt.findUnique({ where: { client_request_id: clientRequestId } });
      if (replay) return replay;
    }
    const code = await this.number.next('RECEIPT');
    try {
      return await this.prisma.$transaction(async (tx) => {
        // 锁订单/客户行后再算余额：并发登记串行执行，避免两笔收款同时通过超额校验（评审 P1-1）。
        if (orderId) {
          const rows = await tx.$queryRawUnsafe<Array<Record<string, unknown>>>(
            'SELECT id, total_amount, received_amount FROM so_order WHERE id = ? FOR UPDATE',
            orderId,
          );
          if (!rows.length) throw BizException.notFound('订单不存在');
          const open = await this.openReceiptBalance(orderId, tx, rows[0] as { total_amount: unknown; received_amount: unknown });
          if (amount.greaterThan(open)) {
            throw new BizException(ErrorCode.RECEIPT_BALANCE_NOT_ENOUGH, `收款金额超过订单未收金额 ${open.toFixed(2)}，超额请走预收款流程`);
          }
        } else {
          await tx.$queryRawUnsafe('SELECT id FROM crm_customer WHERE id = ? FOR UPDATE', customerId);
        }
        return tx.st_receipt.create({
          data: {
            code,
            customer_id: customerId,
            order_id: orderId,
            amount,
            pay_method: dto.payMethod ?? 'TRANSFER',
            pay_at: dto.payAt ? new Date(dto.payAt.replace(' ', 'T') + (dto.payAt.length === 10 ? '' : '+08:00')) : new Date(),
            voucher_file_id: dto.voucherFileId ? BigInt(dto.voucherFileId) : null,
            // 收款必须经财务核对银行流水/凭证后确认；待确认单不能核销应收。
            status: 'PENDING',
            client_request_id: clientRequestId,
            org_id: customer.org_id,
            remark: dto.remark,
            created_by: BigInt(user.userId),
          },
        });
      });
    } catch (e) {
      // 幂等键唯一冲突：说明同一请求已被另一次重试落库，返回原单而不是 500。
      if (clientRequestId && (e as { code?: string })?.code === 'P2002') {
        const replay = await this.prisma.st_receipt.findUnique({ where: { client_request_id: clientRequestId } });
        if (replay) return replay;
      }
      throw e;
    }
  }

  /** 财务确认收款：只有 PENDING 可确认，确认后才允许核销。 */
  async confirmReceipt(receiptId: bigint, user: UserContext) {
    const receipt = await this.prisma.st_receipt.findFirst({ where: { id: receiptId, is_deleted: 0 } });
    if (!receipt) throw BizException.notFound('收款单不存在');
    await this.scope.assertFinanceRow(user, { customer_id: receipt.customer_id, org_id: receipt.org_id }, '收款单');
    return this.prisma.$transaction(async (tx) => {
      const locked = await lockRow(tx, 'st_receipt', receiptId);
      this.guard.assertTransition(StatusObject.RECEIPT, locked.status, 'CONFIRMED', { targetType: 'st_receipt', targetId: receiptId, user, action: 'RECEIPT_CONFIRM' });
      // 职责分离：收款登记人与复核人不能为同一人（SOD_ENFORCE 控制，生产默认开启）
      assertDistinctActor(locked.created_by, user.userId, '收款登记人与复核人不能为同一人，请由其他有权人员复核');
      return tx.st_receipt.update({
        where: { id: receiptId },
        data: { status: 'CONFIRMED', confirmed_by: BigInt(user.userId), confirmed_at: new Date(), reject_reason: null, updated_by: BigInt(user.userId) },
      });
    });
  }

  /** 财务驳回收款：驳回单不参与订单收款占用和核销，客户可修正凭证后重新登记。 */
  async rejectReceipt(receiptId: bigint, reason: string, user: UserContext) {
    const receipt = await this.prisma.st_receipt.findFirst({ where: { id: receiptId, is_deleted: 0 } });
    if (!receipt) throw BizException.notFound('收款单不存在');
    await this.scope.assertFinanceRow(user, { customer_id: receipt.customer_id, org_id: receipt.org_id }, '收款单');
    return this.prisma.$transaction(async (tx) => {
      const locked = await lockRow(tx, 'st_receipt', receiptId);
      this.guard.assertTransition(StatusObject.RECEIPT, locked.status, 'REJECTED', { targetType: 'st_receipt', targetId: receiptId, user, action: 'RECEIPT_REJECT' });
      return tx.st_receipt.update({
        where: { id: receiptId },
        data: { status: 'REJECTED', reject_reason: reason, updated_by: BigInt(user.userId) },
      });
    });
  }

  /** 按账龄 FIFO 自动核销，也可指定应收单；收款单与应收单均加行锁，杜绝并发重复核销 */
  async writeoff(receiptId: bigint, receivableId: bigint | null, amount: string | null, user: UserContext) {
    const receipt = await this.prisma.st_receipt.findFirst({ where: { id: receiptId, is_deleted: 0 } });
    if (!receipt) throw BizException.notFound('收款单不存在');
    await this.scope.assertFinanceRow(user, { customer_id: receipt.customer_id, org_id: receipt.org_id }, '收款单');
    return this.prisma.$transaction(async (tx) => {
      const lockedReceipt = await lockRow(tx, 'st_receipt', receiptId);
      if (lockedReceipt.status !== 'CONFIRMED') throw BizException.param('收款单尚未复核确认，不能核销');
      const used = await tx.st_writeoff.aggregate({ where: { receipt_id: receiptId, status: 'ACTIVE' }, _sum: { amount: true } });
      let remain = new Prisma.Decimal(lockedReceipt.amount).minus(used._sum.amount ?? 0);
      if (remain.lessThanOrEqualTo(0)) throw new BizException(ErrorCode.RECEIPT_BALANCE_NOT_ENOUGH, '该收款单已核销完毕');
      const targets = receivableId
        ? await tx.st_receivable.findMany({ where: { id: receivableId, is_deleted: 0, status: { notIn: ['WRITTEN_OFF', 'VOID'] } } })
        : await tx.st_receivable.findMany({ where: { customer_id: lockedReceipt.customer_id, is_deleted: 0, status: { notIn: ['WRITTEN_OFF', 'VOID'] } }, orderBy: { due_date: 'asc' } });
      if (!targets.length) throw new BizException(ErrorCode.NOT_FOUND, '没有可核销的应收单');
      for (const target of targets) {
        if (target.customer_id !== lockedReceipt.customer_id) throw BizException.param('收款单与应收单客户不一致，禁止核销');
        await this.scope.assertFinanceRow(user, { customer_id: target.customer_id, org_id: target.org_id }, '应收单');
        if (target.org_id !== lockedReceipt.org_id) throw BizException.param('收款单与应收单组织不一致，禁止核销');
      }
      if (amount !== null && amount !== undefined && amount !== '') {
        const requested = new Prisma.Decimal(toDecimalString(amount, '核销金额'));
        if (requested.lessThanOrEqualTo(0)) throw BizException.param('核销金额必须大于 0');
        if (requested.lessThan(remain)) remain = requested;
        else if (requested.greaterThan(remain)) throw new BizException(ErrorCode.WRITEOFF_EXCEED, `核销金额超过收款单可用余额 ${remain.toFixed(2)}`);
      }
      const lockedOrders = new Set<bigint>();
      const created: Array<{ receivableId: string; amount: string }> = [];
      for (const r of targets) {
        if (remain.lessThanOrEqualTo(0)) break;
        const current = await lockRow(tx, 'st_receivable', r.id);
        const open = new Prisma.Decimal(current.amount).minus(current.received_amount);
        if (open.lessThanOrEqualTo(0)) continue;
        let take = remain;
        if (take.greaterThan(open)) take = open;
        if (current.order_id && !lockedOrders.has(current.order_id)) {
          await tx.$queryRaw`SELECT id FROM so_order WHERE id = ${current.order_id} FOR UPDATE`;
          lockedOrders.add(current.order_id);
        }
        await tx.st_writeoff.create({ data: { receivable_id: r.id, receipt_id: receiptId, amount: take, writeoff_at: new Date(), operator_id: BigInt(user.userId) } });
        const received = new Prisma.Decimal(current.received_amount).plus(take);
        const nextReceivableStatus = received.greaterThanOrEqualTo(current.amount) ? 'WRITTEN_OFF' : 'PARTIAL';
        this.guard.assertTransition(StatusObject.RECEIVABLE, current.status, nextReceivableStatus, { targetType: 'st_receivable', targetId: r.id, user, action: 'RECEIVABLE_WRITEOFF' });
        await tx.st_receivable.update({ where: { id: r.id }, data: { received_amount: received, status: nextReceivableStatus } });
        if (current.order_id) {
          await tx.so_order.update({ where: { id: current.order_id }, data: { received_amount: { increment: take } } });
          await this.lifecycle.tryAutoClose(tx, current.order_id);
        }
        created.push({ receivableId: r.id.toString(), amount: take.toFixed(2) });
        remain = remain.minus(take);
      }
      if (!created.length) throw new BizException(ErrorCode.WRITEOFF_EXCEED, '指定金额小于最小可核销余额或应收已结清');
      return { receiptId: receiptId.toString(), writeoffs: created, remain: remain.toFixed(2) };
    });
  }

  /** 反核销（红冲）：冲销一条已生效核销，回退应收与订单已收金额；必须填原因并留前后值审计 */
  async reverseWriteoff(writeoffId: bigint, reason: string, user: UserContext) {
    const trimmed = reason?.trim();
    if (!trimmed) throw BizException.param('红冲原因必填');
    const wo = await this.prisma.st_writeoff.findFirst({ where: { id: writeoffId } });
    if (!wo) throw BizException.notFound('核销记录不存在');
    if (wo.status === 'REVERSED') throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '该核销记录已反核销，不能重复红冲');
    const receipt = await this.prisma.st_receipt.findUniqueOrThrow({ where: { id: wo.receipt_id } });
    await this.scope.assertFinanceRow(user, { customer_id: receipt.customer_id, org_id: receipt.org_id }, '收款单');
    return this.prisma.$transaction(async (tx) => {
      await lockRow(tx, 'st_receipt', wo.receipt_id);
      const lockedReceivable = await lockRow(tx, 'st_receivable', wo.receivable_id);
      const amount = new Prisma.Decimal(wo.amount);
      const before = {
        receivableReceived: new Prisma.Decimal(lockedReceivable.received_amount).toFixed(2),
        receivableStatus: lockedReceivable.status,
      };
      const received = new Prisma.Decimal(lockedReceivable.received_amount).minus(amount);
      if (received.lessThan(0)) throw new BizException(ErrorCode.WRITEOFF_EXCEED, '回退后应收已收金额为负，数据异常');
      // UNPAID 为历史别名，归一化为 UNRECEIVED
      const nextStatus = received.lessThanOrEqualTo(0) ? 'UNRECEIVED' : 'PARTIAL';
      this.guard.assertTransition(StatusObject.RECEIVABLE, lockedReceivable.status, nextStatus, { targetType: 'st_receivable', targetId: wo.receivable_id, user, action: 'RECEIVABLE_REVERSE' });
      await tx.st_receivable.update({ where: { id: wo.receivable_id }, data: { received_amount: received, status: nextStatus } });
      if (lockedReceivable.order_id) {
        await tx.so_order.update({ where: { id: lockedReceivable.order_id }, data: { received_amount: { decrement: amount } } });
      }
      await tx.st_writeoff.update({
        where: { id: writeoffId },
        data: { status: 'REVERSED', reversed_by: BigInt(user.userId), reversed_at: new Date(), reverse_reason: trimmed.slice(0, 500) },
      });
      await this.audit.log({
        module: 'FINANCE',
        action: 'WRITEOFF_REVERSE',
        targetType: 'WRITEOFF',
        targetId: writeoffId,
        before,
        after: { receivableReceived: received.toFixed(2), receivableStatus: nextStatus, amount: amount.toFixed(2), reason: trimmed },
        operator: user,
      });
      return { writeoffId: writeoffId.toString(), status: 'REVERSED', receivableId: wo.receivable_id.toString(), rollbackAmount: amount.toFixed(2) };
    });
  }

  async listReceivables(query: PageQueryDto, user: UserContext) {
    const where: Prisma.st_receivableWhereInput = { is_deleted: 0, ...(await this.scope.where(user, {})) };
    if (query.status) where.status = query.status;
    const [total, rows] = await Promise.all([
      this.prisma.st_receivable.count({ where }),
      this.prisma.st_receivable.findMany({ where, orderBy: { due_date: 'asc' }, skip: query.skip, take: query.pageSize }),
    ]);
    const customerIds = [...new Set(rows.map((r) => r.customer_id))];
    const orderIds = [...new Set(rows.map((r) => r.order_id).filter((v): v is bigint => !!v))];
    const [customers, orders] = await Promise.all([
      customerIds.length ? this.prisma.crm_customer.findMany({ where: { id: { in: customerIds } }, select: { id: true, name: true } }) : [],
      orderIds.length ? this.prisma.so_order.findMany({ where: { id: { in: orderIds } }, select: { id: true, code: true } }) : [],
    ]);
    const withNames = rows.map((r) => ({
      ...r,
      customerName: customers.find((c) => c.id === r.customer_id)?.name ?? null,
      orderCode: orders.find((o) => o.id === r.order_id)?.code ?? null,
    }));
    return pageResult(withNames, total, query);
  }

  /** 账龄分析：未收金额按逾期天数分桶，金额用 Decimal 累加并以字符串返回 */
  async aging(user: UserContext) {
    const scopeWhere = await this.scope.where(user, {});
    const rows = await this.prisma.st_receivable.findMany({ where: { is_deleted: 0, status: { notIn: ['WRITTEN_OFF', 'VOID'] }, ...scopeWhere } });
    const buckets: Record<string, Prisma.Decimal> = { notDue: new Prisma.Decimal(0), d0_30: new Prisma.Decimal(0), d31_60: new Prisma.Decimal(0), d61_90: new Prisma.Decimal(0), d90_plus: new Prisma.Decimal(0) };
    const today = Date.now();
    let total = new Prisma.Decimal(0);
    for (const r of rows) {
      const open = new Prisma.Decimal(r.amount).minus(r.received_amount);
      if (open.lessThanOrEqualTo(0)) continue;
      const overdue = Math.floor((today - new Date(r.due_date ?? today).getTime()) / 86400000);
      const key = overdue <= 0 ? 'notDue' : overdue <= 30 ? 'd0_30' : overdue <= 60 ? 'd31_60' : overdue <= 90 ? 'd61_90' : 'd90_plus';
      buckets[key] = buckets[key].plus(open);
      total = total.plus(open);
    }
    const out = Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, v.toFixed(2)])) as Record<string, string>;
    return { ...out, total: total.toFixed(2) };
  }

}
