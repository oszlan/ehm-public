import { D, round2 } from '../money'
import { calculateSettlement, daysInclusive, monthSlices } from './engine'
import type { AddonInput, EquipmentRentInput, TaxConfig } from './types'

export interface OrderEstimateInput {
  periodStart: string
  periodEnd: string
  equipments: EquipmentRentInput[]
  addons?: AddonInput[]
  tax?: TaxConfig
}

export interface OrderEstimate {
  /** 租金小计（含停机/保底等租金类明细） */
  rentAmount: string
  /** 附加服务小计 */
  addonAmount: string
  /** 价税合计（含税） */
  totalAmount: string
}

/**
 * 订单预计总额（合同金额依据）。
 * 与结算引擎共用同一套计价函数，保证「订单总额 = 按计划租期整段结算的小计」：
 * - 月租按自然月切片、零头月份按 天数/dayBase 折算（10/15–11/14 = 31 天 = 1.03 个月）
 * - 日租按含首尾天数；小时/台班按保底工时（未配置保底则为 0，按实结算）
 * - 按月附加服务与月租同口径折算
 * 创建订单与修改草稿都必须调用本函数，禁止各处自行拼公式。
 */
export function estimateOrderAmount(input: OrderEstimateInput): OrderEstimate {
  const result = calculateSettlement({
    orderId: 'estimate',
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
    equipments: input.equipments,
    addons: input.addons ?? [],
    deductions: [],
    tax: input.tax ?? { rate: '0', inclusive: true }
  })
  let rent = D(0)
  let addon = D(0)
  for (const line of result.lines) {
    if (line.itemType === 'ADDON') addon = addon.plus(line.finalAmount)
    else rent = rent.plus(line.finalAmount)
  }
  return {
    rentAmount: round2(rent).toFixed(2),
    addonAmount: round2(addon).toFixed(2),
    totalAmount: result.subtotal
  }
}

/** 计划租期覆盖的自然月数（零头月按天数折算），用于展示与校验 */
export function proratedMonths(startStr: string, endStr: string, dayBase = 30): string {
  let factor = D(0)
  for (const slice of monthSlices(startStr, endStr)) {
    const from = slice.start < startStr ? startStr : slice.start
    const to = slice.end > endStr ? endStr : slice.end
    const days = daysInclusive(from, to)
    const isFull = from === slice.start && to === slice.end
    factor = factor.plus(isFull ? D(1) : D(days).div(dayBase))
  }
  return round2(factor).toFixed(2)
}
