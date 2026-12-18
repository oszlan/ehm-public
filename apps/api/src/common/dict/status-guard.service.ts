import { Injectable, HttpStatus } from '@nestjs/common';
import {
  StatusObjectKey,
  canTransition,
  isKnownStatus,
  normalizeStatus,
} from '@equiphare/shared';
import { AuditService } from '../audit/audit.service';
import { BizException } from '../errors/biz.exception';
import { ErrorCode } from '../errors/error-codes';
import type { UserContext } from '../auth/user-context';

/**
 * BUILD-14 / RT-WP02 状态机中心守卫。
 * - 状态码必须存在于共享字典；非法/未知状态一律拒绝。
 * - 已登记流转表的对象，迁移必须落在白名单内；未登记流转的对象只做已知状态校验。
 * - 非法迁移写 STATUS_DENIED 审计（对象 / from / to / 操作人 / 原因），HTTP 409 冲突。
 */
@Injectable()
export class StatusGuardService {
  constructor(private readonly audit: AuditService) {}

  /** 校验目标状态是否为字典内已知状态；未知状态抛 10004/409 并写审计。返回归一化标准码。 */
  assertKnown(
    object: StatusObjectKey,
    raw: string | null | undefined,
    context: { targetType: string; targetId?: string | bigint; user?: UserContext | null; action?: string },
  ): string {
    const normalized = normalizeStatus(object, raw);
    if (!normalized) {
      void this.audit.log({
        module: 'status.guard',
        action: context.action ?? 'STATUS_DENIED',
        targetType: context.targetType,
        targetId: context.targetId,
        operator: context.user ?? null,
        after: { object, from: null, to: raw ?? null, reason: '未知状态码，未纳入状态字典' },
      });
      throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, `状态 ${raw ?? '(空)'} 不是 ${context.targetType} 的合法状态`, HttpStatus.CONFLICT);
    }
    return normalized;
  }

  /** 校验从 from 到 to 的迁移合法；非法迁移抛 10004/409 并写 STATUS_DENIED 审计。返回归一化目标码。 */
  assertTransition(
    object: StatusObjectKey,
    from: string | null | undefined,
    to: string | null | undefined,
    context: { targetType: string; targetId?: string | bigint; user?: UserContext | null; action?: string },
  ): string {
    const toCode = this.assertKnown(object, to, context);
    if (!isKnownStatus(object, from)) {
      // 源头状态不在字典内：视为非法迁移，阻断并留痕
      void this.audit.log({
        module: 'status.guard',
        action: context.action ?? 'STATUS_DENIED',
        targetType: context.targetType,
        targetId: context.targetId,
        operator: context.user ?? null,
        after: { object, from: from ?? null, to: toCode, reason: '源头状态不在状态字典内' },
      });
      throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, `当前状态 ${from ?? '(空)'} 不是 ${context.targetType} 的合法状态`, HttpStatus.CONFLICT);
    }
    if (!canTransition(object, from, toCode)) {
      void this.audit.log({
        module: 'status.guard',
        action: context.action ?? 'STATUS_DENIED',
        targetType: context.targetType,
        targetId: context.targetId,
        operator: context.user ?? null,
        before: { status: from },
        after: { object, from, to: toCode, reason: '状态迁移未登记在合法流转表内' },
      });
      throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, `状态 ${from} 不允许迁移到 ${toCode}`, HttpStatus.CONFLICT);
    }
    return toCode;
  }
}
