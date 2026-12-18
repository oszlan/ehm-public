import { describe, expect, it, vi } from 'vitest';
import { passwordPolicyError, initialPassword } from '../src/common/auth/password';
import { sanitizeAudit } from '../src/common/audit/sanitize';
import { getJwtSecret } from '../src/common/auth/jwt-secret';
import { ScopeService } from '../src/common/security/scope.service';
import { serialize } from '../src/common/interceptors/serialize.interceptor';
import { toDate } from '../src/common/utils/id';
import { proratedMonths } from '@equiphare/shared';
import { assertFileSignature } from '../src/common/storage/file-signature';
import { assertDistinctActor } from '../src/common/security/sod';
import { auditRowHash, stableStringify } from '../src/common/audit/audit.service';
import { InstanceService } from '../src/modules/engine/instance.service';
import type { UserContext } from '../src/common/auth/user-context';

const customer = (customerId = '1'): UserContext => ({
  userId: '101',
  username: '13900000001',
  name: '客户联系人',
  type: 'CUSTOMER',
  isSuper: false,
  orgIds: ['3'],
  primaryOrgId: '3',
  roleCodes: ['CUSTOMER_STAFF'],
  dataScopes: ['SELF'],
  perms: [],
  customerId,
});

const staff = (orgIds = ['3']): UserContext => ({
  userId: '3',
  username: 'sales01',
  name: '业务员',
  type: 'STAFF',
  isSuper: false,
  orgIds,
  primaryOrgId: orgIds[0],
  roleCodes: ['SALES'],
  dataScopes: ['ORG'],
  perms: [],
});

/** 仅有 SELF 数据范围的业务员：只能访问本人负责的数据 */
const salesSelf = (orgIds = ['3']): UserContext => ({
  ...staff(orgIds),
  dataScopes: ['SELF'],
});

function scopeWith(prisma: Record<string, unknown>) {
  return new ScopeService(prisma as never);
}

describe('口令策略', () => {
  it('拒绝少于 10 位', () => {
    expect(passwordPolicyError('Ab1!xyz')).toContain('至少 10 位');
  });
  it('拒绝常见口令', () => {
    expect(passwordPolicyError('Equiphare')).not.toBeNull();
  });
  it('拒绝字符种类不足', () => {
    expect(passwordPolicyError('abcdefghij')).toContain('至少三类');
  });
  it('接受四类字符组合', () => {
    expect(passwordPolicyError('Str0ng-Sample!')).toBeNull();
  });
  it('拒绝空白字符', () => {
    expect(passwordPolicyError('Str0ng Sample!')).toContain('空格');
  });
  it('初始口令必须由环境显式提供且符合策略', () => {
    const old = process.env.INITIAL_PASSWORD;
    delete process.env.INITIAL_PASSWORD;
    expect(() => initialPassword()).toThrow('INITIAL_PASSWORD');
    process.env.INITIAL_PASSWORD = 'Short1!';
    expect(() => initialPassword()).toThrow('不符合口令策略');
    process.env.INITIAL_PASSWORD = 'Str0ng-Sample!';
    expect(initialPassword()).toBe('Str0ng-Sample!');
    if (old === undefined) delete process.env.INITIAL_PASSWORD;
    else process.env.INITIAL_PASSWORD = old;
  });
});

describe('审计脱敏', () => {
  it('保留业务编码，掩码手机号与凭据', () => {
    const out = sanitizeAudit({
      orderCode: 'DD202612130001',
      customerCode: 'KH0001',
      phone: '13900000001',
      password: 'secret',
      nested: { token: 'abc', bankAccount: '6222000011112222' },
    }) as Record<string, unknown>;
    expect(out.orderCode).toBe('DD202612130001');
    expect(out.customerCode).toBe('KH0001');
    expect(out.phone).toBe('139****0001');
    expect(out.password).toBe('***');
    const nested = out.nested as Record<string, unknown>;
    expect(nested.token).toBe('***');
    expect(String(nested.bankAccount)).not.toContain('6222000011112222');
  });
  it('数组做长度上限，避免撑爆审计表', () => {
    const out = sanitizeAudit({ ids: Array.from({ length: 100 }, (_, i) => i) }) as { ids: number[] };
    expect(out.ids).toHaveLength(50);
  });
});

