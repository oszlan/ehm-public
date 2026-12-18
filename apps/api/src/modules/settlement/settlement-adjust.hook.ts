import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { BillLifecycleContext, HookContext, HookHandler, HookResult } from '../engine/hook.registry';
import { SettlementService } from './settlement.service';

/** 结算调整审批通过：清除对应明细的待审批标记（审批驳回时在复核确认前自动撤销该调整） */
@Injectable()
export class SettlementAdjustHook implements HookHandler {
  readonly code = 'SETTLEMENT_ADJUST_APPROVE';

  constructor(private readonly settlement: SettlementService) {}

  async execute(ctx: HookContext, tx: Prisma.TransactionClient): Promise<HookResult> {
    if (ctx.typeCode !== 'SETTLEMENT_ADJUST' || !ctx.refId) return {};
    const lineId = String(ctx.formData?.lineId ?? '');
    if (!/^\d+$/.test(lineId)) return {};
    await this.settlement.approveAdjust(tx, ctx.refId, BigInt(lineId));
    return { data: { settlementId: ctx.refId.toString(), lineId, approved: true } };
  }

  async onBillLifecycle(ctx: BillLifecycleContext, tx: Prisma.TransactionClient): Promise<void> {
    if (ctx.typeCode !== 'SETTLEMENT_ADJUST' || !ctx.refId) return;
    if (ctx.action !== 'REJECT' && ctx.action !== 'WITHDRAW') return;
    const lineId = String(ctx.formData?.lineId ?? '');
    if (!/^\d+$/.test(lineId)) return;
    await this.settlement.rejectAdjust(tx, ctx.refId, BigInt(lineId));
  }
}
