import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { AuthService } from './auth.service';
import { IS_PUBLIC_KEY, PRINCIPALS_KEY } from '../decorators/auth.decorators';
import { ErrorCode } from '../errors/error-codes';
import { BizException } from '../errors/biz.exception';
import type { JwtPayload, PrincipalType, UserContext } from './user-context';

/**
 * 第一层守卫：主体合法（docs/00 权限执行链）
 * - Bearer accessToken 校验签名 + 过期 + 黑名单
 * - 校验主体类型（@Principals）
 * - 通过后把 UserContext 注入 req.user
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly auth: AuthService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (isPublic) return true;

    const req = ctx.switchToHttp().getRequest<Request & { user?: UserContext }>();
    const header = req.headers.authorization ?? '';
    const [scheme, token] = header.split(' ');
    if (scheme !== 'Bearer' || !token) {
      throw new BizException(ErrorCode.UNAUTHORIZED, '未登录或登录已过期', 401);
    }

    let payload: JwtPayload & { typ?: string; exp?: number };
    try {
      payload = await this.jwt.verifyAsync(token);
    } catch (e) {
      throw new BizException(ErrorCode.TOKEN_EXPIRED, '登录已过期，请重新登录', 401);
    }
    if (payload.typ === 'refresh') {
      throw new BizException(ErrorCode.UNAUTHORIZED, '请使用访问令牌', 401);
    }
    if (await this.auth.isBlacklisted(payload.jti)) {
      throw new BizException(ErrorCode.UNAUTHORIZED, '登录已失效，请重新登录', 401);
    }

    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ?? req.ip ?? '-';
    const user = await this.auth.buildContext(payload.type, payload.sub, ip);
    if (user.type !== 'CUSTOMER' && (payload.ver ?? 0) !== (user.tokenVersion ?? 0)) {
      throw new BizException(ErrorCode.TOKEN_EXPIRED, '登录状态已失效，请重新登录', 401);
    }
    const pwdChangePath = req.path.endsWith('/auth/change-password');
    const pwdChangeAllowed = req.path.endsWith('/auth/profile') || req.path.endsWith('/auth/logout');
    if (user.mustChangePwd && !pwdChangePath && !pwdChangeAllowed) {
      throw new BizException(ErrorCode.PASSWORD_CHANGE_REQUIRED, '首次登录或口令已重置，请先修改口令', 403);
    }

    const allowed = this.reflector.getAllAndOverride<PrincipalType[]>(PRINCIPALS_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (allowed?.length && !allowed.includes(user.type)) {
      throw new BizException(ErrorCode.NO_PERMISSION, '当前端不允许该主体访问', 403);
    }

    req.user = user;
    (req as Request & { tokenPayload?: unknown }).tokenPayload = payload;
    return true;
  }
}

/** 未使用的导入保护（避免 lint 报错），Execution context 类型在 Nest 内部使用 */
void UnauthorizedException;