describe('JWT 密钥', () => {
  it('缺失或过短时拒绝启动', () => {
    const old = process.env.JWT_SECRET;
    delete process.env.JWT_SECRET;
    expect(() => getJwtSecret()).toThrow('JWT_SECRET');
    process.env.JWT_SECRET = 'short';
    expect(() => getJwtSecret()).toThrow('32');
    process.env.JWT_SECRET = 'x'.repeat(32);
    expect(getJwtSecret()).toHaveLength(32);
    if (old === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = old;
  });
});

describe('出参序列化', () => {
  it('循环引用不会栈溢出，循环处输出 null', () => {
    const file: any = { id: 2n, name: 'a.png' };
    const uploader: any = { id: 1n, name: '张三', files: [file] };
    file.uploader = uploader;
    const out: any = serialize(file);
    expect(out.id).toBe('2');
    expect(out.uploader.name).toBe('张三');
    expect(out.uploader.files[0]).toBeNull();
  });
});

describe('日期与自然月', () => {
  it('DATE 入参用 UTC 零点，避免 MySQL DATE 跨日', () => {
    expect(toDate('2026-12-20')!.toISOString()).toBe('2026-12-20T00:00:00.000Z');
  });
  it('租期月数按自然月切片折算（零头按 天数/dayBase，不按覆盖的日历月数计）', () => {
    expect(proratedMonths('2026-10-01', '2026-12-31')).toBe('3.00');
    // 12 天 + 19 天 = 31 天 = 1.03 个月，而不是 2 个月
    expect(proratedMonths('2026-12-20', '2027-01-19')).toBe('1.03');
  });
});

describe('数据范围', () => {
  it('客户主体不能走组织级断言', async () => {
    const scope = scopeWith({});
    await expect(scope.assertOrg(customer(), '3')).rejects.toMatchObject({ status: 403 });
  });
  it('客户只能断言自己的 customerId', async () => {
    const scope = scopeWith({ crm_customer: { findFirst: vi.fn().mockResolvedValue({ status: 'ADMITTED' }) } });
    await expect(scope.assertCustomer(customer('1'), '2')).rejects.toMatchObject({ status: 403 });
    await expect(scope.assertCustomer(customer('1'), '1')).resolves.toBeUndefined();
  });
  it('业务员越组织访问被拒绝', async () => {
    const scope = scopeWith({
      sys_org: { findMany: vi.fn().mockResolvedValue([]) },
    });
    await expect(scope.assertOrg(staff(['3']), '4')).rejects.toMatchObject({ status: 403 });
  });
  it('订单归属按客户校验，不泄漏其他客户订单', async () => {
    const scope = scopeWith({
      so_order: {
        findFirst: vi.fn().mockResolvedValue({ id: 9n, customer_id: 2n, org_id: 4n }),
      },
    });
    await expect(scope.assertOrder(customer('1'), 9n)).rejects.toMatchObject({ status: 403 });
  });
  it('设备归属对客户采用两步查询，不依赖未定义 relation', async () => {
    const findOrders = vi.fn().mockResolvedValue([{ id: 1n }]);
    const findItems = vi.fn().mockResolvedValue([{ id: 2n }]);
    const scope = scopeWith({
      eq_equipment: { findFirst: vi.fn().mockResolvedValue({ id: 7n, org_id: 4n }) },
      so_order: { findMany: findOrders },
      so_order_equipment: { findFirst: findItems },
    });
    await expect(scope.assertEquipment(customer('1'), 7n)).resolves.toBeTruthy();
    expect(findOrders).toHaveBeenCalled();
    expect(findItems).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ order_id: { in: [1n] } }) }),
    );
  });
  it('客户访问未关联设备被拒绝', async () => {
    const scope = scopeWith({
      eq_equipment: { findFirst: vi.fn().mockResolvedValue({ id: 7n, org_id: 4n }) },
      so_order: { findMany: vi.fn().mockResolvedValue([{ id: 1n }]) },
      so_order_equipment: { findFirst: vi.fn().mockResolvedValue(null) },
    });
    await expect(scope.assertEquipment(customer('1'), 7n)).rejects.toMatchObject({ status: 403 });
  });
});

