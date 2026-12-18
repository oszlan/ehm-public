import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import type { Request } from 'express';
import { tap } from 'rxjs';
import { AuditService } from '../audit/audit.service';
import { sanitizeAudit as sanitize } from '../audit/sanitize';
import { currentRequestContext, isBusinessAudited } from '../audit/request-context';
import type { UserContext } from '../auth/user-context';

const SKIP_PREFIX = ['/api/v1/auth/login', '/api/v1/auth/sms-login', '/api/v1/auth/sms-send', '/api/v1/auth/refresh'];

/**
 * 全局写审计兜底（docs/00 5.4）：
 * 业务方法内的 @Audit 负责记录实体前后值；本拦截器保证所有写请求至少留痕
 * （操作人、方法、路径、参数、结果、traceId），审计失败不影响业务。
 */
@Injectable()
export class WriteAuditInterceptor implements NestInterceptor {
  constructor(private readonly audit: AuditService) {}

  intercept(ctx: ExecutionContext, next: CallHandler) {
    const req = ctx.switchToHttp().getRequest<Request & { user?: UserContext; traceId?: string }>();
    const method = (req.method || 'GET').toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return next.handle();
    if (SKIP_PREFIX.some((p) => req.path.startsWith(p))) return next.handle();

    return next.handle().pipe(
      tap({
        next: () => {
          // 业务方法已落实体前后值审计时，不再补写通用 http 行，避免一次操作产生两行噪音。
          // 同时按 ALS 标记与 traceId 内存标记双重判断，兼容异步回调导致 ALS 丢失的链路。
          if (currentRequestContext()?.businessAudited || isBusinessAudited(req.traceId)) return;
          void this.audit.log({
            module: 'http',
            action: method,
            targetType: req.path.split('/').slice(0, 5).join('/'),
            after: { path: req.path, query: sanitize(req.query), body: sanitize(req.body) },
            operator: req.user ?? null,
            traceId: req.traceId,
            userAgent: req.headers['user-agent'],
          });
        },
      }),
    );
  }
}
