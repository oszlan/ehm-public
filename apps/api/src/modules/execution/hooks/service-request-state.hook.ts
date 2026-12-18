import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { BillLifecycleContext, HookContext, HookHandler, HookResult } from '../../engine/hook.registry';

/**
 * 报修单据状态回写（docs/06 执行域）：报修走完审批即视为“受理”，维修单状态必须与单据同步，
 * 否则设备详情、报修列表上永远是“已提交”，运营无法判断哪些报修已通过判定。
 */
@Injectable()
export class ServiceRequestStateHook implements HookHandler {
  readonly code = 'SERVICE_REQUEST_STATE';

  async execute(ctx: HookContext, tx: Prisma.TransactionClient): Promise<HookResult> {
    if (ctx.typeCode !== 'REPAIR_REQUEST' && ctx.typeCode !== 'PARTS_APPLY') return {};
    const req = await tx.ex_service_request.findFirst({ where: { bill_id: ctx.billId, is_deleted: 0 } });
    if (!req) return {};
    if (req.status !== 'SUBMITTED') return {};
    await tx.ex_service_request.update({
      where: { id: req.id },
      data: { status: 'PROCESSING', accepted_by: ctx.operatorId, accepted_at: new Date() },
    });
    return {};
  }

  /** 单据驳回/撤回 → 报修单退回可再提交，避免“单据已驳回、报修仍显示处理中”。 */
  async onBillLifecycle(ctx: BillLifecycleContext, tx: Prisma.TransactionClient): Promise<void> {
    if (ctx.typeCode !== 'REPAIR_REQUEST' && ctx.typeCode !== 'PARTS_APPLY') return;
    await tx.ex_service_request.updateMany({
      where: { bill_id: ctx.billId },
      data: { status: ctx.action === 'WITHDRAW' ? 'SUBMITTED' : 'REJECTED' },
    });
  }
}