describe('客户子资源归属（P0-1 越权修复）', () => {
  const customerRow = { id: 1n, org_id: 3n, owner_user_id: 3n, status: 'ADMITTED' };

  it('客户主体不能读取其他客户的档案', async () => {
    const scope = scopeWith({ crm_customer: { findFirst: vi.fn().mockResolvedValue({ ...customerRow, id: 2n }) } });
    await expect(scope.assertCustomerScope(customer('1'), 2n)).rejects.toMatchObject({ status: 403 });
  });

  it('SELF 业务员访问同组织他人客户被拒绝，不能降级为组织级', async () => {
    const scope = scopeWith({ crm_customer: { findFirst: vi.fn().mockResolvedValue({ ...customerRow, owner_user_id: 999n }) } });
    await expect(scope.assertCustomerScope(salesSelf(['3']), 1n)).rejects.toMatchObject({ status: 403 });
  });

  it('SELF 业务员访问本人负责客户通过', async () => {
    const scope = scopeWith({ crm_customer: { findFirst: vi.fn().mockResolvedValue(customerRow) } });
    await expect(scope.assertCustomerScope(salesSelf(['3']), 1n)).resolves.toMatchObject({ id: 1n });
  });

  it('ORG 范围业务员可读同组织客户，跨组织仍被拒绝', async () => {
    const scopeSame = scopeWith({ crm_customer: { findFirst: vi.fn().mockResolvedValue(customerRow) } });
    await expect(scopeSame.assertCustomerScope(staff(['3']), 1n)).resolves.toBeTruthy();
    const scopeOther = scopeWith({
      crm_customer: { findFirst: vi.fn().mockResolvedValue({ ...customerRow, org_id: 4n }) },
      sys_org: { findMany: vi.fn().mockResolvedValue([]) },
    });
    await expect(scopeOther.assertCustomerScope(staff(['3']), 1n)).rejects.toMatchObject({ status: 403 });
  });

  it('客户主体一律不能访问线索', async () => {
    const scope = scopeWith({ crm_lead: { findFirst: vi.fn().mockResolvedValue({ id: 5n, org_id: 3n, submitter_id: 101n }) } });
    await expect(scope.assertLeadScope(customer('1'), 5n)).rejects.toMatchObject({ status: 403 });
  });

  it('线索按报备人收口：非本人报备的线索 SELF 业务员不可读', async () => {
    const scope = scopeWith({ crm_lead: { findFirst: vi.fn().mockResolvedValue({ id: 5n, org_id: 3n, submitter_id: 77n }) } });
    await expect(scope.assertLeadScope(salesSelf(['3']), 5n)).rejects.toMatchObject({ status: 403 });
    const own = scopeWith({ crm_lead: { findFirst: vi.fn().mockResolvedValue({ id: 5n, org_id: 3n, submitter_id: 3n }) } });
    await expect(own.assertLeadScope(salesSelf(['3']), 5n)).resolves.toMatchObject({ id: 5n });
  });

  it('客户分配的目标用户必须在授权组织内', async () => {
    const scope = scopeWith({ sys_user_org: { findMany: vi.fn().mockResolvedValue([{ org_id: 9n }]) } });
    await expect(scope.assertUserInScope(staff(['3']), 55n)).rejects.toMatchObject({ status: 403 });
    const same = scopeWith({ sys_user_org: { findMany: vi.fn().mockResolvedValue([{ org_id: 3n }]) } });
    await expect(same.assertUserInScope(staff(['3']), 55n)).resolves.toBeUndefined();
  });
});

describe('附件魔数校验（P1-7）', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
  const zip = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);

  it('真实 PNG 通过', () => {
    expect(() => assertFileSignature(png, '.png')).not.toThrow();
  });
  it('伪装成 PDF 的脚本被拒绝', () => {
    expect(() => assertFileSignature(Buffer.from('<script>alert(1)</script>'), '.pdf')).toThrow();
  });
  it('docx 按 ZIP 容器校验通过', () => {
    expect(() => assertFileSignature(zip, '.docx')).not.toThrow();
  });
  it('文本附件含二进制内容被拒绝', () => {
    expect(() => assertFileSignature(Buffer.from([0x61, 0x00, 0x62]), '.txt')).toThrow();
  });
});

