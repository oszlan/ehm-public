import { describe, expect, it } from 'vitest'
import { calculateSettlement, monthSlices } from '../src/pricing/engine.js'
import { estimateOrderAmount, proratedMonths } from '../src/pricing/order-estimate.js'
import type { SettlementInput } from '../src/pricing/types.js'

/** 文档 03 第 7.6 节的完整算例，必须一分不差。 */
const docCase: SettlementInput = {
  orderId: '5001',
  periodStart: '2026-03-01',
  periodEnd: '2026-05-31',
  equipments: [
    {
      orderEquipmentId: '5101',
      equipmentId: '3001',
      equipmentName: '卡特320D-01',
      startDate: '2026-03-01',
      endDate: '2026-05-31',
      rentType: 'MONTH',
      unitPrice: '45000.00',
      dayBase: 30,
      bottom: { basis: 'HOUR', qty: '200', overPrice: '180' },
      stopFree: { mode: 'PROPORTION' },
      facts: [
        { month: '2026-03', hours: '190', freeDays: 2 },
        { month: '2026-04', hours: '260' },
        { month: '2026-05', hours: '180' }
      ]
    }
  ],
  addons: [
    { code: 'ADDON_OPERATOR', name: '操作手', priceType: 'PER_MONTH', unitPrice: '12000.00', quantity: '1' },
    { code: 'ADDON_PARTS', name: '备件', priceType: 'FIXED', unitPrice: '3200.00', quantity: '1' },
    { code: 'ADDON_FUEL', name: '油料', priceType: 'PER_LITER', unitPrice: '7.20', quantity: '1500' }
  ],
  deductions: [{ name: '客户承担维修费', amount: '5600.00', reason: '操作不当导致液压管爆裂' }],
  tax: { rate: '0.09', inclusive: true }
}

