/**
 * 订单结算方式与押金口径（客户试用反馈 2026-12-18，D-370）。
 *
 * 结算方式三态（订单级，非附加服务级）：
 * - CREDIT 赊销：占用客户授信额度，走 D-002 敞口门禁（未授信/超额度/冻结均阻断）
 * - PREPAY 预付：先款后租，不占用额度；仅冻结客户阻断
 * - CASH   现结：按结算单当期结清，不占用额度；仅冻结客户阻断
 *
 * 押金口径：押金 = Σ(设备单价折算月租金) × 押金月数
 * - 只有按月计价（MONTH）与按年计价（YEAR ÷ 12）计入基数；
 * - 台班/工时/方量/吨公里属按实结算，不计入押金基数（避免“台班单价 × 2 = 押金”的错算）；
 * - 押金月数优先取合同类型 deposit_months，其次系统参数 deposit.months，缺省 2。
 */
import Decimal from 'decimal.js'
import { D, round2 } from '../money'

export type SettleMode = 'CREDIT' | 'PREPAY' | 'CASH'

export const SETTLE_MODES: readonly SettleMode[] = ['CREDIT', 'PREPAY', 'CASH']

/** 非法/空值一律按赊销处理，保证授信门禁不会被脏入参绕过 */
export function normalizeSettleMode(raw?: string | null): SettleMode {
  const v = String(raw ?? '').trim().toUpperCase()
  return (SETTLE_MODES as readonly string[]).includes(v) ? (v as SettleMode) : 'CREDIT'
}

/** 是否占用授信额度（只有赊销占用） */
export function requiresCredit(mode?: string | null): boolean {
  return normalizeSettleMode(mode) === 'CREDIT'
}

/** 按客户授信现状给出建议结算方式：已授信且有额度→赊销；否则→预付 */
export function suggestSettleMode(status?: string | null, creditLimit?: string | number | Decimal | null): SettleMode {
  const s = String(status ?? '').trim().toUpperCase()
  const limit = D(creditLimit ?? 0)
  if (s === 'UNLIMITED') return 'CREDIT'
  if (s === 'LIMITED' && limit.greaterThan(0)) return 'CREDIT'
  return 'PREPAY'
}

/** 设备单价折算为月租金；非月租计价返回 0（不计入押金基数） */
export function monthlyEquivalent(unitPrice: string | number | Decimal, rentType?: string | null): Decimal {
  const price = D(unitPrice ?? 0)
  switch (String(rentType ?? '').trim().toUpperCase()) {
    case 'MONTH':
      return price
    case 'YEAR':
      return price.div(12)
    default:
      return new Decimal(0)
  }
}

/** 押金月数：合同约定 > 系统参数 > 缺省 2 */
export function resolveDepositMonths(
  contractMonths?: number | string | null,
  configMonths?: number | string | null,
  fallback = 2,
): number {
  const pick = (v?: number | string | null) => {
    const n = Number(v)
    return Number.isFinite(n) && n > 0 ? n : null
  }
  return pick(contractMonths) ?? pick(configMonths) ?? fallback
}

/** 押金 = 月租金合计 × 押金月数（两位小数） */
export function computeDeposit(monthlyRent: string | number | Decimal, months: number): string {
  const rent = D(monthlyRent ?? 0)
  const m = Number(months)
  if (!rent.greaterThan(0) || !Number.isFinite(m) || m <= 0) return '0.00'
  return round2(rent.mul(new Decimal(m))).toFixed(2)
}

/** 结算方式中文标签（前后端共用，避免各自维护一套文案） */
export function settleModeLabel(mode?: string | null): string {
  switch (normalizeSettleMode(mode)) {
    case 'PREPAY':
      return '预付'
    case 'CASH':
      return '现结'
    default:
      return '赊销'
  }
}
