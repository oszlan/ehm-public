import { randomInt, randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ErrorCode } from '../errors/error-codes';
import { BizException } from '../errors/biz.exception';
import { PrismaService } from '../prisma/prisma.module';
import { RedisService } from '../redis/redis.module';
import { hashPassword, passwordPolicyError, verifyPassword } from './password';
import type { DataScope, JwtPayload, PrincipalType, UserContext } from './user-context';

interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  tokenType: 'Bearer';
}

/**
 * 认证服务（docs/00 第 4 章）
 * - 后台：用户名 + bcrypt 口令，连续失败 5 次锁定 15 分钟
 * - 移动端：手机号 + 短信验证码（H5 备份端）；微信登录在配置 WX_APPID 后启用
 * - STAFF 主体来自 sys_user，CUSTOMER 主体来自 crm_contact（客户账号不落 sys_user）
 */
@Injectable()
export class AuthService {
  private readonly logger = new Logger('Auth');
  private readonly accessTtl = Number(process.env.JWT_ACCESS_TTL ?? 7200);
  private readonly refreshTtl = Number(process.env.JWT_REFRESH_TTL ?? 604800);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly jwt: JwtService,
  ) {}

  // ---------- 后台登录 ----------
  async login(username: string, password: string, ip: string, ua: string) {
    const limited = await this.redis.hitLimit(`auth:login:${ip}:${username}`, 10, 900);
    if (!limited) throw new BizException(ErrorCode.ACCOUNT_LOCKED, '尝试过于频繁，请 15 分钟后再试');

    const user = await this.prisma.sys_user.findFirst({
      where: { username, is_deleted: 0 },
    });
    if (user?.locked_until && user.locked_until > new Date()) {
      throw new BizException(ErrorCode.ACCOUNT_LOCKED, '账号已锁定，请稍后重试');
    }
    if (!user || !verifyPassword(password, user.password_hash)) {
      if (user) {
        const fail = user.login_fail_count + 1;
        await this.prisma.sys_user.update({
          where: { id: user.id },
          data: {
            login_fail_count: fail,
            locked_until: fail >= 5 ? new Date(Date.now() + 15 * 60 * 1000) : user.locked_until,
          },
        });
      }
      throw new BizException(ErrorCode.LOGIN_FAILED, '用户名或密码错误');
    }
    if (user.status !== 'ENABLED') throw new BizException(ErrorCode.ACCOUNT_DISABLED, '账号已停用');

    await this.prisma.sys_user.update({
      where: { id: user.id },
      data: { last_login_at: new Date(), login_fail_count: 0, locked_until: null },
    });
    const type = (user.user_type === 'STAFF' ? 'STAFF' : 'INTERNAL') as PrincipalType;
    const tokens = await this.issueTokens(user.id.toString(), type);
    const profile = await this.buildContext(type, user.id.toString(), ip);
    this.logger.log(`登录成功 user=${user.username} type=${type} ip=${ip} ua=${ua.slice(0, 60)}`);
    return { ...tokens, mustChangePassword: profile.mustChangePwd === true, profile };
  }

  // ---------- 短信验证码（H5 备份端） ----------
  async sendSms(phone: string, app: 'customer' | 'staff') {
    if (!/^1[3-9]\d{9}$/.test(phone)) throw BizException.param('手机号格式不正确');
    const limited = await this.redis.hitLimit(`auth:sms:${phone}`, 5, 600);
    if (!limited) throw BizException.param('验证码发送过于频繁，请稍后再试');

    const code = String(randomInt(100000, 999999));
    await this.redis.set(`auth:sms:code:${app}:${phone}`, code, 300);
    await this.sendSmsViaGateway(phone, code, app);
    const devCode =
      process.env.NODE_ENV !== 'production' && process.env.SMS_DEV_CODE === 'true' ? code : undefined;
    return { sent: true, expiresIn: 300, devCode };
  }

  /**
   * 短信网关适配器：生产必须有 SMS_GATEWAY_URL，否则拒绝发送（不允许只打日志假成功）。
   * 网关协议：POST { phone, code, app }，Bearer SMS_GATEWAY_TOKEN（可选）。
   */
  private async sendSmsViaGateway(phone: string, code: string, app: 'customer' | 'staff') {
    const url = process.env.SMS_GATEWAY_URL?.trim();
    if (!url) {
      if (process.env.NODE_ENV === 'production') {
        throw new BizException(ErrorCode.FIN_SYNC_FAILED, '短信网关未配置，无法发送验证码');
      }
      this.logger.warn(`开发环境短信网关未配置，验证码仅写日志 phone=${phone.slice(0, 3)}****${phone.slice(-4)}`);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(process.env.SMS_GATEWAY_TOKEN ? { Authorization: `Bearer ${process.env.SMS_GATEWAY_TOKEN}` } : {}),
        },
        body: JSON.stringify({ phone, code, app, template: process.env.SMS_TEMPLATE_ID ?? 'LOGIN' }),
        signal: controller.signal,
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    } catch (e) {
      this.logger.error(`短信发送失败：${(e as Error).message}`);
      throw new BizException(ErrorCode.FIN_SYNC_FAILED, '短信发送失败，请稍后重试');
    } finally {
      clearTimeout(timer);
    }
  }

  async smsLogin(phone: string, code: string, app: 'customer' | 'staff', ip: string) {
    const failKey = `auth:sms:fail:${app}:${phone}`;
    const allowed = await this.redis.hitLimit(failKey, 8, 900);
    if (!allowed) throw new BizException(ErrorCode.ACCOUNT_LOCKED, '验证码尝试过于频繁，请 15 分钟后再试');
    const cached = await this.redis.get(`auth:sms:code:${app}:${phone}`);
    if (!cached || cached !== code) throw new BizException(ErrorCode.SMS_CODE_INVALID, '验证码错误或已过期');
    await this.redis.del(`auth:sms:code:${app}:${phone}`);
    await this.redis.del(failKey);

    if (app === 'staff') {
      const users = await this.prisma.sys_user.findMany({ where: { phone, is_deleted: 0 }, take: 2 });
      if (users.length !== 1) {
        throw new BizException(
          ErrorCode.ACCOUNT_NOT_OPENED,
          users.length > 1 ? '该手机号绑定多个员工账号，请联系管理员处理' : '员工账号未开通，请联系管理员',
        );
      }
      const user = users[0];
      if (user.status !== 'ENABLED') throw new BizException(ErrorCode.ACCOUNT_DISABLED, '账号已停用');
      const type: PrincipalType = user.user_type === 'STAFF' ? 'STAFF' : 'INTERNAL';
      const tokens = await this.issueTokens(user.id.toString(), type);
      const profile = await this.buildContext(type, user.id.toString(), ip);
      return { ...tokens, mustChangePassword: profile.mustChangePwd === true, profile };
    }

    const contact = await this.prisma.crm_contact.findFirst({
      where: { phone, is_deleted: 0, status: 'ENABLED' },
    });
    if (!contact) throw new BizException(ErrorCode.ACCOUNT_NOT_OPENED, '客户账号未开通，请联系业务员');
    const customer = await this.prisma.crm_customer.findFirst({
      where: { id: contact.customer_id, is_deleted: 0 },
    });
    if (!customer) throw new BizException(ErrorCode.ACCOUNT_NOT_OPENED, '客户档案不存在');
    if (customer.status !== 'ADMITTED') {
      throw new BizException(ErrorCode.CUSTOMER_NOT_ADMITTED, '客户尚未通过准入或已被冻结');
    }
    const tokens = await this.issueTokens(contact.id.toString(), 'CUSTOMER', customer.id.toString());
    return { ...tokens, profile: await this.buildContext('CUSTOMER', contact.id.toString(), ip) };
  }

  /** 微信小程序登录：未配置时明确拒绝，避免"假登录" */
  async wxLogin(code: string, app: 'customer' | 'staff', ip: string) {
    const appid = process.env.WX_APPID;
    const secret = process.env.WX_SECRET;
    if (!appid || !secret) {
      throw new BizException(ErrorCode.ACCOUNT_NOT_OPENED, '微信登录未配置（缺少 WX_APPID/WX_SECRET）');
    }
    const url = `https://api.weixin.qq.com/sns/jscode2session?appid=${appid}&secret=${secret}&js_code=${code}&grant_type=authorization_code`;
    const resp = await fetch(url).then((r) => r.json() as Promise<{ openid?: string; errmsg?: string }>);
    if (!resp.openid) throw new BizException(ErrorCode.LOGIN_FAILED, `微信登录失败：${resp.errmsg ?? '未知错误'}`);

    if (app === 'customer') {
      const contact = await this.prisma.crm_contact.findFirst({ where: { wx_openid: resp.openid, is_deleted: 0, status: 'ENABLED' } });
      if (!contact) throw new BizException(ErrorCode.ACCOUNT_NOT_OPENED, '请先用手机号登录并绑定微信');
      const customer = await this.prisma.crm_customer.findFirst({ where: { id: contact.customer_id, is_deleted: 0 } });
      if (!customer || customer.status !== 'ADMITTED') throw new BizException(ErrorCode.CUSTOMER_NOT_ADMITTED, '客户尚未通过准入或已被冻结');
      const tokens = await this.issueTokens(contact.id.toString(), 'CUSTOMER', contact.customer_id.toString());
      return { ...tokens, profile: await this.buildContext('CUSTOMER', contact.id.toString(), ip) };
    }
    const user = await this.prisma.sys_user.findFirst({ where: { wx_openid: resp.openid, is_deleted: 0 } });
    if (!user) throw new BizException(ErrorCode.ACCOUNT_NOT_OPENED, '请先用手机号登录并绑定微信');
    if (user.status !== 'ENABLED') throw new BizException(ErrorCode.ACCOUNT_DISABLED, '账号已停用');
    const type: PrincipalType = user.user_type === 'STAFF' ? 'STAFF' : 'INTERNAL';
    const tokens = await this.issueTokens(user.id.toString(), type);
    return { ...tokens, profile: await this.buildContext(type, user.id.toString(), ip) };
  }

  // ---------- 令牌 ----------
  private async issueTokens(sub: string, type: PrincipalType, cid?: string): Promise<TokenPair> {
    const jti = randomUUID();
    let ver = 0;
    if (type !== 'CUSTOMER') {
      const account = await this.prisma.sys_user.findUnique({ where: { id: BigInt(sub) }, select: { token_version: true } });
      ver = account?.token_version ?? 0;
    }
    const payload: JwtPayload = { sub, type, cid, jti, ver };
    const accessToken = await this.jwt.signAsync(payload, { expiresIn: this.accessTtl });
    const refreshToken = await this.jwt.signAsync(
      { ...payload, jti: `${jti}:r`, typ: 'refresh' },
      { expiresIn: this.refreshTtl },
    );
    await this.redis.set(`auth:refresh:${type}:${sub}`, refreshToken, this.refreshTtl);
    return { accessToken, refreshToken, expiresIn: this.accessTtl, tokenType: 'Bearer' };
  }

  /** 首次登录强制改密 / 主动改密；改密后旧令牌因 token_version 变化立即失效 */
  async changePassword(user: UserContext, oldPassword: string, newPassword: string) {
    if (user.type === 'CUSTOMER') throw new BizException(ErrorCode.NO_PERMISSION, '客户账号不支持修改登录口令', 403);
    const policy = passwordPolicyError(newPassword);
    if (policy) throw BizException.param(policy);
    if (oldPassword === newPassword) throw BizException.param('新口令不能与当前口令相同');
    const account = await this.prisma.sys_user.findFirst({ where: { id: BigInt(user.userId), is_deleted: 0 } });
    if (!account) throw BizException.notFound('账号不存在');
    if (!verifyPassword(oldPassword, account.password_hash)) throw new BizException(ErrorCode.LOGIN_FAILED, '当前口令不正确');
    const updated = await this.prisma.sys_user.update({
      where: { id: account.id },
      data: {
        password_hash: hashPassword(newPassword),
        must_change_pwd: 0,
        token_version: { increment: 1 },
        login_fail_count: 0,
        locked_until: null,
      },
    });
    const type = (updated.user_type === 'STAFF' ? 'STAFF' : 'INTERNAL') as PrincipalType;
    const tokens = await this.issueTokens(updated.id.toString(), type);
    return { ...tokens, mustChangePassword: false, profile: await this.buildContext(type, updated.id.toString(), user.ip) };
  }

  async refresh(refreshToken: string) {
    let payload: JwtPayload & { typ?: string };
    try {
      payload = await this.jwt.verifyAsync(refreshToken);
    } catch {
      throw new BizException(ErrorCode.REFRESH_INVALID, '刷新令牌无效或已过期');
    }
    if (payload.typ !== 'refresh') throw new BizException(ErrorCode.REFRESH_INVALID, '令牌类型错误');
    if (payload.type !== 'CUSTOMER') {
      const account = await this.prisma.sys_user.findFirst({ where: { id: BigInt(payload.sub), is_deleted: 0 } });
      if (!account || account.status !== 'ENABLED') throw new BizException(ErrorCode.ACCOUNT_DISABLED, '账号已停用');
      if ((payload.ver ?? 0) !== account.token_version) {
        throw new BizException(ErrorCode.REFRESH_INVALID, '登录状态已失效，请重新登录');
      }
    } else {
      const contact = await this.prisma.crm_contact.findFirst({ where: { id: BigInt(payload.sub), is_deleted: 0 } });
      if (!contact || contact.status !== 'ENABLED') throw new BizException(ErrorCode.ACCOUNT_DISABLED, '客户账号已停用');
      const customer = await this.prisma.crm_customer.findFirst({ where: { id: contact.customer_id, is_deleted: 0 } });
      if (!customer || customer.status !== 'ADMITTED') throw new BizException(ErrorCode.CUSTOMER_NOT_ADMITTED, '客户尚未通过准入或已被冻结');
    }
    const saved = await this.redis.get(`auth:refresh:${payload.type}:${payload.sub}`);
    if (!saved || saved !== refreshToken) {
      throw new BizException(ErrorCode.REFRESH_INVALID, '刷新令牌已失效，请重新登录');
    }
    return this.issueTokens(payload.sub, payload.type, payload.cid);
  }

  async logout(user: UserContext, jti: string, expSeconds: number) {
    const ttl = Math.max(1, expSeconds - Math.floor(Date.now() / 1000));
    await this.redis.set(`auth:black:${jti}`, '1', ttl);
    await this.redis.del(`auth:refresh:${user.type}:${user.userId}`);
    return { loggedOut: true };
  }

  async isBlacklisted(jti: string): Promise<boolean> {
    return (await this.redis.get(`auth:black:${jti}`)) === '1';
  }

  // ---------- 上下文 ----------
  async buildContext(type: PrincipalType, sub: string, ip?: string): Promise<UserContext> {
    if (type === 'CUSTOMER') {
      const contact = await this.prisma.crm_contact.findFirst({ where: { id: BigInt(sub), is_deleted: 0 } });
      if (!contact) throw new BizException(ErrorCode.UNAUTHORIZED, '客户账号不存在');
      if (contact.status !== 'ENABLED') throw new BizException(ErrorCode.ACCOUNT_DISABLED, '客户账号已停用');
      const customer = await this.prisma.crm_customer.findFirst({ where: { id: contact.customer_id, is_deleted: 0 } });
      if (!customer) throw new BizException(ErrorCode.UNAUTHORIZED, '客户档案不存在');
      if (customer.status !== 'ADMITTED') throw new BizException(ErrorCode.CUSTOMER_NOT_ADMITTED, '客户尚未通过准入或已被冻结');
      // P1-6：外部身份权限走角色授权表（sys_role_permission → sys_permission），不再在代码中硬编码客户能力基线。
      // 联系人 ADMIN 归客户管理员角色，其余归联系人角色；角色停用或授权为空时，可见能力即时收回，只能联系后台解除。
      const roleCode = contact.role === 'ADMIN' ? 'CUSTOMER_ADMIN' : 'CUSTOMER_CONTACT';
      const role = await this.prisma.sys_role.findFirst({ where: { code: roleCode, status: 'ENABLED', is_deleted: 0 } });
      const permCodes = role
        ? (await this.prisma.sys_role_permission.findMany({ where: { role_id: role.id } })).map((rp) => rp.permission_id)
        : [];
      const permList = permCodes.length
        ? (await this.prisma.sys_permission.findMany({ where: { id: { in: permCodes } } })).map((p) => p.code)
        : [];
      return {
        userId: contact.id.toString(),
        username: contact.phone,
        name: contact.name,
        type,
        isSuper: false,
        orgIds: customer ? [customer.org_id.toString()] : [],
        primaryOrgId: customer ? customer.org_id.toString() : null,
        roleCodes: [roleCode],
        dataScopes: ['SELF'],
        perms: ['customer:self', ...permList],
        customerId: contact.customer_id.toString(),
        mustChangePwd: false,
        tokenVersion: 0,
        ip,
      };
    }

    const user = await this.prisma.sys_user.findFirst({ where: { id: BigInt(sub), is_deleted: 0 } });
    if (!user) throw new BizException(ErrorCode.UNAUTHORIZED, '账号不存在或已删除');
    if (user.status !== 'ENABLED') throw new BizException(ErrorCode.ACCOUNT_DISABLED, '账号已停用');

    const [userOrgs, userRoles] = await Promise.all([
      this.prisma.sys_user_org.findMany({ where: { user_id: user.id } }),
      this.prisma.sys_user_role.findMany({ where: { user_id: user.id } }),
    ]);
    const roleIds = userRoles.map((r) => r.role_id);
    const roles = roleIds.length
      ? await this.prisma.sys_role.findMany({ where: { id: { in: roleIds }, status: 'ENABLED', is_deleted: 0 } })
      : [];
    const perms = roles.length
      ? (await this.prisma.sys_role_permission.findMany({ where: { role_id: { in: roles.map((r) => r.id) } } })).map(
          (rp) => rp.permission_id,
        )
      : [];
    const permCodes = perms.length
      ? (await this.prisma.sys_permission.findMany({ where: { id: { in: perms } } })).map((p) => p.code)
      : [];

    const primary = userOrgs.find((o) => o.is_primary === 1) ?? userOrgs[0];
    return {
      userId: user.id.toString(),
      username: user.username,
      name: user.name,
      type,
      isSuper: user.is_super === 1,
      orgIds: userOrgs.map((o) => o.org_id.toString()),
      primaryOrgId: primary ? primary.org_id.toString() : null,
      roleCodes: roles.map((r) => r.code),
      dataScopes: (roles.length ? roles.map((r) => r.data_scope as DataScope) : ['SELF']) as DataScope[],
      perms: user.is_super === 1 ? ['*'] : permCodes,
      mustChangePwd: user.must_change_pwd === 1,
      tokenVersion: user.token_version,
      ip,
    };
  }

  hasPerm(user: UserContext, code: string): boolean {
    return user.isSuper || user.perms.includes('*') || user.perms.includes(code);
  }
}
