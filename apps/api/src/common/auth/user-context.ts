/** 登录主体类型（docs/00 4.1） */
export type PrincipalType = 'INTERNAL' | 'STAFF' | 'CUSTOMER';

/** 数据范围（docs/00 5.2） */
export type DataScope = 'SELF' | 'ORG' | 'ORG_AND_CHILD' | 'CUSTOM' | 'ALL';

/** 请求上下文用户，由 JwtAuthGuard 注入 req.user */
export interface UserContext {
  userId: string;
  username: string;
  name: string;
  type: PrincipalType;
  isSuper: boolean;
  orgIds: string[];
  primaryOrgId: string | null;
  roleCodes: string[];
  dataScopes: DataScope[];
  perms: string[];
  customerId?: string;
  /** 首次登录或管理员重置后，必须先改密 */
  mustChangePwd?: boolean;
  /** 账号令牌版本，改密/重置后旧令牌立即失效 */
  tokenVersion?: number;
  /** 当前请求的客户端 IP（审计用） */
  ip?: string;
}

export interface JwtPayload {
  sub: string;
  type: PrincipalType;
  cid?: string;
  jti: string;
  /** 令牌版本，与 sys_user.token_version 比对 */
  ver?: number;
  iat?: number;
  exp?: number;
}

export const REQUEST_USER = 'request_user';
