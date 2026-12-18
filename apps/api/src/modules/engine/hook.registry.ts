import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

export interface HookContext {
  billId: bigint;
  typeCode: string;
  refType: string;
  refId: bigint | null;
  customerId: bigint | null;
  orgId: bigint;
  formData: Record<string, unknown>;
  operatorId: bigint;
  operatorName: string;
}

export interface HookResult {
  /** 是否产生了执行型副作用（决定单据是否进入 EXECUTING） */
  executing?: boolean;
  data?: unknown;
}

export interface BillLifecycleContext extends HookContext {
  action: 'REJECT' | 'WITHDRAW' | 'TERMINATE';
  comment?: string;
}

export interface HookHandler {
  code: string;
  execute(ctx: HookContext, tx: Prisma.TransactionClient): Promise<HookResult>;
  /** 审批终态驳回、发起人撤回或管理员终止时的业务补偿回调。 */
  onBillLifecycle?(ctx: BillLifecycleContext, tx: Prisma.TransactionClient): Promise<void>;
}

/**
 * 钩子注册表（docs/03 第 10 章）：业务模块在启动时注册，引擎在审批通过后按顺序调用。
 * 幂等：biz_hook_log 唯一键 (bill_id, hook_code)，已成功则跳过。
 */
@Injectable()
export class HookRegistry {
  private readonly logger = new Logger('Hook');
  private readonly handlers = new Map<string, HookHandler>();

  register(handler: HookHandler) {
    if (this.handlers.has(handler.code)) {
      this.logger.warn(`钩子重复注册，后者覆盖：${handler.code}`);
    }
    this.handlers.set(handler.code, handler);
  }

  get(code: string): HookHandler | undefined {
    return this.handlers.get(code);
  }

  /**
   * 单据进入驳回/撤回/终止终态时通知所有业务钩子。
   * 与审批通过钩子不同：这些动作没有配置在 biz_bill_type.hooks 中，因此按处理器广播，
   * 由各模块根据 typeCode/refType 自行决定是否处理；单个业务异常必须回滚整个审批事务。
   */
  async dispatchLifecycle(ctx: BillLifecycleContext, tx: Prisma.TransactionClient): Promise<void> {
    for (const handler of this.handlers.values()) {
      if (!handler.onBillLifecycle) continue;
      try {
        await handler.onBillLifecycle(ctx, tx);
      } catch (e) {
        this.logger.error(`业务终态回调失败：${handler.code} bill=${ctx.billId}`, (e as Error).stack);
        throw e;
      }
    }
  }

  codes(): string[] {
    return [...this.handlers.keys()].sort();
  }
}