describe('结算引擎', () => {
  it('文档算例：价税合计 187200.00，税额 15456.88，不含税 171743.12', () => {
    const result = calculateSettlement(docCase)
    expect(result.subtotal).toBe('187200.00')
    expect(result.taxAmount).toBe('15456.88')
    expect(result.netAmount).toBe('171743.12')
    expect(result.totalAmount).toBe('187200.00')

    // 税额只写表头，不再生成「增值税」明细行；明细行求和必须等于小计
    const ropes = result.lines.map((l) => [l.itemName, l.systemAmount])
    expect(ropes).toEqual([
      ['2026-03 租金', '45000.00'],
      ['2026-03 停机免责扣减', '-3000.00'],
      ['2026-04 租金', '45000.00'],
      ['2026-04 超出工时计价', '10800.00'],
      ['2026-05 租金', '45000.00'],
      ['操作手', '36000.00'],
      ['备件', '3200.00'],
      ['油料', '10800.00'],
      ['客户承担维修费', '-5600.00']
    ])
    expect(result.lines.some((l) => l.itemType === 'TAX')).toBe(false)
    expect(result.lines.reduce((a, l) => a + Number(l.finalAmount), 0).toFixed(2)).toBe(result.subtotal)
  })

  it('按月附加服务按自然月折算：跨月 1 天不得按 2 个月计', () => {
    const base = {
      orderId: '1',
      periodStart: '2026-03-30',
      periodEnd: '2026-04-01',
      equipments: [
        {
          orderEquipmentId: '11',
          equipmentId: '21',
          startDate: '2026-03-30',
          endDate: '2026-04-01',
          rentType: 'DAY' as const,
          unitPrice: '1000.00'
        }
      ],
      addons: [{ code: 'ADDON_OPERATOR', name: '操作手', priceType: 'PER_MONTH' as const, unitPrice: '12000.00', quantity: '1' }],
      tax: { rate: '0', inclusive: false }
    }
    // 03-30~03-31 两天 + 04-01 一天 = 3/30 个月 = 1200.00
    const result = calculateSettlement(base)
    const addon = result.lines.find((l) => l.itemName === '操作手')!
    expect(addon.systemAmount).toBe('1200.00')
    // 整月部分按整月价：03-01~04-01 = 1 个月 + 1/30 个月
    const full = calculateSettlement({ ...base, periodStart: '2026-03-01', equipments: [{ ...base.equipments[0]!, startDate: '2026-03-01' }] })
    expect(full.lines.find((l) => l.itemName === '操作手')!.systemAmount).toBe('12400.00')
  })

  it('小时/台班保底工时：确认工时不足时按保底 × 计租天数计', () => {
    const base = {
      orderId: '1',
      periodStart: '2026-04-01',
      periodEnd: '2026-04-10',
      equipments: [
        {
          orderEquipmentId: '11',
          equipmentId: '21',
          startDate: '2026-04-01',
          endDate: '2026-04-10',
          rentType: 'HOUR' as const,
          unitPrice: '100.00',
          minHoursPerDay: '8',
          facts: [{ month: '2026-04', hours: '40' }]
        }
      ],
      tax: { rate: '0', inclusive: false }
    }
    // 40 小时 < 8×10=80 小时 → 按 80 小时计
    expect(calculateSettlement(base).lines[0]?.systemAmount).toBe('8000.00')
    // 确认工时超过保底时按实际计
    expect(calculateSettlement({ ...base, equipments: [{ ...base.equipments[0]!, facts: [{ month: '2026-04', hours: '96' }] }] }).lines[0]?.systemAmount).toBe('9600.00')
    // 未配置保底则按实际计（可能为 0，由接口层拦截 0 元账单）
    expect(calculateSettlement({ ...base, equipments: [{ ...base.equipments[0]!, minHoursPerDay: undefined, facts: [] }] }).lines[0]?.systemAmount).toBe('0.00')
    // 台班租同样适用保底：80 小时 ÷ 8 = 10 台班
    expect(calculateSettlement({ ...base, equipments: [{ ...base.equipments[0]!, rentType: 'SHIFT' as const, unitPrice: '800.00' }] }).lines[0]?.systemAmount).toBe('8000.00')
  })

  it('自然月切分正确（含首尾）', () => {
    const slices = monthSlices('2026-03-15', '2026-05-02')
    expect(slices.map((s) => s.key)).toEqual(['2026-03', '2026-04', '2026-05'])
    expect(slices[0]?.days).toBe(31)
    expect(slices[1]?.days).toBe(30)
  })

  it('非整月按 dayBase 折算', () => {
    const result = calculateSettlement({
      orderId: '1',
      periodStart: '2026-03-01',
      periodEnd: '2026-03-15',
      equipments: [
        {
          orderEquipmentId: '11',
          equipmentId: '21',
          startDate: '2026-03-01',
          endDate: '2026-03-15',
          rentType: 'MONTH',
          unitPrice: '30000.00',
          dayBase: 30
        }
      ],
      tax: { rate: '0', inclusive: false }
    })
    expect(result.lines).toHaveLength(1)
    expect(result.lines[0]?.systemAmount).toBe('15000.00')
  })

  it('保底边界：等于保底不产生超出行，超 1 小时按单价计', () => {
    const base = {
      orderId: '1',
      periodStart: '2026-04-01',
      periodEnd: '2026-04-30',
      equipments: [
        {
          orderEquipmentId: '11',
          equipmentId: '21',
          startDate: '2026-04-01',
          endDate: '2026-04-30',
          rentType: 'MONTH' as const,
          unitPrice: '45000.00',
          bottom: { basis: 'HOUR' as const, qty: '200', overPrice: '180' }
        }
      ],
      tax: { rate: '0', inclusive: false }
    }

    const equal = calculateSettlement({
      ...base,
      equipments: [{ ...base.equipments[0]!, facts: [{ month: '2026-04', hours: '200' }] }]
    })
    expect(equal.lines).toHaveLength(1)

    const over = calculateSettlement({
      ...base,
      equipments: [{ ...base.equipments[0]!, facts: [{ month: '2026-04', hours: '201' }] }]
    })
    expect(over.lines).toHaveLength(2)
    expect(over.lines[1]?.systemAmount).toBe('180.00')
  })

  it('台班按不足一个台班向上取整', () => {
    const result = calculateSettlement({
      orderId: '1',
      periodStart: '2026-04-01',
      periodEnd: '2026-04-01',
      equipments: [
        {
          orderEquipmentId: '11',
          equipmentId: '21',
          startDate: '2026-04-01',
          endDate: '2026-04-01',
          rentType: 'SHIFT',
          unitPrice: '1000.00',
          hoursPerShift: 8,
          facts: [{ month: '2026-04', hours: '17' }]
        }
      ],
      tax: { rate: '0', inclusive: false }
    })
    expect(result.lines[0]?.itemName).toBe('台班租金')
    expect(result.lines[0]?.inputQty).toBe('3.00')
    expect(result.lines[0]?.systemAmount).toBe('3000.00')
  })

  it('不含税模式：税额外挂', () => {
    const result = calculateSettlement({
      orderId: '1',
      periodStart: '2026-04-01',
      periodEnd: '2026-04-30',
      equipments: [
        {
          orderEquipmentId: '11',
          equipmentId: '21',
          startDate: '2026-04-01',
          endDate: '2026-04-30',
          rentType: 'HOUR',
          unitPrice: '100.00',
          facts: [{ month: '2026-04', hours: '100' }]
        }
      ],
      tax: { rate: '0.06', inclusive: false }
    })
    expect(result.subtotal).toBe('10000.00')
    expect(result.taxAmount).toBe('600.00')
    expect(result.netAmount).toBe('10000.00')
    expect(result.totalAmount).toBe('10600.00')
  })

  it('停机免责为“当期不计租”时全额扣减', () => {
    const result = calculateSettlement({
      orderId: '1',
      periodStart: '2026-04-01',
      periodEnd: '2026-04-30',
      equipments: [
        {
          orderEquipmentId: '11',
          equipmentId: '21',
          startDate: '2026-04-01',
          endDate: '2026-04-30',
          rentType: 'MONTH',
          unitPrice: '30000.00',
          stopFree: { mode: 'NO_CHARGE', thresholdDays: 1 },
          facts: [{ month: '2026-04', hours: '10', freeDays: 1 }]
        }
      ],
      tax: { rate: '0', inclusive: false }
    })
    expect(result.subtotal).toBe('0.00')
    expect(result.lines.map((l) => l.systemAmount)).toEqual(['30000.00', '-30000.00'])
  })

  it('NO_CHARGE 未达到停机阈值时不得免除整月租金', () => {
    const result = calculateSettlement({
      orderId: '1',
      periodStart: '2026-04-01',
      periodEnd: '2026-04-30',
      equipments: [
        {
          orderEquipmentId: '11',
          equipmentId: '21',
          startDate: '2026-04-01',
          endDate: '2026-04-30',
          rentType: 'MONTH',
          unitPrice: '30000.00',
          stopFree: { mode: 'NO_CHARGE' },
          facts: [{ month: '2026-04', hours: '10', freeDays: 1 }]
        }
      ],
      tax: { rate: '0', inclusive: false }
    })
    expect(result.subtotal).toBe('30000.00')
    expect(result.lines).toHaveLength(1)
  })

  it('扣减项以负数列示', () => {
    const result = calculateSettlement({
      orderId: '1',
      periodStart: '2026-04-01',
      periodEnd: '2026-04-30',
      equipments: [
        {
          orderEquipmentId: '11',
          equipmentId: '21',
          startDate: '2026-04-01',
          endDate: '2026-04-30',
          rentType: 'DAY',
          unitPrice: '1000.00'
        }
      ],
      deductions: [{ name: '损耗赔偿', amount: '500.00' }],
      tax: { rate: '0', inclusive: false }
    })
    const last = result.lines[result.lines.length - 1]
    expect(last?.systemAmount).toBe('-500.00')
    expect(result.subtotal).toBe('29500.00')
  })
})

