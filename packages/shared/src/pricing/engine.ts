import { D, money, round2 } from '../money'
import type { EquipmentRentInput, MonthFact, SettlementInput, SettlementResult } from './types'
import { daysInclusive, maxDate, minDate, monthSlices } from './calendar'
import { LineCollector, calcTax, sumLines } from './collector'
import { addAddonAndDeductionLines } from './addon-lines'

export { daysInclusive, daysInMonth, monthSlices } from './calendar'
export type { MonthSlice } from './calendar'
export { calcTax } from './collector'

function factOf(facts: MonthFact[] | undefined, month: string): MonthFact | undefined {
  return (facts ?? []).find((f) => f.month === month)
}

function num(value: string | undefined): number {
  return value === undefined ? 0 : Number(value)
}

function addRentLines(
  collector: LineCollector,
  eq: EquipmentRentInput,
  periodStart: string,
  periodEnd: string
): { totalHours: number; totalShifts: number } {
  const dayBase = eq.dayBase ?? 30
  const hoursPerShift = eq.hoursPerShift ?? 8
  const price = eq.unitPrice
  const facts = eq.facts ?? []
  let totalHours = 0
  let totalShifts = 0

  if (eq.rentType === 'MONTH' || eq.rentType === 'YEAR') {
    const slices = monthSlices(periodStart, periodEnd)
    for (const slice of slices) {
      const from = maxDate(maxDate(slice.start, eq.startDate), periodStart)
      const to = minDate(minDate(slice.end, eq.endDate), periodEnd)
      if (to < from) continue
      const days = daysInclusive(from, to)
      const isFull = from === slice.start && to === slice.end
      const fact = factOf(facts, slice.key)
      const monthRent =
        eq.rentType === 'YEAR'
          ? D(price).times(days).div(365)
          : isFull
            ? D(price)
            : D(price).times(days).div(dayBase)

      collector.add({
        orderEquipmentId: eq.orderEquipmentId,
        equipmentId: eq.equipmentId,
        clauseCode: 'RENT_PER_PERIOD',
        itemType: 'RENT',
        itemName: `${slice.key} 租金`,
        calcDesc:
          eq.rentType === 'YEAR'
            ? `${price} 元/年 × ${days}/365 天`
            : isFull
              ? `${price} 元/月 × 1 个自然月`
              : `${price} 元/月 × ${days}/${dayBase} 天`,
        inputQty: isFull && eq.rentType === 'MONTH' ? '1.00' : days.toFixed(2),
        unit: isFull && eq.rentType === 'MONTH' ? '月' : '天',
        unitPrice: isFull && eq.rentType === 'MONTH' ? money(price) : money(D(price).div(dayBase)),
        systemAmount: monthRent.toFixed(2),
        sourceBizType: null,
        sourceBizId: null
      })

      const freeDays = fact?.freeDays ?? 0
      if (freeDays > 0 && eq.stopFree) {
        const thresholdDays = eq.stopFree.thresholdDays ?? days
        const proportionalDeduct = D(price).div(dayBase).times(freeDays)
        const deduct =
          eq.stopFree.mode === 'NO_CHARGE'
            ? freeDays >= thresholdDays
              ? monthRent
              : D(0)
            : proportionalDeduct.greaterThan(monthRent) ? monthRent : proportionalDeduct
        if (deduct.greaterThan(0)) {
          collector.add({
            orderEquipmentId: eq.orderEquipmentId,
            equipmentId: eq.equipmentId,
            clauseCode: 'STOP_FREE_DAYS',
            itemType: 'STOP',
            itemName: `${slice.key} 停机免责扣减`,
            calcDesc:
              eq.stopFree.mode === 'NO_CHARGE'
                ? `停机达到 ${thresholdDays} 天阈值，当期不计租，扣减 ${money(monthRent)}`
                : `${price}/${dayBase} 元/天 × ${freeDays} 天（以当期租金为上限）`,
            inputQty: freeDays.toFixed(2),
            unit: '天',
            unitPrice: money(D(price).div(dayBase)),
            systemAmount: round2(deduct).negated().toFixed(2),
            sourceBizType: null,
            sourceBizId: null
          })
        }
      }

      if (eq.bottom) {
        const actual = eq.bottom.basis === 'HOUR' ? D(num(fact?.hours)) : D(num(fact?.volume))
        const bottomQty = D(eq.bottom.qty)
        if (actual.gt(bottomQty)) {
          const over = actual.minus(bottomQty)
          collector.add({
            orderEquipmentId: eq.orderEquipmentId,
            equipmentId: eq.equipmentId,
            clauseCode: eq.bottom.basis === 'HOUR' ? 'BOTTOM_HOURS' : 'BOTTOM_VOLUME',
            itemType: 'OVER',
            itemName: `${slice.key} 超出${eq.bottom.basis === 'HOUR' ? '工时' : '方量'}计价`,
            calcDesc: `(${actual.toFixed(2)} - ${bottomQty.toFixed(2)}) ${eq.bottom.basis === 'HOUR' ? '小时' : '方'} × ${eq.bottom.overPrice} 元`,
            inputQty: over.toFixed(2),
            unit: eq.bottom.basis === 'HOUR' ? '小时' : '方',
            unitPrice: money(eq.bottom.overPrice),
            systemAmount: over.times(eq.bottom.overPrice).toFixed(2),
            sourceBizType: null,
            sourceBizId: null
          })
        }
      }

      totalHours += isFull ? num(fact?.hours) : num(fact?.hours)
    }
    return { totalHours, totalShifts }
  }

  const from = maxDate(eq.startDate, periodStart)
  const to = minDate(eq.endDate, periodEnd)
  const days = to >= from ? daysInclusive(from, to) : 0
  const confirmedHours = facts.reduce((acc, f) => acc + num(f.hours), 0)
  const freeHours = facts.reduce((acc, f) => acc + Number(f.freeHours ?? 0), 0)
  // 小时/台班租保底（条款 MIN_HOURS_PER_DAY）：确认工时不足时按"保底工时 × 计租天数"计；
  // 已确认的我方责任停机小时应从保底口径中扣除，避免停机期间仍按保底收满。
  const minHoursPerDay = num(eq.minHoursPerDay)
  const guaranteedHours = minHoursPerDay > 0 ? Math.max(0, D(minHoursPerDay).times(days).minus(freeHours).toNumber()) : 0
  totalHours = Math.max(confirmedHours, guaranteedHours)
  totalShifts = Math.ceil(totalHours / hoursPerShift)

  if (days === 0) return { totalHours, totalShifts }

  if (eq.rentType === 'DAY') {
    collector.add({
      orderEquipmentId: eq.orderEquipmentId,
      equipmentId: eq.equipmentId,
      clauseCode: 'RENT_PER_PERIOD',
      itemType: 'RENT',
      itemName: '日租租金',
      calcDesc: `${price} 元/天 × ${days} 天`,
      inputQty: days.toFixed(2),
      unit: '天',
      unitPrice: money(price),
      systemAmount: D(price).times(days).toFixed(2),
      sourceBizType: null,
      sourceBizId: null
    })
  } else if (eq.rentType === 'HOUR') {
    collector.add({
      orderEquipmentId: eq.orderEquipmentId,
      equipmentId: eq.equipmentId,
      clauseCode: 'RENT_PER_HOUR',
      itemType: 'RENT',
      itemName: '工时租金',
      calcDesc: `${price} 元/小时 × ${totalHours} 小时`,
      inputQty: totalHours.toFixed(2),
      unit: '小时',
      unitPrice: money(price),
      systemAmount: D(price).times(totalHours).toFixed(2),
      sourceBizType: null,
      sourceBizId: null
    })
  } else if (eq.rentType === 'SHIFT') {
    collector.add({
      orderEquipmentId: eq.orderEquipmentId,
      equipmentId: eq.equipmentId,
      clauseCode: 'RENT_PER_SHIFT',
      itemType: 'RENT',
      itemName: '台班租金',
      calcDesc: `${price} 元/台班 × ${totalShifts} 台班（${totalHours} 小时 ÷ ${hoursPerShift}）`,
      inputQty: totalShifts.toFixed(2),
      unit: '台班',
      unitPrice: money(price),
      systemAmount: D(price).times(totalShifts).toFixed(2),
      sourceBizType: null,
      sourceBizId: null
    })
  } else if (eq.rentType === 'VOLUME') {
    const volume = facts.reduce((acc, f) => acc + num(f.volume), 0)
    collector.add({
      orderEquipmentId: eq.orderEquipmentId,
      equipmentId: eq.equipmentId,
      clauseCode: 'RENT_PER_VOLUME',
      itemType: 'RENT',
      itemName: '方量租金',
      calcDesc: `${price} 元/方 × ${volume} 方`,
      inputQty: volume.toFixed(2),
      unit: '方',
      unitPrice: money(price),
      systemAmount: D(price).times(volume).toFixed(2),
      sourceBizType: null,
      sourceBizId: null
    })
  } else if (eq.rentType === 'TON_KM') {
    const tonKm = facts.reduce((acc, f) => acc + num(f.tonKm), 0)
    collector.add({
      orderEquipmentId: eq.orderEquipmentId,
      equipmentId: eq.equipmentId,
      clauseCode: 'RENT_PER_TON_KM',
      itemType: 'RENT',
      itemName: '吨公里租金',
      calcDesc: `${price} 元/吨公里 × ${tonKm} 吨公里`,
      inputQty: tonKm.toFixed(2),
      unit: '吨公里',
      unitPrice: money(price),
      systemAmount: D(price).times(tonKm).toFixed(2),
      sourceBizType: null,
      sourceBizId: null
    })
  }
  return { totalHours, totalShifts }
}
/**
 * 结算预演算主入口。
 * 计算顺序固定：租金 → 停机免责 → 保底与超出 → 附加服务 → 扣减 → 税额。
 * 税额只写入结算单表头（tax_amount/net_amount），不生成 TAX 明细行：
 * 明细行是可调整、可求和的应收依据，税额行混入会在重算时被重复计入。
 */
