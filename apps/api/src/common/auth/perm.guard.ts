import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { AuthService } from './auth.service';
import { PERM_KEY } from '../decorators/auth.decorators';
import { ErrorCode } from '../errors/error-codes';
import { BizException } from '../errors/biz.exception';
import type { UserContext } from './user-context';

/**
 * 第二层守卫：功能权限点（docs/00 5.1）
 * 超级管理员 is_super=1 跳过校验，但审计仍记录。
 */
@Injectable()
export class PermGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
  ) {}

  canActivate(ctx: ExecutionContext): boolean {
    const codes = this.reflector.getAllAndOverride<string[]>(PERM_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (!codes?.length) return true;

    const req = ctx.switchToHttp().getRequest<Request & { user?: UserContext }>();
    const user = req.user;
    if (!user) throw new BizException(ErrorCode.UNAUTHORIZED, '未登录', 401);
    if (user.isSuper) return true;

    const ok = codes.some((code) => this.auth.hasPerm(user, code));
    if (!ok) throw new BizException(ErrorCode.NO_PERMISSION, `无权限：${codes.join(' / ')}`, 403);
    return true;
  }
}
