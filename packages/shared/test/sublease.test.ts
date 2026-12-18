import { describe, expect, it } from 'vitest'
import { computeSubleaseProfit, splitByDayWeights, SubleaseMethod } from '../src/pricing/sublease'

/**
 * D-012 转租双口径（裁定书 EHM-CAL-2026-12-16-01）。
 * 裁定算例：收入 50,000，上游成本 38,000，运输（直接费用）2,000；
 * 净额 12,000，毛利 10,000，毛利率 20.00%。
 */
describe('D-012 转租净额法（经营/考核口径）', () => {
  it('裁定算例：毛利 10,000.00，毛利率 20.00%', () => {
    const r = computeSubleaseProfit({
      revenue: '50000.00',
      upstreamCost: '38000.00',
      directCost: '2000.00',
      costComplete: true,
      method: SubleaseMethod.NET,
    })
    expect(r.status).toBe('READY')
    expect(r.netAmount).toBe('12000.00')
    expect(r.grossProfit).toBe('10000.00')
    expect(r.grossMargin).toBe('20.00')
    expect(r.caliber).toBe('NET')
  })

  it('共同成本默认不分摊到单机', () => {
    const r = computeSubleaseProfit({
      revenue: '50000.00',
      upstreamCost: '38000.00',
      directCost: '2000.00',
      overheadCost: '3000.00',
      costComplete: true,
      method: SubleaseMethod.NET,
    })
    expect(r.overheadAllocated).toBe('0.00')
    expect(r.grossProfit).toBe('10000.00')
  })

  it('开启分摊后共同成本计入毛利', () => {
    const r = computeSubleaseProfit({
      revenue: '50000.00',
      upstreamCost: '38000.00',
      directCost: '2000.00',
      overheadCost: '3000.00',
      costComplete: true,
      allocateOverhead: true,
      method: SubleaseMethod.NET,
    })
    expect(r.grossProfit).toBe('7000.00')
  })
})

describe('D-012 转租全额法（规模/营业额口径）', () => {
  it('营业额按收入全额列报，毛利仍按净额口径不虚增', () => {
    const r = computeSubleaseProfit({
      revenue: '50000.00',
      upstreamCost: '38000.00',
      directCost: '2000.00',
      costComplete: true,
      method: SubleaseMethod.GROSS,
    })
    expect(r.revenue).toBe('50000.00')
    expect(r.grossProfit).toBe('10000.00')
    expect(r.caliber).toBe('NET')
  })
})

describe('D-012 成本完整性与关联方', () => {
  it('上游成本缺失/不完整：只出收入，不出毛利', () => {
    const r = computeSubleaseProfit({
      revenue: '50000.00',
      upstreamCost: null,
      costComplete: false,
      method: SubleaseMethod.NET,
    })
    expect(r.status).toBe('COST_INCOMPLETE')
    expect(r.grossProfit).toBeNull()
    expect(r.grossMargin).toBeNull()
    expect(r.revenue).toBe('50000.00')
  })

  it('关联方转租：标记 relatedParty，毛利单列不进考核', () => {
    const r = computeSubleaseProfit({
      revenue: '50000.00',
      upstreamCost: '38000.00',
      directCost: '2000.00',
      costComplete: true,
      relatedParty: true,
    })
    expect(r.relatedParty).toBe(true)
    expect(r.grossProfit).toBe('10000.00')
    expect(r.note).toContain('关联方')
  })
})

describe('D-012 跨期按天分摊', () => {
  it('收入/成本按天权重分摊到两个月，合计与总额一致（容差 0.01）', () => {
    const split = splitByDayWeights('18000.00', [
      { key: '2026-08', days: 14 },
      { key: '2026-09', days: 4 },
    ])
    expect(split[0].amount).toBe('14000.00')
    expect(split[1].amount).toBe('4000.00')
    const total = split.reduce((acc, s) => acc + Number(s.amount), 0)
    expect(Math.abs(total - 18000)).toBeLessThanOrEqual(0.01)
  })
})
