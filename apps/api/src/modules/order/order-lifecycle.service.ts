import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.module';
import { ScopeService } from '../../common/security/scope.service';
import { BizException } from '../../common/errors/biz.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { UserContext } from '../../common/auth/user-context';
import { fromDate } from '../../common/utils/id';
import { StatusObject } from '@equiphare/shared';
import { StatusGuardService } from '../../common/dict/status-guard.service';

type Tx = Prisma.TransactionClient;

/** 订单生命周期尾部：时间线、关闭、自动进入结算 */
@Injectable()
export class OrderLifecycleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly guard: StatusGuardService,
  ) {}

/** 订单时间线：只取本订单的单据（验收单按 ref_id 收口，避免混入其他订单） */
async timeline(orderId: bigint, user: UserContext) {
  const order = await this.scope.assertOrder(user, orderId);
  const [acceptances, changes, serviceRequests, worklogs] = await Promise.all([
    this.prisma.so_acceptance.findMany({ where: { order_id: orderId }, orderBy: { id: 'desc' } }),
    this.prisma.so_order_change.findMany({ where: { order_id: orderId, is_deleted: 0 }, orderBy: { id: 'desc' } }),
    this.prisma.ex_service_request.findMany({ where: { order_id: orderId, is_deleted: 0 }, orderBy: { id: 'desc' }, take: 20 }),
    this.prisma.ex_worklog.findMany({ where: { order_id: orderId, is_deleted: 0 }, orderBy: { id: 'desc' }, take: 20 }),
  ]);
  const acceptanceIds = acceptances.map((a) => a.id);
  const bills = await this.prisma.biz_bill.findMany({
    where: { is_deleted: 0, OR: [{ ref_type: 'ORDER', ref_id: orderId }, { ref_type: 'ORDER_CHANGE', ref_id: { in: changes.map((c) => c.id) } }, ...(acceptanceIds.length ? [{ ref_type: 'ACCEPTANCE', ref_id: { in: acceptanceIds } }] : [])] },
    orderBy: { id: 'desc' },
    take: 50,
  });
  const events = [
    ...bills.map((b) => ({ type: 'BILL', at: b.created_at, title: `${b.type_code} ${b.state}`, ref: b.code })),
    ...acceptances.map((a) => ({ type: 'ACCEPTANCE', at: a.accept_at, title: `${a.accept_type === 'IN' ? '进场' : '退场'}验收 ${a.result}`, ref: a.id.toString() })),
    ...changes.map((c) => ({ type: 'CHANGE', at: c.created_at, title: `变更 ${c.change_type} ${c.status}`, ref: c.code })),
    ...serviceRequests.map((s) => ({ type: 'SERVICE', at: s.created_at, title: `服务请求 ${s.request_type} ${s.status}`, ref: s.code })),
    ...worklogs.map((w) => ({ type: 'WORKLOG', at: w.created_at, title: `工时 ${fromDate(w.biz_date)} ${w.hours ?? ''}h`, ref: w.id.toString() })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());
  return { orderId: orderId.toString(), status: order.status, events };
}

/** 关闭订单：应收全部结清、押金全部退清/抵清、无在途结算单后，SETTLING → CLOSED */
async close(orderId: bigint, user: UserContext) {
  const order = await this.scope.assertOrder(user, orderId);
  this.guard.assertTransition(StatusObject.ORDER, order.status, 'CLOSED', {
    targetType: 'ORDER',
    targetId: orderId,
    user,
    action: 'ORDER_CLOSE',
  });
  return this.prisma.$transaction(async (tx) => {
    await assertClosable(tx, orderId);
    const row = await tx.so_order.update({ where: { id: orderId }, data: { status: 'CLOSED', updated_by: BigInt(user.userId) } });
    return { orderId: orderId.toString(), status: row.status };
  });
}

/** 应收结清后的自动关闭尝试（收款核销、押金清退后调用）：不满足条件时静默跳过 */
async tryAutoClose(tx: Tx, orderId: bigint | null) {
  if (!orderId) return;
  const order = await tx.so_order.findFirst({ where: { id: orderId, status: 'SETTLING', is_deleted: 0 } });
  if (!order) return;
  try {
    await assertClosable(tx, orderId);
    await tx.so_order.update({ where: { id: orderId }, data: { status: 'CLOSED', remark: `${order.remark ?? ''}\n[系统] 应收与押金已全部结清，自动关闭`.trim() } });
    await closeLinkedContract(tx, orderId, '订单应收与押金全部结清，合同归档终止');
  } catch {
    // 尚有未结事项，等待人工或后续动作
  }
}
}


