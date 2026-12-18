import { Prisma } from '@prisma/client';
import { PrismaService } from './prisma/prisma.module';
import { toDate } from './utils/id';

/** 条款快照 clauses 的统一读取口径：订单总额估算、结算引擎、税率/账期都从这里取，禁止各处自行解析 */
export interface ClauseOptions {
  dayBase: number;
  hoursPerShift: number;
  minHoursPerDay: string;
  bottomHours?: string;
  bottomVolume?: string;
  overPriceHour?: string;
  overPriceVolume?: string;
  stopMode: 'PROPORTION' | 'NO_CHARGE';
  stopThresholdDays?: number;
  taxRate: string;
  taxInclusive: boolean;
  paymentDays: number;
}

export const DEFAULT_TAX_RATE = '0.09';
export const DEFAULT_PAYMENT_DAYS = 30;

type ClauseLike = { code?: unknown; ruleType?: unknown; value?: unknown; params?: unknown };

/** 从 JSON 值中取数字/字符串，兼容 "0.09"、0.09、{taxRate:0.09} 三种写法 */
function pick(value: unknown, keys: string[]): string | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    for (const k of keys) {
      if (obj[k] !== undefined && obj[k] !== null && obj[k] !== '') return String(obj[k]);
    }
    return undefined;
  }
  return String(value);
}

/** BUILD-03：订单条款缺省补齐安全生产管理职责条款；已有约定不覆盖 */
export const SAFETY_DUTY_DEFAULT_VALUE = '双方按安全生产法约定各自安全管理职责，作业前完成安全交底';
export function ensureSafetyClause(clauses: Array<{ code: string; value?: unknown }>): Array<{ code: string; value?: unknown }> {
  const codes = new Set(clauses.map((c) => c.code.toUpperCase()));
  if (codes.has('SAFETY_DUTY') || codes.has('SAFETY_AGREEMENT') || codes.has('SAFETY_RESPONSIBILITY')) return clauses;
  return [...clauses, { code: 'SAFETY_DUTY', value: SAFETY_DUTY_DEFAULT_VALUE }];
}

/** clauses → Map(code, value)。支持数组形式与 {code: value} 对象形式 */
export function clauseMap(clauses: unknown): Map<string, unknown> {
  const map = new Map<string, unknown>();
  if (Array.isArray(clauses)) {
    for (const c of clauses as ClauseLike[]) {
      if (c && typeof c === 'object' && c.code) map.set(String(c.code), c.value ?? c.params ?? true);
    }
  } else if (clauses && typeof clauses === 'object') {
    for (const [k, v] of Object.entries(clauses as Record<string, unknown>)) map.set(k, v);
  }
  return map;
}

function num(map: Map<string, unknown>, keys: string[], fallback: number): number {
  for (const k of keys) {
    const raw = pick(map.get(k), ['value', 'qty', 'hours', 'days', 'rate']);
    if (raw === undefined) continue;
    const d = parseNumber(raw);
    if (d !== null) return d;
  }
  return fallback;
}

function parseNumber(raw: string): number | null {
  try {
    const d = new Prisma.Decimal(raw);
    return d.isFinite() ? d.toNumber() : null;
  } catch {
    return null;
  }
}

