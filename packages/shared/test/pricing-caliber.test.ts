import { describe, expect, it } from 'vitest'
import {
  computeExposure,
  deriveRiskLevel,
  overdueBand,
} from '../src/pricing/credit.js'
import { monthlyRentSlices, rulingWorkedExample, assertNoFuturePeriod } from '../src/pricing/billing-period.js'
import { resolveAdjustPolicy } from '../src/pricing/adjust-policy.js'

describe('D-002 授信敞口', () => {
  it('未授信（NONE）阻断下单，错误码 13040', () => {
    const r = computeExposure({ status: 'NONE', creditLimit: 0, receivableBalance: 0, pipelineEstimate: 0 })
    expect(r.blocked).toBe(true)
    expect(r.code).toBe(13040)
  })

  it('裁定书算例 B：敞口 27.9 万，占 55.80%，正常可下', () => {
    const r = computeExposure({
      status: 'LIMITED',
      creditLimit: 500_000,
      receivableBalance: 320_000,
      pipelineEstimate: 30_000,
      advanceReceipts: 50_000,
    })
    expect(r.exposure).toBe('279000.00')
    expect(r.usageRatio).toBe('55.80')
    expect(r.blocked).toBe(false)
  })

  it('拟加 20 万单 → 95.80% 预警；拟加 25 万单 → 105.80% 阻断 13041', () => {
    const warn = computeExposure({
      status: 'LIMITED', creditLimit: 500_000, receivableBalance: 320_000,
      pipelineEstimate: 30_000, advanceReceipts: 50_000, proposedAmount: 200_000,
    })
    expect(warn.usageRatio).toBe('95.80')
    expect(warn.warn).toBe(true)
    expect(warn.blocked).toBe(false)

    const block = computeExposure({
      status: 'LIMITED', creditLimit: 500_000, receivableBalance: 320_000,
      pipelineEstimate: 30_000, advanceReceipts: 50_000, proposedAmount: 250_000,
    })
    expect(block.blocked).toBe(true)
    expect(block.code).toBe(13041)
  })

  it('逾期 95 天自动冻结新单，错误码 13042', () => {
    const r = computeExposure({ status: 'LIMITED', creditLimit: 500_000, receivableBalance: 100_000, pipelineEstimate: 0, overdueDays: 95 })
    expect(r.blocked).toBe(true)
    expect(r.code).toBe(13042)
  })

  it('无限额战略客户不被额度阻断', () => {
    const r = computeExposure({ status: 'UNLIMITED', creditLimit: 0, receivableBalance: 9_000_000, pipelineEstimate: 0 })
    expect(r.blocked).toBe(false)
  })

  it('风险等级与逾期区间派生', () => {
    expect(deriveRiskLevel({ maxOverdueDays: 0, settledAmountY1: 1_200_000 })).toBe('A')
    expect(deriveRiskLevel({ maxOverdueDays: 20 })).toBe('B')
    expect(deriveRiskLevel({ maxOverdueDays: 45 })).toBe('C')
    expect(deriveRiskLevel({ maxOverdueDays: 95 })).toBe('D')
    expect(overdueBand(60)).toBe('WATCH')
    expect(overdueBand(75)).toBe('FINANCE')
    expect(overdueBand(91)).toBe('FROZEN')
  })
})

describe('D-009 行级结算与跨月切分', () => {
  it('裁定算例：8 月 13,548.39、9 月 4,000.00，合计 17,548.39', () => {
    const r = rulingWorkedExample()
    expect(r.days).toBe(18)
    expect(r.slices).toHaveLength(2)
    expect(r.slices[0].amount).toBe('13548.39')
    expect(r.slices[1].amount).toBe('4000.00')
    expect(r.totalAmount).toBe('17548.39')
  })

  it('退场当日勾选“当日作业”→ 多计 1 天', () => {
    const r = monthlyRentSlices(30_000, '2026-09-04', '2026-09-05', { chargeExitDay: true })
    expect(r.days).toBe(2)
  })

  it('保底 1 天：当天进当天出不产生 0 元单', () => {
    const r = monthlyRentSlices(30_000, '2026-09-05', '2026-09-05', { chargeExitDay: false })
    expect(r.floored).toBe(true)
    expect(r.days).toBe(1)
    expect(Number(r.totalAmount)).toBeGreaterThan(0)
  })

  it('生成结算拒绝含未来日期的区间（截断仅用于预览）', () => {
    expect(() => assertNoFuturePeriod('2026-12-31', new Date('2026-12-16'))).toThrow(/未来日期/)
  })
})

describe('D-010 调整审批阶梯', () => {
  it('1.8% / 1,500 元 → 项目经理 L1', () => {
    const r = resolveAdjustPolicy({ ratio: 0.018, amount: 1500, direction: 'SUPPLEMENT' })
    expect(r.requiredLevel).toBe(1)
    expect(r.approvers).toEqual(['PROJECT_MANAGER'])
  })

  it('4% / 18,000 元 → 运营总监 L2', () => {
    const r = resolveAdjustPolicy({ ratio: 0.04, amount: 18_000, direction: 'SUPPLEMENT' })
    expect(r.requiredLevel).toBe(2)
  })

  it('12% 调整 → L4 总经理 + 财务 + 业主代表', () => {
    const r = resolveAdjustPolicy({ ratio: 0.12, amount: 120_000, direction: 'SUPPLEMENT' })
    expect(r.requiredLevel).toBe(4)
    expect(r.approvers).toContain('OWNER_REPRESENTATIVE')
    expect(r.financeReviewRequired).toBe(true)
  })

  it('调整后单价低于租入价 → 强制最高级 + 财务复核', () => {
    const r = resolveAdjustPolicy({
      ratio: 0.03, amount: 3000, unitPrice: 80, costPrice: 100, direction: 'DISCOUNT',
    })
    expect(r.belowCostLine).toBe(true)
    expect(r.requiredLevel).toBe(4)
    expect(r.financeReviewRequired).toBe(true)
  })

  it('同一订单累计超 10%，下一笔强制升一级', () => {
    const r = resolveAdjustPolicy({ ratio: 0.01, amount: 1000, orderAccumulatedRatio: 0.11, direction: 'SUPPLEMENT' })
    expect(r.requiredLevel).toBe(2)
  })
})
