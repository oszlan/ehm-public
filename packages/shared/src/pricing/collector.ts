import { D, money, round2 } from '../money'
import type { SettlementLine } from './types'

/**
 * 明细行收集器：统一编号、金额归一为两位小数，并携带当前结算期间。
 * 税额不进入收集器（只写结算单表头），保证明细行可直接求和得到小计。
 */
export class LineCollector {
  private readonly lines: SettlementLine[] = []
  /** 当前结算期间（供按月附加服务按自然月折算） */
  currentPeriod: { start: string; end: string } | null = null

  add(line: Omit<SettlementLine, 'seq' | 'adjustAmount' | 'finalAmount'>): void {
    const amount = money(line.systemAmount)
    this.lines.push({
      ...line,
      seq: this.lines.length + 1,
      systemAmount: amount,
      adjustAmount: '0.00',
      finalAmount: amount
    })
  }

  result(): SettlementLine[] {
    return this.lines
  }
}

/** 明细小计：所有明细行 finalAmount 之和（两位小数字符串） */
export function sumLines(lines: SettlementLine[]): string {
  return round2(lines.reduce((acc, line) => acc.plus(D(line.finalAmount)), D(0))).toFixed(2)
}

/** 计算税额，返回 [netAmount, taxAmount, totalAmount] */
export function calcTax(subtotal: string, rate: string, inclusive: boolean): {
  netAmount: string
  taxAmount: string
  totalAmount: string
} {
  const base = D(subtotal)
  const r = D(rate)
  if (inclusive) {
    const tax = round2(base.div(D(1).plus(r)).times(r))
    const net = round2(base.minus(tax))
    return { netAmount: net.toFixed(2), taxAmount: tax.toFixed(2), totalAmount: base.toFixed(2) }
  }
  const tax = round2(base.times(r))
  return { netAmount: base.toFixed(2), taxAmount: tax.toFixed(2), totalAmount: round2(base.plus(tax)).toFixed(2) }
}
