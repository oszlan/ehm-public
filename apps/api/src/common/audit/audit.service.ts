import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.module';
import { sanitizeAudit } from './sanitize';
import { currentRequestContext, markBusinessAudited } from './request-context';
import type { UserContext } from '../auth/user-context';

export interface AuditEntry {
  module: string;
  action: string;
  targetType?: string;
  targetId?: string | bigint;
  before?: unknown;
  after?: unknown;
  operator?: Pick<UserContext, 'userId' | 'name' | 'primaryOrgId' | 'ip'> | null;
  traceId?: string;
  userAgent?: string;
}

/**
 * 稳定序列化：对象键递归排序，Decimal/Date 走标准 JSON 形式。
 * MySQL 的 JSON 列存储后会重排键顺序，因此哈希必须在"排序后"的规范文本上计算，
 * 否则读回校验必然不一致。
 */
export function stableStringify(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (typeof value === 'object' && value !== null && typeof (value as { toJSON?: unknown }).toJSON === 'function') {
    return stableStringify((value as { toJSON: () => unknown }).toJSON());
  }
  if (Array.isArray(value)) return `[${value.map((v) => stableStringify(v)).join(',')}]`;
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * 审计行防篡改哈希（评审 P1-7）：对关键字段按固定顺序做 SHA-256。
 * 字段顺序一旦变更，历史行校验会全部失效，因此此顺序为对外契约，禁止调整。
 */
export function auditRowHash(input: {
  module: string;
  action: string;
  targetType: string | null;
  targetId: string | null;
  operatorId: string | null;
  before: unknown;
  after: unknown;
  ip: string | null;
  userAgent: string | null;
  traceId: string | null;
  createdAt: Date;
}): string {
  const payload = [
    input.module,
    input.action,
    input.targetType ?? '',
    input.targetId ?? '',
    input.operatorId ?? '',
    stableStringify(input.before ?? null),
    stableStringify(input.after ?? null),
    input.ip ?? '',
    input.userAgent ?? '',
    input.traceId ?? '',
    input.createdAt.toISOString(),
  ].join('|');
  return createHash('sha256').update(payload).digest('hex');
}

/**
 * 写审计（docs/00 5.4）：所有写操作必须落 sys_audit_log，记录变更前后值。
 * traceId / IP / User-Agent 优先取显式入参，其次取请求上下文（AsyncLocalStorage），
 * 保证业务代码内的审计同样具备可追溯的请求链路信息。
 * 审计失败不阻断业务（只记本地错误日志），避免因日志库故障影响主流程。
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger('Audit');

  constructor(private readonly prisma: PrismaService) {}

  async log(entry: AuditEntry): Promise<void> {
    try {
      const ctx = currentRequestContext();
      const createdAt = new Date();
      const before = entry.before === undefined ? undefined : (sanitizeAudit(entry.before) as object);
      const after = entry.after === undefined ? undefined : (sanitizeAudit(entry.after) as object);
      const targetType = entry.targetType?.slice(0, 64) ?? null;
      const targetId = entry.targetId?.toString().slice(0, 64) ?? null;
      const operatorId = entry.operator?.userId ? entry.operator.userId : null;
      const ip = (entry.operator?.ip ?? ctx?.ip ?? null)?.toString().slice(0, 64) || null;
      const userAgent = (entry.userAgent ?? ctx?.userAgent ?? null)?.slice(0, 255) || null;
      const traceId = entry.traceId ?? ctx?.traceId ?? null;

      const business = !!entry.module && entry.module !== 'http';
      if (business) {
        if (ctx) ctx.businessAudited = true;
        markBusinessAudited(traceId);
      }
      await this.prisma.sys_audit_log.create({
        data: {
          module: entry.module,
          action: entry.action,
          target_type: targetType,
          target_id: targetId,
          operator_id: operatorId ? BigInt(operatorId) : null,
          operator_name: entry.operator?.name ?? 'system',
          org_id: entry.operator?.primaryOrgId ? BigInt(entry.operator.primaryOrgId) : null,
          before_json: before,
          after_json: after,
          ip,
          user_agent: userAgent,
          trace_id: traceId,
          created_at: createdAt,
          row_hash: auditRowHash({
            module: entry.module,
            action: entry.action,
            targetType,
            targetId,
            operatorId: operatorId ? String(operatorId) : null,
            before,
            after,
            ip,
            userAgent,
            traceId,
            createdAt,
          }),
        },
      });
    } catch (e) {
      this.logger.error(`审计写入失败 ${entry.module}.${entry.action}: ${(e as Error).message}`);
    }
  }
}
