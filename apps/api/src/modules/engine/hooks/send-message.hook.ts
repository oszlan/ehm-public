import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { HookContext, HookHandler, HookResult } from '../hook.registry';

/** 站内信钩子：给发起人与归属人推送审批结果（失败不阻断，由 biz_hook_log 记录） */
@Injectable()
export class SendMessageHook implements HookHandler {
  readonly code = 'SEND_MESSAGE';

  async execute(ctx: HookContext, tx: Prisma.TransactionClient): Promise<HookResult> {
    const bill = await tx.biz_bill.findUnique({ where: { id: ctx.billId } });
    if (!bill) return {};
    const receivers: Array<{ type: string; id: bigint }> = [{ type: bill.initiator_type === 'CUSTOMER' ? 'CUSTOMER' : 'INTERNAL', id: bill.initiator_id }];
    if (bill.owner_user_id && bill.owner_user_id !== bill.initiator_id) {
      receivers.push({ type: 'INTERNAL', id: bill.owner_user_id });
    }
    for (const r of receivers) {
      await tx.sys_message.create({
        data: {
          receiver_type: r.type,
          receiver_id: r.id,
          title: `单据已通过：${bill.code}`,
          content: `${bill.title} 已完成审批。`,
          biz_type: 'BILL',
          biz_id: bill.id,
          channel: 'INNER',
        },
      });
    }
    return { data: { receivers: receivers.length } };
  }
}
