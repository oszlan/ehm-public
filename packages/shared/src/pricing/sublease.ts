/**
 * D-012 转租双口径毛利纯函数（口径裁定书 EHM-CAL-2026-12-16-01，前后端共用）。
 *
 * 口径：
 * - 净额法 NET（默认，经营分析/单机毛利/绩效考核）：净额 = 收入 − 上游成本；毛利 = 净额 − 直接费用。
 * - 全额法 GROSS（规模统计/营业额/对外报送）：营业额 = 转租收入全额，单列“其中转租”；毛利仍按净额口径，不因切换虚增。
 * - 每个收入/毛利字段必须带 caliber（GROSS/NET），API、报表、导出三处一致；同屏不得混口径不加标注。
 * - 缺上游成本：只出收入、不出毛利，标“成本不完整”，禁止进入考核口径。
 * - 直接费用（运输/进退场/油料）按实际归集到设备行，不分摊；共同成本（管理费/调度费）默认不分摊到单机，
 *   仅订单级展示；`allocateOverhead=true` 时按收入比例分摊。
 * - 关联方转租：`relatedParty=true`，毛利不计入经营考核，报表单列。
 * - 跨期：按天权重把收入与成本分摊到各月，与 D-009 月度切分对齐。
 *
 * 金额一律 Decimal，两位小数字符串传输，禁止浮点。
 */
import Decimal from 'decimal.js'
import { D, money, round2 } from '../money'

export const SubleaseMethod = {
  NET: 'NET',
  GROSS: 'GROSS',
  BOTH: 'BOTH',
} as const
export type SubleaseMethodCode = (typeof SubleaseMethod)[keyof typeof SubleaseMethod]

export const SubleaseCaliber = { NET: 'NET', GROSS: 'GROSS' } as const
export type SubleaseCaliberCode = (typeof SubleaseCaliber)[keyof typeof SubleaseCaliber]

export interface SubleaseInput {
  /** 向客户收取的转租收入（全额口径） */
  revenue: string | number | Decimal
  /** 付给供应商的上游合同成本；缺上游成本时传 null/0 且 costComplete=false */
  upstreamCost: string | number | Decimal | null
  /** 直接费用（运输、进退场、油料，实际发生归集到设备行） */
  directCost?: string | number | Decimal
  /** 共同成本（管理费、调度费），默认不分摊到单机 */
  overheadCost?: string | number | Decimal
  /** 上游成本是否完整归档；false = 成本不完整，不出毛利 */
  costComplete: boolean
  /** 是否关联方转租（集团内），毛利不进经营考核 */
  relatedParty?: boolean
  /** 口径配置：NET（默认）/ GROSS / BOTH */
  method?: SubleaseMethodCode | string | null
  /** 共同成本是否分摊到单机（默认 false，仅订单级展示） */
  allocateOverhead?: boolean
}

export interface SubleaseProfitResult {
  method: SubleaseMethodCode
  /** 本结果对应的口径标记：GROSS 用于营业额列报，NET 用于毛利结论 */
  caliber: SubleaseCaliberCode
  revenue: string
  upstreamCost: string | null
  directCost: string
  overheadAllocated: string
  /** 净额 = 收入 − 上游成本；成本不完整时为 null */
  netAmount: string | null
  /** 毛利；不可出具结论时为 null */
  grossProfit: string | null
  /** 毛利率（百分比两位小数，如 20.00）；不可出具结论时为 null */
  grossMargin: string | null
  costComplete: boolean
  relatedParty: boolean
  /** READY / COST_INCOMPLETE */
  status: 'READY' | 'COST_INCOMPLETE'
  note: string
}

function normalizeMethod(raw: string | null | undefined): SubleaseMethodCode {
  const code = String(raw ?? '').trim().toUpperCase()
  return code === SubleaseMethod.GROSS || code === SubleaseMethod.BOTH ? code : SubleaseMethod.NET
}

export function computeSubleaseProfit(input: SubleaseInput): SubleaseProfitResult {
  const method = normalizeMethod(input.method)
  const revenue = D(input.revenue)
  const upstream = input.upstreamCost == null ? null : D(input.upstreamCost)
  const direct = D(input.directCost ?? 0)
  const overhead = D(input.overheadCost ?? 0)
  const allocate = input.allocateOverhead ?? false
  const relatedParty = input.relatedParty ?? false

  const base: SubleaseProfitResult = {
    method,
    caliber: SubleaseCaliber.NET,
    revenue: money(revenue),
    upstreamCost: upstream ? money(upstream) : null,
    directCost: money(direct),
    overheadAllocated: money(allocate ? overhead : 0),
    netAmount: null,
    grossProfit: null,
    grossMargin: null,
    costComplete: input.costComplete,
    relatedParty,
    status: 'READY',
    note: '',
  }

  if (!input.costComplete || upstream === null) {
    return {
      ...base,
      status: 'COST_INCOMPLETE',
      note: '上游合同成本未归档完整，仅列收入，毛利不可计算（成本不完整，不进入考核口径）',
    }
  }

  const net = round2(revenue.minus(upstream))
  const overheadAlloc = allocate ? overhead : new Decimal(0)
  const gross = round2(net.minus(direct).minus(overheadAlloc))
  const margin = revenue.greaterThan(0) ? round2(gross.div(revenue).times(100)) : new Decimal(0)

  return {
    ...base,
    netAmount: money(net),
    grossProfit: money(gross),
    grossMargin: margin.toFixed(2),
    overheadAllocated: money(overheadAlloc),
    note: relatedParty
      ? '关联方转租，毛利单列，不计入经营考核'
      : method === SubleaseMethod.GROSS
        ? '全额法：营业额按收入全额列报，毛利仍按净额口径展示'
        : '净额法：收入减上游成本与直接费用计算毛利',
  }
}

/**
 * 跨期按天权重分摊金额到各月（与 D-009 月度切分对齐）。
 * @param amount 待分摊总额
 * @param weights 各月天数权重（如 [{key:'2026-08', days:14}, {key:'2026-09', days:4}]）
 * @returns 各月分摊额，合计与总额一致（容差 0.01）
 */
export function splitByDayWeights(
  amount: string | number | Decimal,
  weights: Array<{ key: string; days: number }>,
): Array<{ key: string; amount: string }> {
  const totalDays = weights.reduce((acc, w) => acc + Number(w.days || 0), 0)
  const total = D(amount)
  if (totalDays <= 0) return weights.map((w) => ({ key: w.key, amount: money(0) }))
  const raw = weights.map((w) => ({ key: w.key, value: total.times(w.days).div(totalDays) }))
  // 先按四舍五入分配，尾差并入第一个非零月，保证合计一致
  const rounded = raw.map((r) => ({ key: r.key, amount: money(round2(r.value)) }))
  const diff = round2(total.minus(rounded.reduce((acc, r) => acc.plus(D(r.amount)), D(0))))
  if (!diff.isZero() && rounded.length) {
    rounded[0] = { key: rounded[0].key, amount: money(D(rounded[0].amount).plus(diff)) }
  }
  return rounded
}