describe('BUILD-06 基准回归 B01/B02', () => {
  it('B01 月租基准：含税 56260.00 / 税 4645.32 / 不含税 51614.68', () => {
    const result = calculateSettlement({
      orderId: 'B01',
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      equipments: [
        {
          orderEquipmentId: 'B01-1',
          equipmentId: 'E1',
          startDate: '2026-10-01',
          endDate: '2026-10-31',
          rentType: 'MONTH',
          unitPrice: '45000.00',
          bottom: { basis: 'HOUR', qty: '200', overPrice: '180' },
          facts: [{ month: '2026-10', hours: '234' }],
        },
      ],
      addons: [{ code: 'FUEL', name: '柴油代供', priceType: 'FIXED', unitPrice: '8640.00', quantity: '1' }],
      deductions: [
        { name: '停机免责扣减', amount: '1500.00' },
        { name: '损坏赔偿', amount: '2000.00' },
      ],
      tax: { rate: '0.09', inclusive: true },
    })
    expect(result.subtotal).toBe('56260.00')
    expect(result.taxAmount).toBe('4645.32')
    expect(result.netAmount).toBe('51614.68')
    expect(result.totalAmount).toBe('56260.00')
  })

  it('B02 台班基准：220h ÷ 8 = 28 台班，含税 53400.00 / 税 4409.17 / 不含税 48990.83', () => {
    const result = calculateSettlement({
      orderId: 'B02',
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      equipments: [
        {
          orderEquipmentId: 'B02-1',
          equipmentId: 'E2',
          startDate: '2026-10-01',
          endDate: '2026-10-31',
          rentType: 'SHIFT',
          unitPrice: '1800.00',
          hoursPerShift: 8,
          facts: [{ month: '2026-10', hours: '220' }],
        },
      ],
      addons: [{ code: 'TRANSPORT', name: '运输费', priceType: 'FIXED', unitPrice: '3000.00', quantity: '1' }],
      tax: { rate: '0.09', inclusive: true },
    })
    const shiftLine = result.lines.find((l) => l.itemType === 'RENT' || l.itemName.includes('台班'))!
    expect(shiftLine.inputQty).toBe('28.00')
    expect(shiftLine.systemAmount).toBe('50400.00')
    expect(result.subtotal).toBe('53400.00')
    expect(result.taxAmount).toBe('4409.17')
    expect(result.netAmount).toBe('48990.83')
    expect(result.totalAmount).toBe('53400.00')
  })
})

