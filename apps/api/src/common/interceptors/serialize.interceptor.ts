import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Decimal } from 'decimal.js';
import { map, Observable } from 'rxjs';

/**
 * Date → 字符串：日期型（UTC 零点，对应 DATE 列）输出 YYYY-MM-DD，其余按北京时间输出 YYYY-MM-DD HH:mm:ss。
 * MySQL DATETIME 不存时区，Prisma 以 UTC 瞬时读回；系统时区固定 Asia/Shanghai（UTC+8），
 * 因此必须先 +8 再取分量，否则接口时间比北京时间少 8 小时。
 */
const BJ_OFFSET_MS = 8 * 3600 * 1000;

function formatDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  if (d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0 && d.getUTCMilliseconds() === 0) {
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }
  const local = new Date(d.getTime() + BJ_OFFSET_MS);
  const date = `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}`;
  return `${date} ${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}:${pad(local.getUTCSeconds())}`;
}

/**
 * 出参序列化（docs/00 3.3）：
 * - BigInt → 字符串（前端禁止 bigint 精度丢失）
 * - Date → 本地时区字符串（服务器 TZ=Asia/Shanghai）
 * - Decimal → 字符串；金额由各 DTO 显式 toFixed(2)，此处兜底 toString 不产生浮点
 */
export function serialize(value: unknown): unknown {
  return serializeValue(value, new WeakSet<object>());
}

function serializeValue(value: unknown, stack: WeakSet<object>): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Date) return formatDate(value);
  if (value instanceof Decimal) return value.toString();
  // Prisma 的 Decimal 可能来自不同副本，instanceof 不稳定；按结构识别
  if (typeof value === 'object' && value !== null) {
    const obj = value as Record<string, unknown>;
    if (obj.constructor?.name === 'Decimal' || ('s' in obj && 'e' in obj && 'd' in obj && typeof obj.toString === 'function')) {
      return (value as { toString(): string }).toString();
    }
  }
  if (Array.isArray(value)) {
    if (stack.has(value)) return null;
    stack.add(value);
    const arr = value.map((item) => serializeValue(item, stack));
    stack.delete(value);
    return arr;
  }
  if (typeof value === 'object') {
    if (stack.has(value)) return null;
    stack.add(value);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = serializeValue(v, stack);
    stack.delete(value);
    return out;
  }
  return value;
}

@Injectable()
export class SerializeInterceptor implements NestInterceptor {
  intercept(_: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(map((data) => serialize(data)));
  }
}
