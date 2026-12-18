import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import type { UserContext } from '../auth/user-context';

/** 取当前登录用户；system 场景（定时任务）可传 fallback */
export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): UserContext => {
    const req = ctx.switchToHttp().getRequest<Request & { user: UserContext }>();
    return req.user;
  },
);

/** 取请求 traceId（审计/日志关联） */
export const TraceId = createParamDecorator((_: unknown, ctx: ExecutionContext): string => {
  const req = ctx.switchToHttp().getRequest<Request & { traceId?: string }>();
  return req.traceId ?? '-';
});
