import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';
/** 免登录接口（登录、健康检查、微信回调） */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

export const PERM_KEY = 'perm';
/** 功能权限点，例：@Perm('order:order:create')（docs/00 5.1） */
export const Perm = (...codes: string[]) => SetMetadata(PERM_KEY, codes);

export const PRINCIPALS_KEY = 'principals';
/** 限定登录主体类型，例：@Principals('CUSTOMER') */
export const Principals = (...types: Array<'INTERNAL' | 'STAFF' | 'CUSTOMER'>) =>
  SetMetadata(PRINCIPALS_KEY, types);