describe('订单总额估算（订单总额 = 整段结算小计）', () => {
  const equipments = [
    {
      orderEquipmentId: '11',
      equipmentId: '21',
      startDate: '2026-03-01',
      endDate: '2026-05-31',
      rentType: 'MONTH' as const,
      unitPrice: '45000.00',
      dayBase: 30
    }
  ]

  it('月租整段 = 月数 × 月价，按月附加服务同口径', () => {
    const r = estimateOrderAmount({
      periodStart: '2026-03-01',
      periodEnd: '2026-05-31',
      equipments,
      addons: [{ code: 'ADDON_OPERATOR', name: '操作手', priceType: 'PER_MONTH', unitPrice: '12000.00', quantity: '1' }]
    })
    expect(r).toEqual({ rentAmount: '135000.00', addonAmount: '36000.00', totalAmount: '171000.00' })
  })

  it('零头租期按 天数/dayBase 折算（10/15–11/14 = 31 天 = 1.03 个月）', () => {
    expect(proratedMonths('2026-10-15', '2026-11-14')).toBe('1.03')
    const r = estimateOrderAmount({
      periodStart: '2026-10-15',
      periodEnd: '2026-11-14',
      equipments: [{ ...equipments[0]!, startDate: '2026-10-15', endDate: '2026-11-14' }]
    })
    expect(r.totalAmount).toBe('46500.00')
  })

  it('与结算引擎口径一致：整段结算的小计等于订单总额', () => {
    const period = { periodStart: '2026-02-10', periodEnd: '2026-04-05' }
    const eq = [{ ...equipments[0]!, startDate: period.periodStart, endDate: period.periodEnd }]
    const addons = [{ code: 'ADDON_PARTS', name: '备件', priceType: 'PER_MONTH' as const, unitPrice: '3000.00', quantity: '2' }]
    const settled = calculateSettlement({ orderId: '1', ...period, equipments: eq, addons, tax: { rate: '0', inclusive: true } })
    expect(estimateOrderAmount({ ...period, equipments: eq, addons }).totalAmount).toBe(settled.subtotal)
  })
})
