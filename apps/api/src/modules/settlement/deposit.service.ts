import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.module';
import { ScopeService } from '../../common/security/scope.service';
import { NumberService } from '../../common/number/number.service';
import { InstanceService } from '../engine/instance.service';
import { OrderLifecycleService } from '../order/order-lifecycle.service';
import { BizException } from '../../common/errors/biz.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { UserContext } from '../../common/auth/user-context';
import { pageResult, type PageQueryDto } from '../../common/dto/page.dto';
import { toDecimalString } from '../../common/dto/validators';
import { lockRow } from './finance-locks';
import type { DepositDto, RefundDto } from './settlement.dto';

type Tx = Prisma.TransactionClient;

/** 押金：登记 / 退款 / 抵扣（余额 = 金额 − 已退 − 已抵扣） */
@Injectable()
export class DepositService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly number: NumberService,
    private readonly instance: InstanceService,
    private readonly lifecycle: OrderLifecycleService,
  ) {}

// ---------------- 押金 ----------------
async listDeposits(query: PageQueryDto, user: UserContext) {
  const where: Prisma.st_depositWhereInput = { is_deleted: 0, ...(await this.scope.where(user, {})) };
  const [total, rows] = await Promise.all([
    this.prisma.st_deposit.count({ where }),
    this.prisma.st_deposit.findMany({ where, orderBy: { id: 'desc' }, skip: query.skip, take: query.pageSize }),
  ]);
  // 台账需要客户名与订单号，避免前端二次查询（押金单只存 id）
  const [customers, orders, sources] = await Promise.all([
    rows.length ? this.prisma.crm_customer.findMany({ where: { id: { in: [...new Set(rows.map((d) => d.customer_id))] } }, select: { id: true, name: true } }) : [],
    rows.length ? this.prisma.so_order.findMany({ where: { id: { in: [...new Set(rows.map((d) => d.order_id))] } }, select: { id: true, code: true } }) : [],
    rows.some((d) => d.source_id)
      ? this.prisma.st_deposit.findMany({ where: { id: { in: rows.map((d) => d.source_id).filter((v): v is bigint => !!v) } }, select: { id: true, code: true } })
      : [],
  ]);
  return pageResult(
    rows.map((d) => ({
      ...d,
      available: this.available(d).toFixed(2),
      customer_name: customers.find((c) => c.id === d.customer_id)?.name ?? null,
      order_code: orders.find((o) => o.id === d.order_id)?.code ?? null,
      source_code: sources.find((s) => s.id === d.source_id)?.code ?? null,
    })),
    total,
    query,
  );
}

/** 押金可用余额 = 金额 − 已退/已抵扣 − 在途退款 */
private available(dep: { id: bigint; amount: Prisma.Decimal; used_amount: Prisma.Decimal; status: string }): Prisma.Decimal {
  return new Prisma.Decimal(dep.amount).minus(dep.used_amount);
}

