import { AsyncLocalStorage } from 'node:async_hooks';

/** 当前请求的审计上下文：由 traceMiddleware 注入，业务代码无需手动透传。 */
export interface RequestAuditContext {
  traceId?: string;
  ip?: string;
  userAgent?: string;
  /** 业务方法已通过 audit.log 留痕：全局兜底写审计将跳过，避免一次操作产生两行噪音 */
  businessAudited?: boolean;
}

export const requestAuditContext = new AsyncLocalStorage<RequestAuditContext>();

export function currentRequestContext(): RequestAuditContext | undefined {
  return requestAuditContext.getStore();
}

/**
 * 跨异步链路的业务审计标记：部分业务链路经过队列/异步回调后 ALS 存储会丢失，
 * 因此再按 traceId 维护一份内存标记，全局兜底拦截器据此跳过重复的 http 留痕。
 */
const businessAuditedByTrace = new Map<string, boolean>();

export function markBusinessAudited(traceId?: string | null): void {
  if (!traceId) return;
  if (businessAuditedByTrace.size > 5000) businessAuditedByTrace.clear();
  businessAuditedByTrace.set(traceId, true);
}

export function isBusinessAudited(traceId?: string | null): boolean {
  return !!traceId && businessAuditedByTrace.get(traceId) === true;
}
