import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import type { Request } from 'express';
import { map, Observable } from 'rxjs';
import { ErrorCode } from '../errors/error-codes';

/** 统一响应体包装：controller 直接返回 data，拦截器补 code/message/traceId（docs/00 3.1） */
@Injectable()
export class ResponseInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<Request & { traceId?: string }>();
    return next.handle().pipe(
      map((data: unknown) => {
        // 文件流/已包装结构直接放行
        if (data && typeof data === 'object' && '__raw' in (data as Record<string, unknown>)) return data;
        return { code: ErrorCode.OK, message: 'ok', data: data ?? null, traceId: req.traceId ?? '-' };
      }),
    );
  }
}