async createDeposit(dto: DepositDto, user: UserContext) {
  const orderId = BigInt(dto.orderId);
  const order = await this.scope.assertOrder(user, orderId);
  const amount = new Prisma.Decimal(toDecimalString(dto.amount, '押金金额'));
  if (amount.lessThanOrEqualTo(0)) throw BizException.param('押金金额必须大于 0');
  if (!order.customer_id) throw BizException.param('订单缺少客户，不能登记押金');
  if (order.deposit_amount.lessThanOrEqualTo(0)) throw BizException.param('当前合同未约定押金，不能登记押金收款');
  const code = await this.number.next('DEPOSIT');
  const deposit = await this.prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM so_order WHERE id = ${orderId} FOR UPDATE`;
    const occupied = await tx.st_deposit.aggregate({
      // 未挂审批单的押金单（签约自动生成）同样占用合同押金额度，否则可重复登记造成超额
      where: { order_id: orderId, direction: 'IN', is_deleted: 0, status: { in: ['PENDING', 'APPROVING', 'RECEIVED'] } },
      _sum: { amount: true },
    });
    const total = new Prisma.Decimal(occupied._sum.amount ?? 0).plus(amount);
    if (total.greaterThan(order.deposit_amount)) {
      throw BizException.param(`押金累计 ${total.toFixed(2)} 超过合同约定 ${order.deposit_amount.toFixed(2)}`);
    }
    return tx.st_deposit.create({
      data: {
        code,
        order_id: orderId,
        customer_id: order.customer_id,
        direction: 'IN',
        amount,
        pay_method: dto.payMethod ?? 'TRANSFER',
        pay_at: dto.payAt ? new Date(dto.payAt.replace(' ', 'T') + (dto.payAt.length === 10 ? '' : '+08:00')) : null,
        status: 'PENDING',
        org_id: order.org_id,
        remark: dto.remark,
        created_by: BigInt(user.userId),
      },
    });
  });
  try {
    const bill = await this.instance.createBill(
      {
        typeCode: 'DEPOSIT_RECEIPT',
        refType: 'DEPOSIT',
        refId: deposit.id.toString(),
        customerId: order.customer_id.toString(),
        orgId: order.org_id.toString(),
        title: `押金收款：${order.code}`,
        amount: amount.toFixed(2),
        formData: { orderCode: order.code, amount: amount.toFixed(2) },
      },
      user,
    );
    await this.prisma.st_deposit.update({ where: { id: deposit.id }, data: { bill_id: BigInt(bill.billId) } });
    return { depositId: deposit.id.toString(), code, bill };
  } catch (e) {
    // 审批单创建失败时作废押金单：软删+置驳回，避免硬删失败留下无审批单的孤儿单据
    await this.prisma.st_deposit
      .update({ where: { id: deposit.id }, data: { status: 'REJECTED', is_deleted: 1, remark: `审批单创建失败：${(e as Error)?.message ?? '未知原因'}`.slice(0, 500) } })
      .catch(() => undefined);
    throw e;
  }
}

/** 为已登记但未挂审批单的押金单补发收款审批（签约自动生成的押金单即属此类）；幂等 */
async submitReceipt(id: bigint, user: UserContext) {
  const dep = await this.prisma.st_deposit.findFirst({ where: { id, is_deleted: 0 } });
  if (!dep) throw BizException.notFound('押金单不存在');
  await this.scope.assertFinanceRow(user, dep, '押金单');
  if (dep.direction !== 'IN') throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '退款单不能发起收款审批');
  if (dep.status === 'RECEIVED') throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '该押金已收妥，无需重复发起');
  if (!['PENDING', 'APPROVING'].includes(dep.status)) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, `押金单状态 ${dep.status} 不能发起收款审批`);
  if (dep.bill_id) return { depositId: dep.id.toString(), billId: dep.bill_id.toString(), duplicated: true };
  const order = await this.prisma.so_order.findFirst({ where: { id: dep.order_id }, select: { code: true, customer_id: true, org_id: true } });
  const bill = await this.instance.createBill(
    {
      typeCode: 'DEPOSIT_RECEIPT',
      refType: 'DEPOSIT',
      refId: dep.id.toString(),
      customerId: (dep.customer_id ?? order?.customer_id)?.toString(),
      orgId: dep.org_id.toString(),
      title: `押金收款：${order?.code ?? dep.order_id.toString()}`,
      amount: dep.amount.toFixed(2),
      formData: { orderCode: order?.code ?? '', amount: dep.amount.toFixed(2) },
    },
    user,
  );
  await this.prisma.st_deposit.update({ where: { id: dep.id }, data: { bill_id: BigInt(bill.billId) } });
  return { depositId: dep.id.toString(), bill };
}

/** 押金退款：校验可退余额、退场验收完成、无在途退款；退款单通过 source_id 关联原押金单 */
async refundDeposit(id: bigint, dto: RefundDto, user: UserContext) {
  const dep = await this.prisma.st_deposit.findFirst({ where: { id, is_deleted: 0, direction: 'IN' } });
  if (!dep) throw BizException.notFound('押金单不存在');
  await this.scope.assertFinanceRow(user, dep, '押金单');
  if (dep.status !== 'RECEIVED') throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '押金未收妥或已退清');
  await this.assertExited(dep.order_id);
  await this.assertNoOpenReceivable(dep.order_id);
  const [order, customer] = await Promise.all([
    dep.order_id ? this.prisma.so_order.findUnique({ where: { id: dep.order_id }, select: { code: true } }) : null,
    dep.customer_id ? this.prisma.crm_customer.findUnique({ where: { id: dep.customer_id }, select: { name: true } }) : null,
  ]);
  const refundCode = await this.number.next('DEPOSIT');
  const amountInput = dto.amount;
  const refund = await this.prisma.$transaction(async (tx) => {
    const lockedDep = await lockRow(tx, 'st_deposit', id);
    if (lockedDep.status !== 'RECEIVED') throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '押金状态已变化，请刷新后重试');
    const pending = await tx.st_deposit.aggregate({ where: { source_id: id, direction: 'OUT', status: { in: ['PENDING', 'APPROVING'] } }, _sum: { amount: true } });
    const available = this.available(lockedDep).minus(pending._sum.amount ?? 0);
    if (available.lessThanOrEqualTo(0)) throw new BizException(ErrorCode.DEPOSIT_BALANCE_NOT_ENOUGH, '该押金单没有可退余额或已有在途退款');
    const amount = amountInput !== undefined ? new Prisma.Decimal(toDecimalString(amountInput, '退款金额')) : available;
    if (amount.lessThanOrEqualTo(0)) throw BizException.param('退款金额必须大于 0');
    if (amount.greaterThan(available)) throw new BizException(ErrorCode.DEPOSIT_BALANCE_NOT_ENOUGH, `退款金额超过可退余额 ${available.toFixed(2)}`);
    return tx.st_deposit.create({
      data: {
        code: refundCode,
        order_id: lockedDep.order_id,
        customer_id: lockedDep.customer_id,
        direction: 'OUT',
        amount,
        pay_method: dto.payMethod ?? 'TRANSFER',
        refund_account: dto.refundAccount,
        source_id: lockedDep.id,
        status: 'PENDING',
        org_id: lockedDep.org_id,
        remark: dto.remark,
        created_by: BigInt(user.userId),
      },
    });
  });
  const amount = refund.amount;
  try {
    const bill = await this.instance.createBill(
      {
        typeCode: 'DEPOSIT_REFUND',
        refType: 'DEPOSIT',
        refId: refund.id.toString(),
        customerId: dep.customer_id.toString(),
        orgId: dep.org_id.toString(),
        title: `押金退款：${customer?.name ?? '客户'} ${order?.code ?? dep.order_id.toString()}（原押金 ${dep.code}）`,
        amount: amount.toFixed(2),
        formData: { orderId: dep.order_id.toString(), originalDeposit: dep.code, amount: amount.toFixed(2), reason: dto.reason },
      },
      user,
    );
    await this.prisma.st_deposit.update({ where: { id: refund.id }, data: { bill_id: BigInt(bill.billId) } });
    return { depositId: refund.id.toString(), bill };
  } catch (e) {
    await this.prisma.st_deposit.delete({ where: { id: refund.id } }).catch(() => undefined);
    throw e;
  }
}

/** Q-004：先验收 → 扣款 → 退余额：订单设备必须全部完成退场验收且无在途验收 */
private async assertExited(orderId: bigint) {
  const items = await this.prisma.so_order_equipment.findMany({ where: { order_id: orderId, is_deleted: 0 }, select: { id: true, status: true } });
  const active = items.filter((i) => i.status !== 'RETURNED');
  if (active.length) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, `尚有 ${active.length} 台设备未完成退场验收，押金不能退还`);
  const pending = await this.prisma.so_acceptance.count({ where: { order_id: orderId, accept_type: 'OUT', bill: { state: { in: ['SUBMITTED', 'APPROVING'] } } } });
  if (pending) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '尚有未完成的退场验收单，押金不能退还');
}

/** 退款前必须先完成租金/赔偿等应收结清或押金抵扣，防止押金退完后形成难以追收的欠款。 */
private async assertNoOpenReceivable(orderId: bigint) {
  const rows = await this.prisma.st_receivable.findMany({
    where: { order_id: orderId, is_deleted: 0, status: { notIn: ['WRITTEN_OFF', 'VOID'] } },
    select: { amount: true, received_amount: true, code: true },
  });
  const open = rows.filter((r) => r.amount.minus(r.received_amount).greaterThan(0));
  if (open.length) {
    throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, `订单仍有 ${open.length} 笔未结清应收（如 ${open[0].code}），请先收款或使用押金抵扣后再退款`);
  }
}

/** 押金抵扣应收：只抵扣未收余额，部分抵扣保留剩余押金，核销口径与收款核销一致 */
async offsetDeposit(id: bigint, receivableId: bigint, user: UserContext) {
  const dep = await this.prisma.st_deposit.findFirst({ where: { id, is_deleted: 0, direction: 'IN' } });
  if (!dep) throw BizException.notFound('押金单不存在');
  await this.scope.assertFinanceRow(user, dep, '押金单');
  if (dep.status !== 'RECEIVED') throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '押金未收妥或已退清');
  const rec = await this.prisma.st_receivable.findFirst({ where: { id: receivableId, is_deleted: 0 } });
  if (!rec) throw BizException.notFound('应收单不存在');
  await this.scope.assertFinanceRow(user, rec, '应收单');
  if (rec.customer_id !== dep.customer_id) throw BizException.param('押金与应收单客户不一致，禁止抵扣');
  return this.prisma.$transaction(async (tx) => {
    const lockedDep = await lockRow(tx, 'st_deposit', id);
    const lockedRec = await lockRow(tx, 'st_receivable', receivableId);
    const pendingRefund = await tx.st_deposit.aggregate({ where: { source_id: id, direction: 'OUT', status: { in: ['PENDING', 'APPROVING'] } }, _sum: { amount: true } });
    const available = this.available(lockedDep).minus(pendingRefund._sum.amount ?? 0);
    const open = new Prisma.Decimal(lockedRec.amount).minus(lockedRec.received_amount);
    if (open.lessThanOrEqualTo(0)) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '该应收单已结清，无需抵扣');
    if (available.lessThanOrEqualTo(0)) throw new BizException(ErrorCode.DEPOSIT_BALANCE_NOT_ENOUGH, '押金没有可抵扣余额');
    const take = available.lessThan(open) ? available : open;
    const receipt = await tx.st_receipt.create({
      data: {
        code: await this.number.nextTx(tx, 'RECEIPT'),
        customer_id: lockedDep.customer_id,
        order_id: lockedDep.order_id,
        amount: take,
        pay_method: 'DEPOSIT_OFFSET',
        pay_at: new Date(),
        status: 'CONFIRMED',
        org_id: lockedDep.org_id,
        remark: `押金抵扣生成 ${lockedDep.code}`,
        created_by: BigInt(user.userId),
      },
    });
    await tx.st_writeoff.create({ data: { receivable_id: receivableId, receipt_id: receipt.id, amount: take, writeoff_at: new Date(), operator_id: BigInt(user.userId), remark: `押金抵扣 ${lockedDep.code}` } });
    const received = new Prisma.Decimal(lockedRec.received_amount).plus(take);
    await tx.st_receivable.update({ where: { id: receivableId }, data: { received_amount: received, status: received.greaterThanOrEqualTo(lockedRec.amount) ? 'WRITTEN_OFF' : 'PARTIAL' } });
    // 押金抵扣不是现金回款：应收已通过核销结清，但不得增加订单现金回款额；资金报表按 pay_method 排除。
    const used = new Prisma.Decimal(lockedDep.used_amount).plus(take);
    await tx.st_deposit.update({
      where: { id },
      data: { used_amount: used, status: used.greaterThanOrEqualTo(lockedDep.amount) ? 'OFFSET' : 'RECEIVED', remark: `抵扣应收 ${lockedRec.code}`.slice(0, 500) },
    });
    await tx.so_order.update({ where: { id: lockedDep.order_id }, data: { deposit_received: { decrement: take } } });
    if (lockedRec.order_id) await this.lifecycle.tryAutoClose(tx, lockedRec.order_id);
    return { depositId: id.toString(), receivableId: receivableId.toString(), amount: take.toFixed(2), remainingDeposit: this.available({ ...lockedDep, used_amount: used }).toFixed(2) };
  });
}
}
