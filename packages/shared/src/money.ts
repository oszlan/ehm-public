import Decimal from 'decimal.js'

// 全局精度与舍入：金额一律四舍五入到分，中间计算保留高精度。
Decimal.set({ precision: 30, rounding: Decimal.ROUND_HALF_UP })

export type Numeric = string | number | Decimal

/** 构造 Decimal，禁止直接使用浮点做金额运算。 */
export function D(value: Numeric): Decimal {
  return new Decimal(value)
}

/** 保留两位小数（四舍五入）。 */
export function round2(value: Numeric): Decimal {
  return D(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
}

/** 转为两位小数字符串，用于接口与数据库。 */
export function money(value: Numeric): string {
  return round2(value).toFixed(2)
}

/** 金额求和后保留两位。 */
export function sumMoney(values: Numeric[]): Decimal {
  return round2(values.reduce<Decimal>((acc, v) => acc.plus(D(v)), D(0)))
}

/** 展示用：千分位 + 两位小数。 */
export function formatMoney(value: Numeric): string {
  const fixed = money(value)
  const negative = fixed.startsWith('-')
  const [intPart, decPart] = (negative ? fixed.slice(1) : fixed).split('.')
  const withSep = (intPart ?? '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `${negative ? '-' : ''}${withSep}.${decPart ?? '00'}`
}

/** 判断金额是否为零。 */
export function isZero(value: Numeric): boolean {
  return D(value).isZero()
}
