import { describe, expect, it, vi } from 'vitest';
import { OrderService } from '../src/modules/order/order.service';
import { FinanceService } from '../src/modules/settlement/finance.service';
import { StatusGuardService } from '../src/common/dict/status-guard.service';
import { BizException } from '../src/common/errors/biz.exception';
import { ErrorCode } from '../src/common/errors/error-codes';

const user = { userId: 1n, name: 'tester', type: 'INTERNAL', roles: [], orgIds: [], dataScopes: ['ORG_AND_CHILD'], isSuper: false } as never as Parameters<OrderService['create']>[1];

function noopScope() {
  return {
    assertCustomer: vi.fn(async () => undefined),
    assertOrg: vi.fn(async () => undefined),
    assertOrder: vi.fn(async () => ({ customer_id: 1n, org_id: 1n })),
    assertFinanceRow: vi.fn(async () => undefined),
    where: vi.fn(async () => ({})),
  } as never as ConstructorParameters<typeof OrderService>[1];
}

describe('RT-WP01 并发与幂等守卫', () => {
  it('重复派单：设备已被其他未结束订单占用时阻断下单', async () => {
    const prisma = {
      crm_customer: { findFirst: vi.fn(async () => ({ id: 1n, org_id: 1n, status: 'ADMITTED' })) },
      eq_equipment: { findMany: vi.fn(async () => [{ id: 2n, code: 'EX-01', status: 'IDLE', org_id: 1n }]) },
      so_order_equipment: {
        findMany: vi.fn(async () => [{ equipment_id: 2n, order: { code: 'DDSP-001' } }]),
      },
    } as never as ConstructorParameters<typeof OrderService>[0];
    const svc = new OrderService(prisma, noopScope(), { mask: vi.fn(async (r) => r) } as never, { next: vi.fn(async () => 'X') } as never);

    await expect(
      svc.create(
        { customerId: '1', items: [{ equipmentId: '2', unitPrice: 1000, startDate: '2026-12-01', endDate: '2026-12-31' }], startDate: '2026-12-01', endDate: '2026-12-31' } as never,
        user,
      ),
    ).rejects.toMatchObject({ code: ErrorCode.STATUS_NOT_ALLOWED });
    expect(prisma.so_order_equipment.findMany).toHaveBeenCalled();
  });

  it('收款幂等：相同 clientRequestId 重放返回原单，不重复落库', async () => {
    const existing = { id: 99n, code: 'SK-001', amount: '5000.00', status: 'PENDING' };
    const create = vi.fn(async () => { throw new Error('不应创建第二张收款单'); });
    const prisma = {
      crm_customer: { findFirst: vi.fn(async () => ({ id: 1n, org_id: 1n })) },
      st_receipt: { findUnique: vi.fn(async () => existing), create },
      $transaction: vi.fn(),
    } as never as ConstructorParameters<typeof FinanceService>[0];
    const audit = { log: vi.fn(async () => undefined) } as never;
    const svc = new FinanceService(
      prisma, noopScope(), { next: vi.fn(async () => 'SK') } as never,
      { } as never, { } as never, audit, new StatusGuardService(audit),
    );

    const replay = await svc.createReceipt(
      { customerId: '1', amount: '5000', clientRequestId: 'idem-001' } as never,
      user,
    );
    expect(replay).toBe(existing);
    expect(create).not.toHaveBeenCalled();
  });

  it('核销不超额：申请金额超过收款单可用余额时阻断（行锁后校验）', async () => {
    const tx = {
      $queryRawUnsafe: vi.fn(async () => [
        { id: 10n, amount: 100, status: 'CONFIRMED', customer_id: 1n, org_id: 1n },
      ]),
      st_writeoff: { aggregate: vi.fn(async () => ({ _sum: { amount: 0 } })) },
      st_receivable: {
        findMany: vi.fn(async () => [{ id: 20n, customer_id: 1n, org_id: 1n, status: 'UNRECEIVED', amount: 80, received_amount: 0, order_id: null }]),
      },
    };
    const prisma = {
      st_receipt: { findFirst: vi.fn(async () => ({ id: 10n, customer_id: 1n, org_id: 1n, amount: 100, status: 'CONFIRMED' })) },
      $transaction: vi.fn(async (cb: (t: typeof tx) => unknown) => cb(tx)),
    } as never as ConstructorParameters<typeof FinanceService>[0];
    const audit = { log: vi.fn(async () => undefined) } as never;
    const svc = new FinanceService(
      prisma, noopScope(), { next: vi.fn(async () => 'X') } as never,
      { } as never, { } as never, audit, new StatusGuardService(audit),
    );

    await expect(svc.writeoff(10n, 20n, '200', user)).rejects.toMatchObject({ code: ErrorCode.WRITEOFF_EXCEED });
  });
});
