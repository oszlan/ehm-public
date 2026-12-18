import { compareSync, hashSync } from 'bcryptjs';

/** 口令散列：bcrypt（cost 10），库字段 VARCHAR(128) 足够存放 60 字符散列 */
export function hashPassword(plain: string): string {
  return hashSync(plain, 10);
}

export function verifyPassword(plain: string, hash: string | null | undefined): boolean {
  if (!hash) return false;
  try {
    return compareSync(plain, hash);
  } catch {
    return false;
  }
}

const WEAK = new Set(['12345678', '123456789', 'password', 'password1', 'admin123', 'eq@2026', 'equiphare']);

/**
 * 口令策略：>=10 位，且包含大写、小写、数字、符号四类中的至少三类。
 * 返回中文错误；通过返回 null。前后端共用同一规则（前端仅提示，后端强制）。
 */
export function passwordPolicyError(plain: string): string | null {
  if (typeof plain !== 'string' || plain.length < 10) return '口令至少 10 位';
  if (plain.length > 64) return '口令不能超过 64 位';
  if (/\s/.test(plain)) return '口令不能包含空格';
  if (WEAK.has(plain.toLowerCase())) return '口令过于常见，请更换';
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(plain)).length;
  if (classes < 3) return '口令需包含大写字母、小写字母、数字、符号中的至少三类';
  return null;
}

/** 初始口令只从环境读取，禁止硬编码；创建账号时必须显式提供或使用该值并强制首登修改。 */
export function initialPassword(): string {
  const value = process.env.INITIAL_PASSWORD?.trim();
  if (!value) throw new Error('INITIAL_PASSWORD 未配置，无法创建初始账号');
  const err = passwordPolicyError(value);
  if (err) throw new Error(`INITIAL_PASSWORD 不符合口令策略：${err}`);
  return value;
}
