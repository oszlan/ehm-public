import { BizException } from '../errors/biz.exception';
import { ErrorCode } from '../errors/error-codes';

/**
 * 职责分离（Segregation of Duties）总开关。
 *
 * 生产环境默认强制启用：制单人 ≠ 复核人、申请人 ≠ 审批人。
 * 单机演示或小团队联调可用 `SOD_ENFORCE=false` 显式关闭，启动时会打印告警，
 * 生产部署检查清单要求该开关保持开启。
 */
export function sodEnforced(): boolean {
  const raw = (process.env.SOD_ENFORCE ?? '').trim().toLowerCase();
  if (['0', 'false', 'off', 'no'].includes(raw)) return false;
  if (['1', 'true', 'on', 'yes'].includes(raw)) return true;
  return process.env.NODE_ENV === 'production';
}

type ActorId = bigint | string | number | null | undefined;

/**
 * 校验两个操作人不是同一自然人；同一人时按 403 拒绝。
 * 任一操作人缺失（历史数据未记录）时放行，避免误伤存量单据。
 */
export function assertDistinctActor(
  maker: ActorId,
  checker: ActorId,
  message: string,
  options: { allowSuper?: boolean; isSuper?: boolean } = {},
): void {
  if (!sodEnforced()) return;
  if (options.allowSuper && options.isSuper) return;
  if (maker === null || maker === undefined || checker === null || checker === undefined) return;
  if (String(maker) === String(checker)) {
    throw new BizException(ErrorCode.NO_PERMISSION, message, 403);
  }
}