export function calculateSettlement(input: SettlementInput): SettlementResult {
  const startedAt = Date.now()
  const collector = new LineCollector()
  const months = monthSlices(input.periodStart, input.periodEnd).length
  const days = daysInclusive(input.periodStart, input.periodEnd)
  const eqHours = new Map<string, number>()
  let totalHours = 0
  let totalShifts = 0
  collector.currentPeriod = { start: input.periodStart, end: input.periodEnd }
  const dayBase = input.equipments.find((e) => e.dayBase)?.dayBase ?? 30

  for (const eq of input.equipments) {
    const stat = addRentLines(collector, eq, input.periodStart, input.periodEnd)
    eqHours.set(eq.orderEquipmentId, stat.totalHours)
    totalHours += stat.totalHours
    totalShifts += stat.totalShifts
  }

  addAddonAndDeductionLines(collector, input.addons, input.deductions, { months, days, totalHours, totalShifts, eqHours, dayBase })

  const subtotal = sumLines(collector.result())
  const tax = calcTax(subtotal, input.tax.rate, input.tax.inclusive)

  return {
    orderId: input.orderId,
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
    lines: collector.result(),
    subtotal,
    taxAmount: tax.taxAmount,
    netAmount: tax.netAmount,
    totalAmount: tax.totalAmount,
    calcDurationMs: Date.now() - startedAt
  }
}