export function clauseOptions(clauses: unknown, overrides: Partial<{ taxRate: string; paymentDays: number; taxInclusive: boolean }> = {}): ClauseOptions {
  const map = clauseMap(clauses);
  const taxRaw = pick(map.get('TAX'), ['taxRate', 'rate']) ?? pick(map.get('TAX_RATE'), ['value']);
  const taxRate = taxRaw !== undefined ? parseNumber(taxRaw) : null;
  const payRaw = pick(map.get('PAYMENT_TERM'), ['days', 'paymentDays']) ?? pick(map.get('PAYMENT_DAYS'), ['value']);
  const payDays = payRaw !== undefined ? parseNumber(payRaw) : null;
  const inclusiveRaw = pick(map.get('TAX'), ['taxInclusive', 'inclusive']);
  return {
    dayBase: num(map, ['DAY_BASE'], 30),
    hoursPerShift: num(map, ['HOURS_PER_SHIFT'], 8),
    minHoursPerDay: String(num(map, ['MIN_HOURS_PER_DAY', 'BOTTOM_HOUR_SHIFT'], 0)),
    bottomHours: pick(map.get('BOTTOM_HOUR'), ['value']) ?? pick(map.get('BOTTOM_HOURS'), ['value']),
    bottomVolume: pick(map.get('BOTTOM_VOLUME'), ['value']),
    overPriceHour: pick(map.get('OVER_PRICE_HOUR'), ['value']),
    overPriceVolume: pick(map.get('OVER_PRICE_VOLUME'), ['value']),
    stopMode: map.get('STOP_FREE_MODE') === 'NO_CHARGE' ? 'NO_CHARGE' : 'PROPORTION',
    stopThresholdDays: (() => {
      const days = num(map, ['STOP_FREE_THRESHOLD_DAYS', 'STOP_THRESHOLD_DAYS'], 0);
      if (days > 0) return days;
      const hours = num(map, ['STOP_FREE_THRESHOLD_HOURS', 'STOP_THRESHOLD_HOURS'], 0);
      return hours > 0 ? new Prisma.Decimal(hours).div(24).toDecimalPlaces(2).toNumber() : undefined;
    })(),
    taxRate: overrides.taxRate ?? (taxRate !== null && taxRate >= 0 && taxRate < 1 ? new Prisma.Decimal(taxRate).toFixed(4) : DEFAULT_TAX_RATE),
    taxInclusive: overrides.taxInclusive ?? (inclusiveRaw === undefined ? true : !['false', '0', 'no'].includes(inclusiveRaw.toLowerCase())),
    paymentDays: overrides.paymentDays ?? (payDays !== null && payDays >= 0 && payDays <= 365 ? Math.round(payDays) : DEFAULT_PAYMENT_DAYS),
  };
}

/**
 * 订单的结算口径：优先取最近一份已签合同的 pay_terms（税率/账期），其次取条款快照，最后用系统默认。
 * 结算、开票、生成应收都必须经过这里，禁止在代码中写死 0.09 与 30 天。
 */
export async function orderClauseOptions(prisma: PrismaService | Prisma.TransactionClient, orderId: bigint, snapshotClauses: unknown): Promise<ClauseOptions> {
  const overrides: Partial<{ taxRate: string; paymentDays: number; taxInclusive: boolean }> = {};
  const contract = await prisma.ct_contract.findFirst({
    where: { order_id: orderId, is_deleted: 0, status: { in: ['SIGNED', 'ACTIVE'] } },
    orderBy: { id: 'desc' },
    select: { pay_terms: true },
  });
  const terms = parsePayTerms(contract?.pay_terms);
  if (terms) {
    if (terms.taxRate !== undefined) {
      const rate = parseNumber(String(terms.taxRate));
      if (rate !== null && rate >= 0 && rate < 1) overrides.taxRate = new Prisma.Decimal(rate).toFixed(4);
    }
    if (terms.paymentDays !== undefined) {
      const days = parseNumber(String(terms.paymentDays));
      if (days !== null && days >= 0 && days <= 365) overrides.paymentDays = Math.round(days);
    }
    if (terms.taxInclusive !== undefined) overrides.taxInclusive = terms.taxInclusive !== false && !['false', '0', 'no'].includes(String(terms.taxInclusive).toLowerCase());
  }
  return clauseOptions(snapshotClauses, overrides);
}

/** pay_terms 可能是 JSON 字符串、对象或自由文本；解析失败按未配置处理 */
export function parsePayTerms(raw: unknown): Record<string, unknown> | null {
  if (!raw) return null;
  if (typeof raw === 'object') return raw as Record<string, unknown>;
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!text.startsWith('{')) return null;
  try {
    const obj = JSON.parse(text);
    return obj && typeof obj === 'object' ? (obj as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** 合同 pay_terms 里的账期（天）；没有则返回默认 30 天 */
export function paymentDaysOf(raw: unknown): number {
  const terms = parsePayTerms(raw);
  const days = terms ? parseNumber(String(terms.paymentDays ?? terms.days ?? '')) : null;
  return days !== null && days >= 0 && days <= 365 ? Math.round(days) : DEFAULT_PAYMENT_DAYS;
}
