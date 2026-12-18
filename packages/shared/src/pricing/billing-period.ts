/**
 * D-009 结算基准与分批进场纯函数（口径裁定书）。
 *
 * 规则：
 * - 默认按设备行实际进场验收日起租，按 `so_order_equipment` 行独立计算，不按订单汇总。
 * - 进场日计、退场日不计；退场当日仍作业（验收单勾选“当日作业”）则该日计租。
 * - 保底 1 天（minDays）；不足月按当月自然日折算，月租 ÷ 当月自然日数 × 在租天数，两位小数四舍五入到分。
 * - 跨月自动切分，每月一段；结算区间上限 = min(今日, 合同 end_date)。
 * - 生成结算时区间含未来日期直接拒绝；截断仅用于预览。
 */
import Decimal from 'decimal.js'
import { D, round2, money } from '../money'

const MS = 86_400_000

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n)
}

function parts(s: string): [number, number, number] {
  const [y, m, d] = s.split('-').map((v) => Number(v))
  if (!y || !m || !d) throw new Error(`日期格式非法：${s}`)
  return [y, m, d]
}

function utc(s: string): number {
  const [y, m, d] = parts(s)
  return Date.UTC(y, m - 1, d)
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

export interface RentSlice {
  key: string
  start: string
  end: string
  days: number
  /** 该段金额（两位小数字符串） */
  amount: string
}

export interface RentPeriodResult {
  /** 计费总天数（含保底天数兜底） */
  days: number
  slices: RentSlice[]
  totalAmount: string
  /** 是否因保底 1 天向上兜底 */
  floored: boolean
}

/** 在租天数：进场日计、退场日不计；chargeExitDay=true 时退场当日计入。 */
export function rentalDays(inDate: string, outDate: string, chargeExitDay = false): number {
  const span = Math.round((utc(outDate) - utc(inDate)) / MS)
  if (span < 0) throw new Error('退场日不能早于进场日')
  return span + (chargeExitDay ? 1 : 0)
}

/** 按自然月切分计费区间并折算月租。 */
export function monthlyRentSlices(
  monthlyRent: string | number | Decimal,
  inDate: string,
  outDate: string,
  opts: { chargeExitDay?: boolean; minDays?: number } = {},
): RentPeriodResult {
  const chargeExitDay = opts.chargeExitDay ?? false
  const minDays = opts.minDays ?? 1
  const rent = D(monthlyRent)

  // 逐日枚举（区间通常不超过 10 年，逐日可接受），按 UTC 年月日归组
  const groups = new Map<string, string[]>()
  const start = utc(inDate)
  const end = utc(outDate)
  let cursor = start
  while (cursor < end || (chargeExitDay && cursor <= end)) {
    const dt = new Date(cursor)
    const key = `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}`
    const day = pad(dt.getUTCDate())
    groups.set(key, [...(groups.get(key) ?? []), `${key}-${day}`])
    cursor += MS
  }

  const slices: RentSlice[] = []
  let total = new Decimal(0)
  for (const [key, days] of groups) {
    const [y, m] = key.split('-').map(Number)
    const dim = daysInMonth(y, m)
    const amount = round2(rent.div(dim).times(days.length))
    total = total.plus(amount)
    slices.push({ key, start: days[0], end: days[days.length - 1], days: days.length, amount: money(amount) })
  }

  const rawDays = slices.reduce((acc, s) => acc + s.days, 0)
  const floored = rawDays < minDays
  const days = Math.max(rawDays, minDays)
  if (floored) {
    // 保底 1 天：金额按首月日租兜底，避免当天进当天出产生 0 元单
    const [y, m] = inDate.split('-').map(Number)
    const dim = daysInMonth(y, m)
    total = round2(rent.div(dim).times(minDays))
    if (slices.length) {
      slices[0] = { ...slices[0], days: minDays, amount: money(total) }
    }
  }
  return { days, slices, totalAmount: money(total), floored }
}

/** 生成结算时的区间校验：含未来日期直接拒绝（截断仅用于预览）。 */
export function assertNoFuturePeriod(periodEnd: string, today: Date = new Date()): void {
  const todayStr = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`
  if (utc(periodEnd) > utc(todayStr)) {
    throw new Error(`结算结束日 ${periodEnd} 为未来日期（晚于今天 ${todayStr}），生成结算必须截断至今天；未来区间请在预览中查看`)
  }
}

/** 裁定算例复核：月租 30,000，2026-08-18 进场，2026-09-05 退场（退场当日未作业）。 */
export function rulingWorkedExample(): RentPeriodResult {
  return monthlyRentSlices(30_000, '2026-08-18', '2026-09-05', { chargeExitDay: false, minDays: 1 })
}
