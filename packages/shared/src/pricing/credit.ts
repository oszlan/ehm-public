/**
 * D-002 授信与敞口纯函数（口径裁定书 EHM-CAL-2026-12-16-01，前后端共用）。
 *
 * 规则：
 * - 三态：NONE 未授信（只能预付/现结）、LIMITED 有限额、UNLIMITED 无限额（战略客户，总经批准）。
 * - `credit_limit = 0` 一律按 NONE 处理，不再视为不限制（废掉旧的“0 = 无限赊销”假设）。
 * - 敞口 = 应收余额(ACTIVE) + α × 在途订单预估 − 预收款可用余额；α 默认 0.3。
 * - 敞口 ≥ 80% 额度提示；≥ 100% 阻断；逾期 > 90 天自动冻结新单。
 * - 所有金额 Decimal 运算，两位小数，禁止浮点。
 */
import Decimal from 'decimal.js'
import { D, money, round2 } from '../money'

export type CreditStatus = 'NONE' | 'LIMITED' | 'UNLIMITED'

export interface ExposureInput {
  /** 客户授信三态；空值按 NONE */
  status?: string | null
  /** 授信额度（LIMITED 有效）；0 视同未授信 */
  creditLimit?: string | number | Decimal | null
  /** 应收余额（ACTIVE 未核销部分，含逾期） */
  receivableBalance: string | number | Decimal
  /** 在途订单预估应收（已派机未生成应收的合同单价 × 已租天数，未乘系数前） */
  pipelineEstimate: string | number | Decimal
  /** 预收款/押金可用余额（未核销） */
  advanceReceipts?: string | number | Decimal
  /** 在途订单占额度缓冲系数 α，默认 0.3 */
  pipelineFactor?: number
  /** 额度预警比例，默认 0.8 */
  warnRatio?: number
  /** 本次拟下单预估应收（计入敞口预判） */
  proposedAmount?: string | number | Decimal
  /** 当前最大逾期天数；>90 天视为冻结 */
  overdueDays?: number
  /** 人工冻结标记 */
  locked?: boolean
}

export interface ExposureResult {
  status: CreditStatus
  exposure: string
  /** 占额度比例（百分比，两位小数；UNLIMITED/NONE 为 null） */
  usageRatio: string | null
  remaining: string | null
  blocked: boolean
  warn: boolean
  /** 阻断/提示原因；可直接展示 */
  reason: string
  /** 对应业务错误码（见 RT3 附录 B） */
  code: number | null
}

function normalizeStatus(raw: string | null | undefined, limit: Decimal): CreditStatus {
  const code = String(raw ?? '').trim().toUpperCase()
  if (code === 'UNLIMITED') return 'UNLIMITED'
  if (code === 'LIMITED' && limit.greaterThan(0)) return 'LIMITED'
  return 'NONE'
}

export function computeExposure(input: ExposureInput): ExposureResult {
  const limit = D(input.creditLimit ?? 0)
  const status = normalizeStatus(input.status, limit)
  const receivable = D(input.receivableBalance ?? 0)
  const pipeline = D(input.pipelineEstimate ?? 0)
  const advance = D(input.advanceReceipts ?? 0)
  const proposed = D(input.proposedAmount ?? 0)
  const factor = new Decimal(input.pipelineFactor ?? 0.3)
  const warnRatio = new Decimal(input.warnRatio ?? 0.8)

  const exposure = round2(receivable.plus(pipeline.mul(factor)).minus(advance).plus(proposed))

  // 人工冻结或逾期 >90 天 → 阻断（13042）
  const overdueDays = Number(input.overdueDays ?? 0)
  if (input.locked || overdueDays > 90) {
    return {
      status,
      exposure: money(exposure),
      usageRatio: null,
      remaining: null,
      blocked: true,
      warn: false,
      reason: overdueDays > 90
        ? `客户已逾期 ${overdueDays} 天（>90 天），系统自动冻结新单；解冻需财务与总经理双批并先收不低于 30% 预付款`
        : '客户已被冻结，不能提交新单；请联系后台解除冻结',
      code: 13042,
    }
  }

  if (status === 'NONE') {
    return {
      status,
      exposure: money(exposure),
      usageRatio: null,
      remaining: money(limit),
      blocked: true,
      warn: false,
      reason: '客户未授信（额度为 0 或未授信），只能预付或现结；如需赊销请先申请授信',
      code: 13040,
    }
  }

  if (status === 'UNLIMITED') {
    return {
      status,
      exposure: money(exposure),
      usageRatio: null,
      remaining: null,
      blocked: false,
      warn: false,
      reason: '无限额战略客户（需总经理书面批准与年度复核）',
      code: null,
    }
  }

  // LIMITED
  const remaining = round2(limit.minus(exposure))
  const ratio = limit.greaterThan(0) ? exposure.div(limit) : new Decimal(1)
  const ratioPct = round2(ratio.mul(100))

  if (exposure.greaterThan(limit)) {
    return {
      status,
      exposure: money(exposure),
      usageRatio: ratioPct.toFixed(2),
      remaining: money(remaining),
      blocked: true,
      warn: false,
      reason: `敞口 ${money(exposure)} 已超出授信额度 ${money(limit)}（${ratioPct.toFixed(2)}%），请先回款或走超授信特批`,
      code: 13041,
    }
  }

  const warn = ratio.greaterThanOrEqualTo(warnRatio)
  return {
    status,
    exposure: money(exposure),
    usageRatio: ratioPct.toFixed(2),
    remaining: money(remaining),
    blocked: false,
    warn,
    reason: warn
      ? `额度已用 ${ratioPct.toFixed(2)}%，剩余 ${money(remaining)}，请留意回款节奏`
      : `敞口 ${money(exposure)}，剩余额度 ${money(remaining)}`,
    code: null,
  }
}

/** 风险等级派生（A 优质 / B 正常 / C 关注 / D 风险）；不允许随手改，人工改级需审计。 */
export function deriveRiskLevel(opts: {
  maxOverdueDays: number
  settledAmountY1?: string | number | Decimal
  breachRecord?: boolean
}): 'A' | 'B' | 'C' | 'D' {
  const overdue = Number(opts.maxOverdueDays ?? 0)
  if (opts.breachRecord || overdue > 90) return 'D'
  if (overdue >= 31) return 'C'
  const settled = D(opts.settledAmountY1 ?? 0)
  if (overdue === 0 && settled.greaterThanOrEqualTo(1_000_000)) return 'A'
  return 'B'
}

/** 逾期区间判定（0~30 正常 / 31~60 提醒销售 / 61~90 财务介入 / >90 自动冻结）。 */
export function overdueBand(days: number): 'NORMAL' | 'WATCH' | 'FINANCE' | 'FROZEN' {
  if (days > 90) return 'FROZEN'
  if (days >= 61) return 'FINANCE'
  if (days >= 31) return 'WATCH'
  return 'NORMAL'
}