describe('职责分离（P1-3）', () => {
  const withEnv = (env: Record<string, string>, fn: () => void) => {
    const backup: Record<string, string | undefined> = {};
    for (const k of Object.keys(env)) backup[k] = process.env[k];
    Object.assign(process.env, env);
    try {
      fn();
    } finally {
      for (const [k, v] of Object.entries(backup)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  };

  it('生产环境默认禁止同一人既制单又复核', () => {
    withEnv({ NODE_ENV: 'production' }, () => {
      delete process.env.SOD_ENFORCE;
      expect(() => assertDistinctActor(7n, '7', '不可同一人')).toThrow('不可同一人');
      expect(() => assertDistinctActor(7n, '8', '不可同一人')).not.toThrow();
    });
  });

  it('SOD_ENFORCE=false 时允许一人多岗（需书面例外）', () => {
    withEnv({ NODE_ENV: 'production', SOD_ENFORCE: 'false' }, () => {
      expect(() => assertDistinctActor(7n, '7', '不可同一人')).not.toThrow();
    });
  });

  it('非生产环境默认不阻断演示流程', () => {
    withEnv({ NODE_ENV: 'development' }, () => {
      delete process.env.SOD_ENFORCE;
      expect(() => assertDistinctActor(7n, '7', '不可同一人')).not.toThrow();
    });
  });
});

describe('审计防篡改哈希（P1-7）', () => {
  it('对象键顺序不影响哈希（MySQL JSON 会重排键）', () => {
    expect(stableStringify({ a: 1, b: { c: 2, d: [3, 1] } })).toBe(stableStringify({ b: { d: [3, 1], c: 2 }, a: 1 }));
  });
  it('同一审计内容哈希稳定，字段变化后哈希改变', () => {
    const base = {
      module: 'finance.receipt',
      action: 'CONFIRM',
      targetType: 'st_receipt',
      targetId: '12',
      operatorId: '3',
      before: { status: 'PENDING' },
      after: { status: 'CONFIRMED' },
      ip: '10.0.0.1',
      userAgent: 'vitest',
      traceId: 't-1',
      createdAt: new Date('2026-12-15T02:00:00.000Z'),
    };
    const h1 = auditRowHash(base);
    expect(h1).toHaveLength(64);
    expect(auditRowHash({ ...base })).toBe(h1);
    expect(auditRowHash({ ...base, action: 'REJECT' })).not.toBe(h1);
  });
});

describe('评审第二轮补充：建单表单兜底与单据组织', () => {
  // 通用申请表单要求 content「申请内容」，业务动作自动建单时由标题兜底；
  // 但业务字段（orderCode/totalAmount 等）绝不能被兜底掩盖。
  const svc = new InstanceService({} as never, {} as never, {} as never, {} as never);
  const fill = (schema: unknown, data: Record<string, unknown>, title?: string) =>
    (svc as unknown as { fillDescriptiveFields: (s: unknown, d: Record<string, unknown>, t?: string) => Record<string, unknown> })
      .fillDescriptiveFields(schema, data, title);

  const generic = { fields: [
    { code: 'content', label: '申请内容', required: true },
    { code: 'amount', label: '金额', required: false },
    { code: 'remark', label: '备注', required: false },
  ] };

  it('content/remark 为空时用单据标题兜底，已有值不覆盖', () => {
    const out = fill(generic, { amount: '1.00' }, '押金退款：YJ001');
    expect(out.content).toBe('押金退款：YJ001');
    expect(out.remark).toBe('押金退款：YJ001');
    expect(out.amount).toBe('1.00');
    const keep = fill(generic, { content: '业务填写的原因' }, '标题');
    expect(keep.content).toBe('业务填写的原因');
  });

  it('业务字段不兜底，且无标题时不注入', () => {
    const orderForm = { fields: [{ code: 'orderCode', label: '订单编号', required: true }] };
    const out = fill(orderForm, {}, '租赁订单：DD0001');
    expect(out.orderCode).toBeUndefined();
    const noTitle = fill(generic, {}, undefined);
    expect(noTitle.content).toBeUndefined();
  });
});