/** 订单结清关闭后，同步把关联合同置为已终止归档：避免订单已 CLOSED、合同仍停在已签署/履约中 */
export async function closeLinkedContract(tx: Tx, orderId: bigint | null, remark: string) {
  if (!orderId) return;
  await tx.ct_contract.updateMany({
    where: { order_id: orderId, is_deleted: 0, status: { in: ['DRAFT', 'SIGNED', 'PERFORMING'] } },
    data: { status: 'TERMINATED', remark: remark.slice(0, 500), updated_by: null },
  });
}

export async function assertClosable(tx: Tx, orderId: bigint) {
  const openReceivables = await tx.st_receivable.count({ where: { order_id: orderId, is_deleted: 0, status: { notIn: ['WRITTEN_OFF', 'VOID'] } } });
  if (openReceivables) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, `尚有 ${openReceivables} 笔应收未结清，不能关闭订单`);
  const deposits = await tx.st_deposit.findMany({ where: { order_id: orderId, direction: 'IN', is_deleted: 0 } });
  const pendingDeposit = deposits.filter((d) => d.status !== 'REFUNDED' && d.status !== 'OFFSET' && new Prisma.Decimal(d.used_amount).lessThan(d.amount));
  if (pendingDeposit.length) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, `尚有押金余额未退还或抵扣：${pendingDeposit.map((d) => d.code).join('、')}`);
  const openSettlements = await tx.st_settlement.count({ where: { order_id: orderId, is_deleted: 0, status: { notIn: ['CONFIRMED', 'VOID'] } } });
  if (openSettlements) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, `尚有 ${openSettlements} 张结算单未确认，不能关闭订单`);
  const activeItems = await tx.so_order_equipment.count({ where: { order_id: orderId, is_deleted: 0, status: { in: ['RESERVED', 'RENTING', 'RETURNING'] } } });
  if (activeItems) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '尚有设备未完成退场验收，不能关闭订单');
}

/** 终止订单相关的在途单据：订单提交单、变更单及其审批流 */
export async function terminateOrderBills(tx: Tx, orderId: bigint, reason: string, user: UserContext) {
  const bills = await tx.biz_bill.findMany({ where: { is_deleted: 0, state: { in: ['SUBMITTED', 'APPROVING'] }, OR: [{ ref_type: 'ORDER', ref_id: orderId }, { ref_type: 'ORDER_CHANGE', ref_id: { in: (await tx.so_order_change.findMany({ where: { order_id: orderId }, select: { id: true } })).map((c) => c.id) } }] } });
  for (const bill of bills) {
    await tx.wf_task.updateMany({ where: { bill_id: bill.id, status: 'PENDING' }, data: { status: 'CANCELLED', comment: `订单已取消：${reason}`, done_at: new Date() } });
    if (bill.current_instance_id) {
      await tx.wf_instance.update({ where: { id: bill.current_instance_id }, data: { status: 'TERMINATED', end_at: new Date(), current_nodes: [] as Prisma.InputJsonValue } });
      await tx.wf_operation_log.create({ data: { instance_id: bill.current_instance_id, bill_id: bill.id, operator_id: BigInt(user.userId), operator_name: user.name, action: 'TERMINATE', comment: `订单已取消：${reason}`.slice(0, 1000) } });
    }
    await tx.biz_bill.update({ where: { id: bill.id }, data: { state: 'CLOSED', finished_at: new Date(), remark: `${bill.remark ?? ''}\n订单已取消自动终止`.trim(), updated_by: BigInt(user.userId) } });
  }
  await tx.so_order_change.updateMany({ where: { order_id: orderId, status: { in: ['DRAFT', 'APPROVING'] } }, data: { status: 'CANCELLED', reason: `订单已取消：${reason}`.slice(0, 500) } });
}
