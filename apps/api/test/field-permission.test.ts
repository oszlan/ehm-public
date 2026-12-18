import { describe, expect, it, vi } from 'vitest';
import { FieldPermissionService } from '../src/common/security/field-permission.service';
import { BizException } from '../src/common/errors/biz.exception';
import type { UserContext } from '../src/common/auth/user-context';

const staff = (roleCodes: string[]): UserContext => ({
  userId: '3',
  username: 'sales01',
  name: '业务员',
  type: 'STAFF',
  isSuper: false,
  orgIds: ['3'],
  primaryOrgId: '3',
  roleCodes,
  dataScopes: ['ORG'],
  perms: [],
});

const superAdmin: UserContext = { ...staff(['SUPER_ADMIN']), isSuper: true };

function prismaWith(roleFields: Array<{ field_code: string; can_view?: number; can_download?: number; can_edit?: number }>) {
  return {
    sys_role: { findMany: vi.fn(async () => [{ id: 1 }]) },
    sys_role_field: { findMany: vi.fn(async () => roleFields) },
  };
}

const service = (prisma: unknown) => new FieldPermissionService(prisma as never);

const row = { id: 1, unit_price: '35000.00', total_amount: '420000.00', supplier_name: '甲供应商' };

describe('RT-WP03 字段下载裁剪（can_download / filterDownloadable）', () => {
  it('超级管理员：敏感字段完整保留', async () => {
    const svc = service(prismaWith([]));
    const out = await svc.filterDownloadable(superAdmin, 'upstream_contract', [row]);
    expect(out[0]).toEqual(row);
  });

  it('仅授予 unit_price 下载：total_amount 被剔除，非敏感字段保留', async () => {
    const svc = service(prismaWith([{ field_code: 'unit_price', can_download: 1 }]));
    const out = await svc.filterDownloadable(staff(['FINANCE']), 'upstream_contract', [row]);
    expect(out[0].unit_price).toBe('35000.00');
    expect(out[0]).not.toHaveProperty('total_amount');
    expect(out[0].supplier_name).toBe('甲供应商');
  });

  it('未授予任何下载权限：全部敏感字段从导出集中剔除', async () => {
    const svc = service(prismaWith([]));
    const out = await svc.filterDownloadable(staff(['SALES']), 'upstream_contract', [row]);
    expect(out[0]).not.toHaveProperty('unit_price');
    expect(out[0]).not.toHaveProperty('total_amount');
    expect(out[0].supplier_name).toBe('甲供应商');
  });

  it('mask 与 filterDownloadable 语义不同：mask 置 null，filterDownloadable 删除键', async () => {
    const svc = service(prismaWith([]));
    const masked = await svc.mask(staff(['SALES']), 'upstream_contract', [row]);
    expect(masked[0].unit_price).toBeNull();
    expect(masked[0].total_amount).toBeNull(); // mask 置 null 但保留键
    const exported = await svc.filterDownloadable(staff(['SALES']), 'upstream_contract', [row]);
    expect(exported[0]).not.toHaveProperty('unit_price');
  });

  it('订单成本字段：无下载授权时导出集不含 cost_amount', async () => {
    const svc = service(prismaWith([]));
    const orderRow = { id: 1, code: 'SO-001', cost_amount: '12000.00', total_amount: '56000.00' };
    const out = await svc.filterDownloadable(staff(['SALES']), 'order', [orderRow]);
    expect(out[0]).not.toHaveProperty('cost_amount');
    expect(out[0].total_amount).toBe('56000.00');
  });
});

describe('RT3 S3.6 附件下载门禁（file.download）', () => {
  it('超级管理员：直接放行下载', async () => {
    const svc = service(prismaWith([]));
    await expect(svc.assertDownloadAllowed(superAdmin, 'file', 'download')).resolves.toBeUndefined();
  });

  it('角色被授予 file.download=1：放行', async () => {
    const svc = service(prismaWith([{ field_code: 'download', can_download: 1 }]));
    await expect(svc.assertDownloadAllowed(staff(['SALES']), 'file', 'download')).resolves.toBeUndefined();
  });

  it('未授予附件下载权限：抛 403 且响应体不含文件元数据', async () => {
    const svc = service(prismaWith([]));
    await expect(svc.assertDownloadAllowed(staff(['SALES']), 'file', 'download')).rejects.toMatchObject({
      code: expect.any(Number),
      status: 403,
      message: '无附件下载权限',
    });
  });

  it('角色未匹配到任何授权角色：不放行', async () => {
    const prisma = {
      sys_role: { findMany: vi.fn(async () => []) },
      sys_role_field: { findMany: vi.fn(async () => []) },
    };
    const svc = service(prisma);
    await expect(svc.assertDownloadAllowed(staff(['NO_ROLE']), 'file', 'download')).rejects.toBeInstanceOf(BizException);
    expect(prisma.sys_role_field.findMany).not.toHaveBeenCalled();
  });

  it('未授权角色：附件下载敏感字段从导出集中剔除', async () => {
    const svc = service(prismaWith([]));
    const row = { id: 1, originalName: '执照.pdf', download: true };
    const out = await svc.filterDownloadable(staff(['SALES']), 'file', [row]);
    expect(out[0]).not.toHaveProperty('download');
    expect(out[0].originalName).toBe('执照.pdf');
  });
});
