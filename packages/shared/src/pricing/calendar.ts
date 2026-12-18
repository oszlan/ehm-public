/** 自然月/天数工具（含首尾），结算引擎与订单总额估算共用。 */

const MS_PER_DAY = 86_400_000

function parseParts(dateStr: string): [number, number, number] {
  const parts = dateStr.split('-').map((v) => Number(v))
  const [y, m, d] = parts
  if (!y || !m || !d) throw new Error(`日期格式非法：${dateStr}`)
  return [y, m, d]
}

function toUtc(dateStr: string): number {
  const [y, m, d] = parseParts(dateStr)
  return Date.UTC(y, m - 1, d)
}

/** 含首尾的自然日数 */
export function daysInclusive(startStr: string, endStr: string): number {
  return Math.round((toUtc(endStr) - toUtc(startStr)) / MS_PER_DAY) + 1
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n)
}

export interface MonthSlice {
  /** YYYY-MM */
  key: string
  start: string
  end: string
  days: number
}

/** 按自然月切分区间（含首尾）。 */
export function monthSlices(startStr: string, endStr: string): MonthSlice[] {
  const [sy, sm] = parseParts(startStr)
  const [ey, em] = parseParts(endStr)
  const slices: MonthSlice[] = []
  let y = sy
  let m = sm
  while (y < ey || (y === ey && m <= em)) {
    const dim = daysInMonth(y, m)
    slices.push({
      key: `${y}-${pad(m)}`,
      start: `${y}-${pad(m)}-01`,
      end: `${y}-${pad(m)}-${pad(dim)}`,
      days: dim
    })
    m += 1
    if (m > 12) {
      m = 1
      y += 1
    }
  }
  return slices
}

export function maxDate(a: string, b: string): string {
  return toUtc(a) >= toUtc(b) ? a : b
}

export function minDate(a: string, b: string): string {
  return toUtc(a) <= toUtc(b) ? a : b
}
