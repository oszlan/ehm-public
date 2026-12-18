import { randomBytes } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { requestAuditContext } from '../audit/request-context';

/** 为每个请求生成 traceId，写入响应头并回传（日志与审计排查用），同时注入审计上下文。 */
export function traceMiddleware(req: Request & { traceId?: string }, res: Response, next: NextFunction) {
  const traceId = (req.headers['x-trace-id'] as string | undefined) ?? randomBytes(8).toString('hex');
  req.traceId = traceId;
  res.setHeader('x-trace-id', traceId);
  const ip = (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() || req.ip || undefined;
  requestAuditContext.run({ traceId, ip, userAgent: req.headers['user-agent'] }, () => next());
}
