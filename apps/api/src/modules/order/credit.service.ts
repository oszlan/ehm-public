import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.module';
import { ConfigService } from '../../common/config/config.service';
import { computeExposure, normalizeSettleMode, requiresCredit, settleModeLabel, suggestSettleMode, type ExposureResult, type SettleMode } from '@equiphare/shared';
import { BizException } from '../../common/errors/biz.exception';
import { ErrorCode } from '../../common/errors/error-codes';

/** 未结束订单（计入在途预估的状态） */
const OPEN_ORDER_STATES = ['SUBMITTED', 'APPROVING', 'APPROVED', 'SIGNED', 'RENTING', 'RETURNING'];
/** 未结清应收状态 */
const OPEN_RECEIVABLE_STATES = ['UNPAID', 'PARTIAL'];

/**
 * D-002 授信敞口单一出口：下单 / 开票 / 特批三处统一调用本服务取数并判定，
 * 业务规则全部落在 shared 纯函数 computeExposure，本类只负责取数、审计与阻断。
 */
@Injectable()
export class CreditService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async evaluate(customerId: bigint, proposedAmount: string | number) {
    const customer = await this.prisma.crm_customer.findFirst({ where: { id: customerId, is_deleted: 0 } });
    if (!customer) throw BizException.notFound('客户不存在');

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const [receivables, orders, receipts] = await Promise.all([
      this.prisma.st_receivable.findMany({
        where: { customer_id: customerId, is_deleted: 0, status: { in: OPEN_RECEIVABLE_STATES } },
        select: { amount: true, received_amount: true, due_date: true },
      }),
      this.prisma.so_order.findMany({
        where: { customer_id: customerId, is_deleted: 0, status: { in: OPEN_ORDER_STATES } },
        select: { total_amount: true },
      }),
      this.prisma.st_receipt.findMany({
        where: { customer_id: customerId, is_deleted: 0, status: 'CONFIRMED' },
        select: { amount: true },
      }),
    ]);

    let receivable = new Prisma.Decimal(0);
    let overdueDays = 0;
    for (const r of receivables) {
      receivable = receivable.plus(r.amount.minus(r.received_amount));
      if (r.due_date && r.due_date < today) {
        const d = Math.max(0, Math.floor((today.getTime() - r.due_date.getTime()) / 86_400_000));
        if (d > overdueDays) overdueDays = d;
      }
    }
    const pipeline = orders.reduce((acc, o) => acc.plus(o.total_amount), new Prisma.Decimal(0));
    const advance = receipts.reduce((acc, r) => acc.plus(r.amount), new Prisma.Decimal(0));

    const pipelineFactor = await this.config.getNumber('credit.pipeline_factor');
    const warnRatio = await this.config.getNumber('credit.warn_ratio');

    const result: ExposureResult = computeExposure({
      status: customer.credit_status,
      creditLimit: customer.credit_limit.toFixed(2),
      receivableBalance: receivable.toFixed(2),
      pipelineEstimate: pipeline.toFixed(2),
      advanceReceipts: advance.toFixed(2),
      proposedAmount: String(proposedAmount),
      overdueDays,
      locked: Boolean(customer.credit_locked),
      pipelineFactor,
      warnRatio,
    });

    return {
      result,
      customer,
      receivable: receivable.toFixed(2),
      pipeline: pipeline.toFixed(2),
      advance: advance.toFixed(2),
      overdueDays,
    };
  }

  /**
   * 下单阻断（D-370 按结算方式分流）：
   * - 赊销（CREDIT）：未授信 / 敞口超额 / 冻结全部阻断，敞口含本单金额；
   * - 预付 / 现结（PREPAY / CASH）：不占授信额度，只拦“已冻结”客户；
   * - 未指定结算方式时按客户授信现状推断（已授信→赊销，否则→预付），与前端建议一致。
   */
  async assertOrderCredit(
    customerId: bigint,
    proposedAmount: string | number,
    settleModeInput?: string | null,
  ): Promise<ExposureResult & { settleMode: SettleMode }> {
    const { result, customer } = await this.evaluate(customerId, proposedAmount);
    const settleMode = settleModeInput
      ? normalizeSettleMode(settleModeInput)
      : suggestSettleMode(customer.credit_status, customer.credit_limit);
    const mode = await this.config.getString('credit.mode');
    // OFF：关闭授信门禁（仅限内部受控演练）；WARN：超限额降级为预警，未授信/冻结仍阻断。
    if (mode === 'OFF') return { ...result, blocked: false, warn: true, settleMode };

    if (!requiresCredit(settleMode)) {
      // 冻结客户（人工冻结或逾期 > 90 天）无论何种结算方式都不得开新单（P1-5）
      if (result.code === 13042) throw new BizException(ErrorCode.CREDIT_FROZEN, result.reason);
      const label = settleModeLabel(settleMode);
      const note =
        result.code === 13041
          ? `本单按${label}结算，不占用授信额度（客户当前敞口已超额度，若改为赊销需先回款）`
          : `本单按${label}结算，不占用授信额度，可正常下单`;
      return {
        ...result,
        blocked: false,
        warn: result.warn,
        code: null,
        reason: note,
        settleMode,
      };
    }

    if (result.blocked) {
      if (mode === 'WARN' && result.code === 13041) return { ...result, blocked: false, warn: true, settleMode };
      const code =
        result.code === 13040
          ? ErrorCode.CREDIT_NONE
          : result.code === 13041
            ? ErrorCode.CREDIT_LIMIT_EXCEEDED
            : ErrorCode.CREDIT_FROZEN;
      throw new BizException(code, result.reason);
    }
    return { ...result, settleMode };
  }
}
