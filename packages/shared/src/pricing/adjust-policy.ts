/**
 * D-010 结算调整审批阶梯纯函数（口径裁定书，前后端共用）。
 *
 * 四级阶梯（金额与比例双维度，任一命中高档即取高档）：
 * - L1 项目经理：≤ 2% 且 ≤ 2,000 元
 * - L2 运营总监：≤ 5% 且 ≤ 20,000 元
 * - L3 总经理：≤ 10% 且 ≤ 100,000 元
 * - L4 总经理 + 财务负责人 + 业主代表：> 10% 或 > 100,000 元
 *
 * 补充规则：
 * - 同一订单累计调整超 10%，下一笔强制升一级；
 * - 调增（补收）：≤5% 项目经理；>5% 财务 + 运营总监；
 * - 折扣/减免：任意金额需总经理；单笔 > 5 万加业主代表；
 * - 调整后单价低于租入价或基准政策价 70%：强制最高级 + 财务复核（防内部转移定价）。
 */
import Decimal from 'decimal.js'
import { D } from '../money'

export type AdjustDirection = 'SUPPLEMENT' | 'DISCOUNT'

export interface AdjustLevel {
  level: 1 | 2 | 3 | 4
  role: string
  maxRatio: number
  maxAmount: number
}

export interface AdjustPolicyInput {
  /** 本次调整相对系统金额的比例（小数，如 0.018 = 1.8%）；系统金额为 0 时可传 null */
  ratio: number | null
  /** 本次调整金额（绝对值，元） */
  amount: string | number | Decimal
  /** 同一订单累计调整比例（小数） */
  orderAccumulatedRatio?: number
  /** 调整后单价（减免/折扣场景判定低于成本价用） */
  unitPrice?: string | number | Decimal | null
  /** 该设备租入价（上游成本单价） */
  costPrice?: string | number | Decimal | null
  /** 基准政策价（用于 70% 红线） */
  policyFloorPrice?: string | number | Decimal | null
  direction?: AdjustDirection
  /** 配置覆盖的四级阶梯阈值；缺省取内置 ADJUST_LEVELS */
  levels?: AdjustLevel[]
}

export interface AdjustPolicyResult {
  /** 1 项目经理 / 2 运营总监 / 3 总经理 / 4 最高级联审 */
  requiredLevel: 1 | 2 | 3 | 4
  approvers: string[]
  financeReviewRequired: boolean
  ownerRepresentativeRequired: boolean
  /** 低于成本价红线标记 */
  belowCostLine: boolean
  reason: string
}

export const ADJUST_LEVELS = [
  { level: 1, role: 'PROJECT_MANAGER', maxRatio: 0.02, maxAmount: 2000 },
  { level: 2, role: 'OPS_DIRECTOR', maxRatio: 0.05, maxAmount: 20_000 },
  { level: 3, role: 'GM', maxRatio: 0.10, maxAmount: 100_000 },
  { level: 4, role: 'GM', maxRatio: Infinity, maxAmount: Infinity },
] as const

const LEVEL_ROLES: Record<number, string[]> = {
  1: ['PROJECT_MANAGER'],
  2: ['OPS_DIRECTOR'],
  3: ['GM'],
  4: ['GM', 'FINANCE', 'OWNER_REPRESENTATIVE'],
}

function baseLevel(ratio: number | null, amount: Decimal, levels: readonly AdjustLevel[] = ADJUST_LEVELS): 1 | 2 | 3 | 4 {
  const r = ratio ?? 0
  for (const lv of levels) {
    if (r <= lv.maxRatio && amount.lte(lv.maxAmount)) return lv.level as 1 | 2 | 3 | 4
  }
  return 4
}

export function resolveAdjustPolicy(input: AdjustPolicyInput): AdjustPolicyResult {
  const amount = D(input.amount).abs()
  const ratio = input.ratio ?? null
  const direction: AdjustDirection = input.direction ?? 'SUPPLEMENT'
  const accumulated = Number(input.orderAccumulatedRatio ?? 0)
  const levels = Array.isArray(input.levels) && input.levels.length >= 4 ? input.levels : ADJUST_LEVELS

  let level = baseLevel(ratio, amount, levels)
  const reasons: string[] = []
  let financeReview = false
  let ownerRep = false

  // 低于成本价红线：低于租入价，或低于基准政策价 70%
  let belowCost = false
  const unitPrice = input.unitPrice != null ? D(input.unitPrice) : null
  const costPrice = input.costPrice != null ? D(input.costPrice) : null
  const policyFloor = input.policyFloorPrice != null ? D(input.policyFloorPrice) : null
  if (unitPrice && costPrice && unitPrice.lessThan(costPrice)) belowCost = true
  if (unitPrice && policyFloor && unitPrice.lessThan(policyFloor.times(0.7))) belowCost = true
  if (belowCost) {
    level = 4
    financeReview = true
    reasons.push('调整后单价低于租入价或基准政策价 70%，强制最高级并加财务复核')
  }

  // 累计升级：同一订单累计 >10%，下一笔升一级
  if (accumulated > 0.10) {
    level = Math.min(4, level + 1) as 1 | 2 | 3 | 4
    reasons.push(`同一订单累计调整 ${(accumulated * 100).toFixed(1)}% 超 10%，审批强制升一级`)
  }

  if (direction === 'SUPPLEMENT') {
    // 补收：>5% 需财务 + 运营总监
    if ((ratio ?? 0) > 0.05) {
      level = Math.max(level, 2) as 1 | 2 | 3 | 4
      financeReview = true
      reasons.push('补收超 5%，需财务与运营总监在场')
    }
  } else {
    // 折扣/减免：任意金额需总经理；>5 万加业主代表
    level = Math.max(level, 3) as 1 | 2 | 3 | 4
    reasons.push('折扣/减免类调整需总经理审批')
    if (amount.greaterThan(50_000)) {
      level = Math.max(level, 4) as 1 | 2 | 3 | 4
      ownerRep = true
      reasons.push('减免单笔超 5 万元，加业主代表审批')
    }
  }

  if (level === 4) ownerRep = true
  const approvers = LEVEL_ROLES[level]

  return {
    requiredLevel: level,
    approvers,
    financeReviewRequired: financeReview,
    ownerRepresentativeRequired: ownerRep,
    belowCostLine: belowCost,
    reason: reasons.join('；') || `按${ADJUST_LEVELS[level - 1].role}阶梯审批`,
  }
}
