import { describe, expect, it, vi } from 'vitest';
import { ReportCustomService } from '../src/modules/report/report-custom.service';
import { buildXlsx } from '../src/common/xlsx/xlsx-writer';
import { BizException } from '../src/common/errors/biz.exception';

const baseUser = { userId: 1n, name: 'tester', type: 'INTERNAL', roles: [], perms: [] as string[], orgIds: [], dataScopes: ['ALL'], isSuper: false, primaryOrgId: '1' };

function makeService() {
  const prisma = {} as never;
  const scope = { where: vi.fn(async () => ({})), assertOrg: vi.fn(async () => undefined), orgAndChildIds: vi.fn(async () => []), customOrgIds: vi.fn(async () => []) } as never;
  const audit = { log: vi.fn(async () => undefined) } as never;
  const fieldPerm = { filterDownloadable: vi.fn(async (_u: unknown, _r: string, rows: unknown[]) => rows) } as never;
  const report = {} as never;
  return new ReportCustomService(prisma, scope, audit, fieldPerm, report);
}

describe('RT-WP07 交叉/下钻/导出', () => {
  it('XLSX 写出器生成合法 ZIP（OOXML）字节流', () => {
    const buf = buildXlsx([
      { name: '明细', headers: ['客户', '金额'], rows: [['甲', '100.00'], ['乙', '200.00']] },
      { name: '口径说明', headers: ['项', '内容'], rows: [['口径', '保管权口径']] },
    ]);
    expect(buf.length).toBeGreaterThan(200);
    expect(buf.subarray(0, 4).toString('hex')).toBe('504b0304');
  });

  it('无数据集权限时交叉表阻断（403）', async () => {
    const svc = makeService();
    const noPerm = { ...baseUser, perms: [] } as never;
    await expect(
      svc.crossTable(noPerm, { dataset: 'order', rowDim: 'customer', colDim: 'org', measure: 'order_amount' }, {}),
    ).rejects.toMatchObject({ code: 10002, status: 403 });
  });

  it('行/列维度相同或不存在时参数错误', async () => {
    const svc = makeService();
    const u = { ...baseUser, perms: ['report:order'] } as never;
    await expect(
      svc.crossTable(u, { dataset: 'order', rowDim: 'customer', colDim: 'customer', measure: 'order_amount' }, {}),
    ).rejects.toBeInstanceOf(BizException);
    await expect(
      svc.crossTable(u, { dataset: 'order', rowDim: 'customer', colDim: 'nope', measure: 'order_amount' }, {}),
    ).rejects.toBeInstanceOf(BizException);
  });
});
