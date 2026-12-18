import { D, money, round2 } from '../money'
import type { AddonInput, DeductionInput } from './types'
import { daysInclusive, maxDate, minDate, monthSlices } from './calendar'
import type { LineCollector } from './collector'

export interface AddonContext {
  months: number
  days: number
  totalHours: number
  totalShifts: number
  eqHours: Map<string, number>
  dayBase: number
}

function addonLine(collector: LineCollector, addon: AddonInput, ctx: AddonContext): void {
  const qty = D(addon.quantity ?? '1')
  const price = D(addon.unitPrice)
  let amount = D(0)
  let desc = ''
  let inputQty = qty
  let unit = addon.unit ?? '项'

  switch (addon.priceType) {
    case 'PER_MONTH': {
      // 按月计价的附加服务与月租同口径：整自然月按整月价，零头月份按 天数/dayBase 折算，避免跨月 1 天按 2 个月计
      const period = collector.currentPeriod
      let factor = D(0)
      if (period) {
        for (const slice of monthSlices(period.start, period.end)) {
          const from = maxDate(slice.start, period.start)
          const to = minDate(slice.end, period.end)
          const d = daysInclusive(from, to)
          const isFull = from === slice.start && to === slice.end
          factor = factor.plus(isFull ? D(1) : D(d).div(ctx.dayBase))
        }
      }
      inputQty = factor.times(qty)
      unit = '月'
      amount = price.times(inputQty)
      desc = `${addon.unitPrice} 元/月 × ${qty.toFixed(2)} × ${round2(factor).toFixed(2)} 个月（按自然月折算）`
      break
    }
    case 'PER_DAY':
      inputQty = D(ctx.days).times(qty)
      unit = '天'
      amount = price.times(inputQty)
      desc = `${addon.unitPrice} 元/天 × ${qty.toFixed(2)} × ${ctx.days} 天`
      break
    case 'PER_HOUR':
      inputQty = D(addon.orderEquipmentId ? (ctx.eqHours.get(addon.orderEquipmentId) ?? 0) : ctx.totalHours).times(qty)
      unit = '小时'
      amount = price.times(inputQty)
      desc = `${addon.unitPrice} 元/小时 × ${inputQty.toFixed(2)} 小时`
      break
    case 'PER_SHIFT':
      inputQty = D(ctx.totalShifts).times(qty)
      unit = '台班'
      amount = price.times(inputQty)
      desc = `${addon.unitPrice} 元/台班 × ${ctx.totalShifts} 台班`
      break
    case 'PER_LITER':
      unit = '升'
      amount = price.times(qty)
      desc = `${addon.unitPrice} 元/升 × ${qty.toFixed(2)} 升`
      break
    case 'PER_KM':
      unit = '公里'
      amount = price.times(qty)
      desc = `${addon.unitPrice} 元/公里 × ${qty.toFixed(2)} 公里`
      break
    case 'FIXED':
    case 'PER_QTY':
    default:
      amount = price.times(qty)
      desc = `${addon.unitPrice} 元 × ${qty.toFixed(2)}`
      break
  }

  collector.add({
    orderEquipmentId: addon.orderEquipmentId ?? null,
    equipmentId: null,
    clauseCode: addon.code,
    itemType: 'ADDON',
    itemName: addon.name,
    calcDesc: desc,
    inputQty: inputQty.toFixed(2),
    unit,
    unitPrice: money(price),
    systemAmount: amount.toFixed(2),
    sourceBizType: 'ADDON',
    sourceBizId: addon.code
  })
}

function deductionLine(collector: LineCollector, deduction: DeductionInput): void {
  const charge = deduction.direction === 'CHARGE'
  const amount = D(deduction.amount)
  collector.add({
    orderEquipmentId: null,
    equipmentId: null,
    clauseCode: deduction.code ?? (charge ? 'CUSTOMER_CHARGE' : 'MANUAL_DEDUCT'),
    itemType: deduction.itemType ?? (charge ? 'CHARGE' : 'DEDUCT'),
    itemName: deduction.name,
    calcDesc: deduction.reason ? `${charge ? '加计' : '扣减'}：${deduction.reason}` : charge ? '客户承担费用' : '扣减项',
    inputQty: null,
    unit: null,
    unitPrice: null,
    systemAmount: (charge ? amount : amount.negated()).toFixed(2),
    sourceBizType: deduction.sourceBizType ?? null,
    sourceBizId: deduction.sourceBizId ?? null
  })
}

/** 附加服务与扣减行：在租金行之后、税额之前追加 */
export function addAddonAndDeductionLines(
  collector: LineCollector,
  addons: AddonInput[] | undefined,
  deductions: DeductionInput[] | undefined,
  ctx: AddonContext
): void {
  for (const addon of addons ?? []) addonLine(collector, addon, ctx)
  for (const deduction of deductions ?? []) deductionLine(collector, deduction)
}
