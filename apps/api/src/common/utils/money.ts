import { Decimal } from 'decimal.js';

/** 高精度十进制入口：任何金额/工时计算必须经过 Decimal，禁止用浮点四则运算 */
export const D = (v: Decimal.Value | null | undefined): Decimal => new Decimal(v ?? 0);

/** 金额：库内 DECIMAL(18,2)，出参固定两位字符串 */
export const money = (v: Decimal.Value | null | undefined): string => D(v).toFixed(2);

/** 数量/工时/方量：DECIMAL(14,2) */
export const qty = (v: Decimal.Value | null | undefined): string => D(v).toFixed(2);

/** 税率：DECIMAL(8,4) */
export const rate = (v: Decimal.Value | null | undefined): string => D(v).toFixed(4);

/** 业务入参金额字符串校验：最多两位小数，禁止负数（除非明确允许） */
export function parseMoney(input: string | number, field = '金额', allowNegative = false): Decimal {
  const d = new Decimal(input);
  if (!d.isFinite()) throw new Error(`${field}格式不正确`);
  if (!allowNegative && d.isNegative()) throw new Error(`${field}不能为负数`);
  if (d.decimalPlaces() > 2) throw new Error(`${field}最多两位小数`);
  return d;
}
