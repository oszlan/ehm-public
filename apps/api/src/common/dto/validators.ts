import { registerDecorator, ValidationOptions } from 'class-validator';
import { Prisma } from '@prisma/client';
import { BizException } from '../errors/biz.exception';

/**
 * 字段级校验装饰器（铁律 6）：所有写接口的 DTO 必须使用，禁止 `@Body() body: Record<string, unknown>`。
 * 金额/数量统一通过 toDecimalString 转为「两位小数字符串」再进入业务层；
 * 前端可传 number 或 string，禁止科学计数法、NaN、超过两位小数。
 */

const DECIMAL_RE = /^-?\d{1,16}(\.\d{1,2})?$/;

/** 解析金额/数量：number | string → Decimal；非法返回 null */
export function parseDecimal(value: unknown): Prisma.Decimal | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    value = String(value);
  }
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || /e/i.test(text) || !DECIMAL_RE.test(text)) return null;
  try {
    const d = new Prisma.Decimal(text);
    return d.isFinite() ? d : null;
  } catch {
    return null;
  }
}

/** 金额/数量归一为两位小数字符串；非法直接 400 */
export function toDecimalString(value: unknown, field: string): string {
  const d = parseDecimal(value);
  if (!d) throw BizException.param(`${field} 必须为有效的数字（最多两位小数）`);
  return d.toFixed(2);
}

function isBlank(value: unknown): boolean {
  return value === undefined || value === null || value === '';
}

function addRule(target: object, propertyKey: string, name: string, message: string, validate: (value: unknown) => boolean) {
  const options: ValidationOptions = { message };
  registerDecorator({ name, target: target.constructor, propertyName: propertyKey, options, validator: { validate } });
}

/** 金额/数量：最多两位小数；默认非负 */
export function IsMoney(field: string, options: { optional?: boolean; allowNegative?: boolean } = {}) {
  return function (target: object, propertyKey: string) {
    addRule(
      target,
      propertyKey,
      'IS_MONEY',
      `${field} 必须为有效的${options.allowNegative ? '' : '非负'}数字（最多两位小数）`,
      (value) => {
        if (options.optional && isBlank(value)) return true;
        const d = parseDecimal(value);
        if (!d) return false;
        return options.allowNegative || !d.isNegative();
      },
    );
  };
}

/** 主键 ID：正整数 */
export function IsId(field: string, options: { optional?: boolean } = {}) {
  return function (target: object, propertyKey: string) {
    addRule(
      target,
      propertyKey,
      'IS_ID',
      `${field} 必须为有效的 ID`,
      (value) => {
        if (options.optional && isBlank(value)) return true;
        if (typeof value === 'number') return Number.isInteger(value) && value > 0;
        return typeof value === 'string' && /^\d{1,20}$/.test(value);
      },
    );
  };
}

/**
 * 主键 ID 数组：数组内每个元素都必须是正整数 ID。
 * 注意：数组字段不能用 IsId（IsId 校验的是标量），否则任何数组都会被判为非法。
 */
export function IsIdArray(field: string, options: { optional?: boolean } = {}) {
  return function (target: object, propertyKey: string) {
    addRule(
      target,
      propertyKey,
      'IS_ID_ARRAY',
      `${field} 必须为有效的 ID 列表`,
      (value) => {
        if (options.optional && isBlank(value)) return true;
        if (!Array.isArray(value)) return false;
        return value.every((item) => {
          if (typeof item === 'number') return Number.isInteger(item) && item > 0;
          return typeof item === 'string' && /^\d{1,20}$/.test(item);
        });
      },
    );
  };
}

/** 日期：YYYY-MM-DD 且为真实日历日期 */
export function IsDateStr(field: string, options: { optional?: boolean } = {}) {
  return function (target: object, propertyKey: string) {
    addRule(
      target,
      propertyKey,
      'IS_DATE_STR',
      `${field} 必须为有效日期（YYYY-MM-DD）`,
      (value) => {
        if (options.optional && isBlank(value)) return true;
        if (typeof value !== 'string') return false;
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
        if (!m) return false;
        const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
        return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
      },
    );
  };
}

/** 日期时间：ISO 8601 或 YYYY-MM-DD HH:mm:ss（按北京时间），必须是真实时间 */
export function IsDateTimeStr(field: string, options: { optional?: boolean } = {}) {
  return function (target: object, propertyKey: string) {
    addRule(
      target,
      propertyKey,
      'IS_DATE_TIME_STR',
      `${field} 必须为有效的日期时间`,
      (value) => {
        if (options.optional && isBlank(value)) return true;
        if (typeof value !== 'string') return false;
        const text = value.trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return true;
        if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(text)) return false;
        return !Number.isNaN(new Date(text.replace(' ', 'T') + '+08:00').getTime());
      },
    );
  };
}

/** 通用小数：最多 4 位小数，可指定上限（用于税率等非金额比例） */
export function IsDecimal(field: string, options: { optional?: boolean; max?: string } = {}) {
  return function (target: object, propertyKey: string) {
    addRule(
      target,
      propertyKey,
      'IS_DECIMAL',
      `${field} 必须为有效的非负数字${options.max ? `（不超过 ${options.max}）` : ''}`,
      (value) => {
        if (options.optional && isBlank(value)) return true;
        const text = typeof value === 'number' ? String(value) : value;
        if (typeof text !== 'string' || !/^\d{1,10}(\.\d{1,4})?$/.test(text.trim())) return false;
        if (options.max && new Prisma.Decimal(text).greaterThan(options.max)) return false;
        return true;
      },
    );
  };
}

/** 枚举白名单 */
export function IsEnumOf(values: readonly string[], options: { optional?: boolean } = {}) {
  return function (target: object, propertyKey: string) {
    addRule(
      target,
      propertyKey,
      'IS_ENUM_OF',
      `${propertyKey} 仅支持 ${values.join('/')}`,
      (value) => (options.optional && isBlank(value)) || (typeof value === 'string' && values.includes(value)),
    );
  };
}
