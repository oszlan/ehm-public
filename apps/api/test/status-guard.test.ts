import { describe, expect, it, vi } from 'vitest';
import { StatusGuardService } from '../src/common/dict/status-guard.service';
import { BizException } from '../src/common/errors/biz.exception';
import { ErrorCode } from '../src/common/errors/error-codes';
import { StatusObject } from '@equiphare/shared';

const audit = { log: vi.fn(async () => undefined) } as never as ConstructorParameters<typeof StatusGuardService>[0];
const guard = new StatusGuardService(audit);
const user = { userId: 100n, name: 'tester', type: 'INTERNAL', roles: [] } as never as Parameters<StatusGuardService['assertTransition']>[3]['user'];

function expectDenied(ex: unknown) {
  expect(ex).toBeInstanceOf(BizException);
  const e = ex as BizException;
  expect(e.code).toBe(ErrorCode.STATUS_NOT_ALLOWED);
  expect(e.getStatus()).toBe(409);
}

describe('RT-WP02 状态守卫：非法迁移一律 409 + STATUS_DENIED 审计', () => {
  it.each([
    [StatusObject.SETTLEMENT, 'CONFIRMED', 'VOID'],
    [StatusObject.SETTLEMENT, 'VOID', 'CONFIRMED'],
    [StatusObject.RECEIPT, 'CONFIRMED', 'REJECTED'],
    [StatusObject.RECEIPT, 'CANCELLED', 'PENDING'],
    [StatusObject.RECEIVABLE, 'WRITTEN_OFF', 'VOID'],
    [StatusObject.RECEIVABLE, 'VOID', 'PARTIAL'],
    [StatusObject.WORKLOG, 'CONFIRMED', 'SUBMITTED'],
    [StatusObject.WORKLOG, 'CONFIRMED', 'DISPUTED'],
    [StatusObject.WORKLOG, 'VOID', 'CONFIRMED'],
    [StatusObject.SERVICE_REQUEST, 'FINISHED', 'ACCEPTED'],
    [StatusObject.SERVICE_REQUEST, 'CANCELLED', 'SUBMITTED'],
    [StatusObject.SERVICE_REQUEST, 'REJECTED', 'FINISHED'],
    [StatusObject.CONTRACT, 'TERMINATED', 'ACTIVE'],
    [StatusObject.CONTRACT, 'ACTIVE', 'DRAFT'],
    [StatusObject.BILL, 'COMPLETED', 'APPROVING'],
    [StatusObject.BILL, 'CLOSED', 'EXECUTING'],
    [StatusObject.BILL, 'REJECTED', 'APPROVED'],
    [StatusObject.ACCEPTANCE, 'PASS', 'FAIL'],
    [StatusObject.ACCEPTANCE, 'FAIL', 'PASS'],
    [StatusObject.WF_INSTANCE, 'FINISHED', 'RUNNING'],
  ])('%s %s → %s 必须阻断', (object, from, to) => {
    try {
      guard.assertTransition(object, from, to, { targetType: object, user, action: 'STATUS_DENIED' });
      throw new Error('未阻断');
    } catch (ex) {
      expectDenied(ex);
    }
    expect(audit.log).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'STATUS_DENIED', module: 'status.guard' }));
  });

  it('合法迁移放行并返回归一化标准码', () => {
    expect(guard.assertTransition(StatusObject.RECEIPT, 'PENDING', 'CONFIRMED', { targetType: 'st_receipt', user })).toBe('CONFIRMED');
    expect(guard.assertTransition(StatusObject.SETTLEMENT, 'DRAFT', 'CONFIRMED', { targetType: 'st_settlement', user })).toBe('CONFIRMED');
    expect(guard.assertTransition(StatusObject.WORKLOG, 'DISPUTED', 'CONFIRMED', { targetType: 'ex_worklog', user })).toBe('CONFIRMED');
    expect(guard.assertTransition(StatusObject.RECEIVABLE, 'PARTIAL', 'WRITTEN_OFF', { targetType: 'st_receivable', user })).toBe('WRITTEN_OFF');
  });

  it('历史别名归一化：REVIEWING 按 ADJUST_REJECTED 处理', () => {
    expect(guard.assertTransition(StatusObject.SETTLEMENT, 'ADJUST_REJECTED', 'DRAFT', { targetType: 'st_settlement', user })).toBe('DRAFT');
    expect(() => guard.assertTransition(StatusObject.SETTLEMENT, 'CONFIRMED', 'REVIEWING', { targetType: 'st_settlement', user })).toThrow(BizException);
  });

  it('未知状态码拒绝并写审计', () => {
    try {
      guard.assertKnown(StatusObject.SETTLEMENT, 'NOT_A_STATUS', { targetType: 'st_settlement', user });
      throw new Error('未阻断');
    } catch (ex) {
      expectDenied(ex);
    }
  });
});
