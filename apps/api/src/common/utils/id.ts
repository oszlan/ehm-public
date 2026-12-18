import { BizException } from '../errors/biz.exception';
import { ErrorCode } from '../errors/error-codes';

/** 字符串 ID → BigInt；非法 ID 直接 400，避免 Prisma 抛底层错误 */
export function toId(value: string | number | bigint | null | undefined, field = 'id'): bigint {
  if (value === null || value === undefined || value === '') {
    throw BizException.param(`${field} 不能为空`);
  }
  try {
    const id = BigInt(value);
    if (id <= 0n) throw new Error('non-positive');
    return id;
  } catch {
    throw new BizException(ErrorCode.PARAM_INVALID, `${field} 格式不正确`);
  }
}

export function toIdOrNull(value: string | number | bigint | null | undefined): bigint | null {
  if (value === null || value === undefined || value === '') return null;
  return toId(value);
}

/**
 * 日期字符串（YYYY-MM-DD）→ Date（UTC 零点；MySQL DATE 列不存时区，必须用 UTC 零点避免跨日）。
 * 严格校验真实日历日期：2026-02-30、2026-13-45 一律 400，不允许被 Date 静默归一。
 */
export function toDate(value: string | null | undefined, field = '日期'): Date | null {
  if (!value) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) throw BizException.param(`${field} 必须为 YYYY-MM-DD`);
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (Number.isNaN(date.getTime()) || date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) {
    throw BizException.param(`${field} 不是有效日期：${value}`);
  }
  if (y < 2000 || y > 2100) throw BizException.param(`${field} 超出允许范围（2000-2100）`);
  return date;
}

/** 日期 → YYYY-MM-DD（按 UTC 取值，与 toDate 的 UTC 零点约定一致） */
export function fromDate(date: Date | null | undefined): string | null {
  if (!date) return null;
  return date.toISOString().slice(0, 10);
}

export function today(): Date {
  const now = new Date();
  // 业务日期按北京时间取自然日，避免 UTC 下 08:00 前落到前一天
  const bj = new Date(now.getTime() + 8 * 3600 * 1000);
  return new Date(Date.UTC(bj.getUTCFullYear(), bj.getUTCMonth(), bj.getUTCDate()));
}

/** 时间戳 → 北京时间的 YYYY-MM-DD（报表按自然日分组用） */
export function ymdCst(date: Date): string {
  return new Date(date.getTime() + 8 * 3600000).toISOString().slice(0, 10);
}

/** 含首尾的天数 */
export function daysBetween(start: Date, end: Date): number {
  return Math.floor((end.getTime() - start.getTime()) / 86400000) + 1;
}

/** 取当前用户的主组织 ID：内部/业务员必须存在归属组织，客户主体回落到客户所属组织 */
export function requireOrgId(user: { primaryOrgId: string | null; orgIds: string[]; type: string }): bigint {
  const raw = user.primaryOrgId ?? user.orgIds[0];
  if (!raw) {
    if (user.type === 'CUSTOMER') throw new BizException(ErrorCode.DATA_SCOPE_DENIED, '客户账号未绑定组织', 403);
    throw BizException.param('当前账号未分配组织，无法创建业务数据');
  }
  return BigInt(raw);
}
