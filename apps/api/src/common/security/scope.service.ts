import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.module';
import { BizException } from '../errors/biz.exception';
import { ErrorCode } from '../errors/error-codes';
import type { UserContext } from '../auth/user-context';

export interface ScopeOptions {
  /** 组织字段，默认 org_id；无组织字段的表传 null */
  orgField?: string | null;
  /** 归属人字段，默认 owner_user_id；线索表用 submitter_id */
  ownerField?: string | null;
  /** 客户字段：CUSTOMER 主体强制按 customer_id 过滤 */
  customerField?: string | null;
  /** 无归属人字段的共享资源（设备、结算、工时）：SELF 范围按组织兜底 */
  selfAsOrg?: boolean;
}

/**
 * 数据范围（docs/00 5.2）：SELF / ORG / ORG_AND_CHILD / CUSTOM / ALL，多角色取并集。
 * 约定：业务查询必须调用本服务生成 where 片段，禁止各 Service 自行拼接组织条件。
 */
@Injectable()
export class ScopeService {
  constructor(private readonly prisma: PrismaService) {}

  async orgAndChildIds(orgIds: string[]): Promise<string[]> {
    if (!orgIds.length) return [];
    const roots = await this.prisma.sys_org.findMany({
      where: { id: { in: orgIds.map((id) => BigInt(id)) }, is_deleted: 0 },
    });
    const prefixes = roots.map((r) => `${r.path}${r.id}/`);
    if (!prefixes.length) return orgIds;
    const children = await this.prisma.sys_org.findMany({
      where: { is_deleted: 0, OR: prefixes.map((p) => ({ path: { startsWith: p } })) },
    });
    return [...new Set([...orgIds, ...children.map((c) => c.id.toString())])];
  }

  async customOrgIds(user: UserContext): Promise<string[]> {
    if (!user.roleCodes.length) return [];
    const roles = await this.prisma.sys_role.findMany({ where: { code: { in: user.roleCodes } } });
    if (!roles.length) return [];
    const rows = await this.prisma.sys_role_org.findMany({ where: { role_id: { in: roles.map((r) => r.id) } } });
    return [...new Set(rows.map((r) => r.org_id.toString()))];
  }

  /** 生成 Prisma where 片段；返回空对象表示不过滤 */
  async where(user: UserContext, opts: ScopeOptions = {}): Promise<Record<string, unknown>> {
    const orgField = opts.orgField === undefined ? 'org_id' : opts.orgField;
    const ownerField = opts.ownerField === undefined ? 'owner_user_id' : opts.ownerField;
    const customerField = opts.customerField === undefined ? 'customer_id' : opts.customerField;
    const selfAsOrg = opts.selfAsOrg === true;

    if (user.type === 'CUSTOMER') {
      if (!customerField || !user.customerId) {
        throw new BizException(ErrorCode.DATA_SCOPE_DENIED, '客户只能访问本人数据', 403);
      }
      return { [customerField]: BigInt(user.customerId) };
    }

    if (user.isSuper || user.dataScopes.includes('ALL')) return {};

    const ors: Record<string, unknown>[] = [];
    for (const scope of user.dataScopes) {
      if (scope === 'SELF' && ownerField) ors.push({ [ownerField]: BigInt(user.userId) });
      if (scope === 'SELF' && !ownerField && selfAsOrg && orgField && user.orgIds.length) {
        ors.push({ [orgField]: { in: user.orgIds.map((id) => BigInt(id)) } });
      }
      if (scope === 'ORG' && orgField && user.orgIds.length) {
        ors.push({ [orgField]: { in: user.orgIds.map((id) => BigInt(id)) } });
      }
      if (scope === 'ORG_AND_CHILD' && orgField && user.orgIds.length) {
        const ids = await this.orgAndChildIds(user.orgIds);
        ors.push({ [orgField]: { in: ids.map((id) => BigInt(id)) } });
      }
      if (scope === 'CUSTOM' && orgField) {
        const ids = await this.customOrgIds(user);
        if (ids.length) ors.push({ [orgField]: { in: ids.map((id) => BigInt(id)) } });
      }
    }
    if (!ors.length) throw new BizException(ErrorCode.DATA_SCOPE_DENIED, '无可访问数据范围', 403);
    return { OR: ors };
  }

  /** 单条数据校验：不属于数据范围直接 403。客户身份不得使用本方法，必须使用 assertCustomer/资源断言。 */
  async assertOrg(user: UserContext, orgId: string | number | bigint | null | undefined) {
    if (user.type === 'CUSTOMER') {
      throw new BizException(ErrorCode.DATA_SCOPE_DENIED, '客户只能访问本人数据', 403);
    }
    if (user.isSuper || user.dataScopes.includes('ALL')) return;
    if (!orgId) throw new BizException(ErrorCode.DATA_SCOPE_DENIED, '数据缺少组织归属', 403);
    const idStr = orgId.toString();
    if (user.orgIds.includes(idStr)) return;
    if (user.dataScopes.includes('ORG_AND_CHILD')) {
      const ids = await this.orgAndChildIds(user.orgIds);
      if (ids.includes(idStr)) return;
    }
    throw new BizException(ErrorCode.DATA_SCOPE_DENIED, '无权访问其他组织的数据', 403);
  }

  /** 当前用户可见设备 ID（客户按订单关联，内部按数据范围） */
  async equipmentIds(user: UserContext): Promise<bigint[]> {
    if (user.type === 'CUSTOMER') {
      const orders = await this.prisma.so_order.findMany({
        where: { customer_id: BigInt(user.customerId ?? '0'), is_deleted: 0, status: { notIn: ['CLOSED', 'CANCELLED'] } },
        select: { id: true },
      });
      if (!orders.length) return [];
      const rows = await this.prisma.so_order_equipment.findMany({
        where: { is_deleted: 0, order_id: { in: orders.map((o) => o.id) } },
        select: { equipment_id: true },
      });
      return [...new Set(rows.map((r) => r.equipment_id))];
    }
    const scopeWhere = await this.where(user, { ownerField: null, selfAsOrg: true });
    const rows = await this.prisma.eq_equipment.findMany({ where: { is_deleted: 0, ...scopeWhere }, select: { id: true } });
    return rows.map((r) => r.id);
  }

  /** 当前用户可见订单 ID（客户按 customer_id，内部按数据范围） */
  async orderIds(user: UserContext): Promise<bigint[]> {
    const where = user.type === 'CUSTOMER'
      ? { customer_id: BigInt(user.customerId ?? '0'), is_deleted: 0 }
      : { is_deleted: 0, ...(await this.where(user, {})) };
    const rows = await this.prisma.so_order.findMany({ where, select: { id: true } });
    return rows.map((r) => r.id);
  }

  /** 客户单条归属校验：客户主体必须与 customerId 完全一致，内部主体不做额外限制；冻结/禁用/注销后即时收回客户侧访问 */
  async assertCustomer(user: UserContext, customerId: string | number | bigint | null | undefined) {
    if (user.type !== 'CUSTOMER') return;
    if (!customerId || !user.customerId || customerId.toString() !== user.customerId) {
      throw new BizException(ErrorCode.DATA_SCOPE_DENIED, '无权访问其他客户的数据', 403);
    }
    const customer = await this.prisma.crm_customer.findFirst({
      where: { id: BigInt(customerId.toString()), is_deleted: 0 },
      select: { status: true },
    });
    if (customer && !['ADMITTED'].includes(customer.status)) {
      throw new BizException(ErrorCode.ACCOUNT_DISABLED, '客户档案已被冻结/停用/注销，请联系后台解除后再使用', 403);
    }
  }

  /**
   * 客户资源统一归属断言：客户档案及其联系人、跟进、附件、矿区、合同、订单等子资源必须复用本方法，
   * 禁止子资源接口只校验功能权限后按 ID 直查。
   *
   * - 客户主体：必须与登录客户的 customerId 完全一致；
   * - 内部用户：先按组织范围（ORG / ORG_AND_CHILD / CUSTOM / ALL）判断；
   * - 仅 SELF 范围的业务员：必须同时是该客户的归属业务员（owner_user_id），
   *   否则同组织内可越权读取他人客户，属对象级越权。
   */
  async assertCustomerScope(
    user: UserContext,
    customerId: bigint | string | number | null | undefined,
    label = '客户',
  ): Promise<{ id: bigint; org_id: bigint | null; owner_user_id: bigint | null; status: string }> {
    if (!customerId) throw new BizException(ErrorCode.DATA_SCOPE_DENIED, `无权访问该${label}`, 403);
    const customer = await this.prisma.crm_customer.findFirst({
      where: { id: BigInt(customerId.toString()), is_deleted: 0 },
      select: { id: true, org_id: true, owner_user_id: true, status: true },
    });
    if (!customer) throw BizException.notFound(`${label}不存在`);
    if (user.type === 'CUSTOMER') {
      await this.assertCustomer(user, customerId);
      return customer;
    }
    await this.assertOrg(user, customer.org_id);
    if (this.isSelfOnly(user) && customer.owner_user_id?.toString() !== user.userId) {
      throw new BizException(ErrorCode.DATA_SCOPE_DENIED, `无权访问非本人负责的${label}`, 403);
    }
    return customer;
  }

  /** 线索归属：内部按组织范围，SELF-only 业务员只能访问本人报备的线索；客户主体一律拒绝。 */
  async assertLeadScope(user: UserContext, leadId: bigint, label = '线索') {
    if (user.type === 'CUSTOMER') {
      throw new BizException(ErrorCode.DATA_SCOPE_DENIED, '客户不能访问线索', 403);
    }
    const lead = await this.prisma.crm_lead.findFirst({ where: { id: leadId, is_deleted: 0 } });
    if (!lead) throw BizException.notFound(`${label}不存在`);
    await this.assertOrg(user, lead.org_id);
    if (this.isSelfOnly(user) && lead.submitter_id?.toString() !== user.userId) {
      throw new BizException(ErrorCode.DATA_SCOPE_DENIED, `无权访问非本人报备的${label}`, 403);
    }
    return lead;
  }

  /** 目标用户是否落在操作人的授权组织集合内（客户分配、转派、审批人指派等写操作使用）。 */
  async assertUserInScope(user: UserContext, targetUserId: bigint, label = '目标用户') {
    if (user.type === 'CUSTOMER') {
      throw new BizException(ErrorCode.DATA_SCOPE_DENIED, '客户不能执行人员指派', 403);
    }
    if (user.isSuper || user.dataScopes.includes('ALL')) return;
    const links = await this.prisma.sys_user_org.findMany({ where: { user_id: targetUserId }, select: { org_id: true } });
    if (!links.length) throw new BizException(ErrorCode.DATA_SCOPE_DENIED, `${label}未归属任何组织`, 403);
    let allowed = user.orgIds.slice();
    if (user.dataScopes.includes('ORG_AND_CHILD')) allowed = await this.orgAndChildIds(user.orgIds);
    if (user.dataScopes.includes('CUSTOM')) {
      allowed = [...new Set([...allowed, ...(await this.customOrgIds(user))])];
    }
    if (!links.some((l) => allowed.includes(l.org_id.toString()))) {
      throw new BizException(ErrorCode.DATA_SCOPE_DENIED, `${label}不在您的授权组织范围内`, 403);
    }
  }

  /** 仅"本人"范围的内部用户（业务员）：单条记录必须归属本人，列表按归属人收口 */
  isSelfOnly(user: UserContext): boolean {
    if (user.type === 'CUSTOMER') return false;
    if (user.isSuper || user.dataScopes.includes('ALL')) return false;
    return !user.dataScopes.some((s) => s === 'ORG' || s === 'ORG_AND_CHILD' || s === 'CUSTOM');
  }

  /**
   * 按订单收口的范围片段（工时、结算单等通过 order_id 归属的数据）。
   * SELF-only 用户只能看到归属本人的订单；其他内部范围与客户沿用订单表的范围。
   */
  async orderScope(user: UserContext): Promise<Record<string, unknown>> {
    if (user.type !== 'CUSTOMER' && this.isSelfOnly(user)) {
      return { owner_user_id: BigInt(user.userId) };
    }
    return this.where(user, {});
  }

  /** 订单归属：客户按 customer_id，内部按 org_id；仅有 SELF 范围的业务员必须是订单归属人 */
  async assertOrder(user: UserContext, orderId: bigint) {
    const order = await this.prisma.so_order.findFirst({ where: { id: orderId, is_deleted: 0 } });
    if (!order) throw BizException.notFound('订单不存在');
    if (user.type === 'CUSTOMER') await this.assertCustomer(user, order.customer_id);
    else {
      await this.assertOrg(user, order.org_id);
      if (this.isSelfOnly(user) && order.owner_user_id?.toString() !== user.userId) {
        throw new BizException(ErrorCode.DATA_SCOPE_DENIED, '无权访问非本人负责的订单', 403);
      }
    }
    return order;
  }

  /** 合同归属：客户按 customer_id，内部按 org_id；SELF-only 业务员仅限本人客户的合同 */
  async assertContract(user: UserContext, contractId: bigint) {
    const contract = await this.prisma.ct_contract.findFirst({ where: { id: contractId, is_deleted: 0 } });
    if (!contract) throw BizException.notFound('合同不存在');
    if (user.type === 'CUSTOMER') await this.assertCustomer(user, contract.customer_id);
    else {
      await this.assertOrg(user, contract.org_id);
      if (this.isSelfOnly(user)) {
        const owned = await this.prisma.crm_customer.findFirst({ where: { id: contract.customer_id, owner_user_id: BigInt(user.userId), is_deleted: 0 }, select: { id: true } });
        if (!owned) throw new BizException(ErrorCode.DATA_SCOPE_DENIED, '无权访问非本人客户的合同', 403);
      }
    }
    return contract;
  }

  /** 设备归属：客户只能看自己有效订单关联的设备，内部按 org_id */
  async assertEquipment(user: UserContext, equipmentId: bigint) {
    const equipment = await this.prisma.eq_equipment.findFirst({ where: { id: equipmentId, is_deleted: 0 } });
    if (!equipment) throw BizException.notFound('设备不存在');
    if (user.type === 'CUSTOMER') {
      const orders = await this.prisma.so_order.findMany({
        where: { customer_id: BigInt(user.customerId ?? '0'), is_deleted: 0, status: { notIn: ['CLOSED', 'CANCELLED'] } },
        select: { id: true },
      });
      if (!orders.length) throw new BizException(ErrorCode.DATA_SCOPE_DENIED, '无权查看该设备', 403);
      const linked = await this.prisma.so_order_equipment.findFirst({
        where: {
          equipment_id: equipmentId,
          is_deleted: 0,
          order_id: { in: orders.map((o) => o.id) },
        },
        select: { id: true },
      });
      if (!linked) throw new BizException(ErrorCode.DATA_SCOPE_DENIED, '无权查看该设备', 403);
    } else {
      await this.assertOrg(user, equipment.org_id);
    }
    return equipment;
  }

  /** 财务单据归属：应收/收款/押金/发票均按客户或组织校验；SELF-only 业务员仅限归属本人客户的单据 */
  async assertFinanceRow(
    user: UserContext,
    row: { customer_id?: bigint | null; org_id?: bigint | null } | null,
    label = '财务单据',
  ) {
    if (!row) throw BizException.notFound(`${label}不存在`);
    if (user.type === 'CUSTOMER') await this.assertCustomer(user, row.customer_id);
    else {
      await this.assertOrg(user, row.org_id);
      if (this.isSelfOnly(user)) await this.assertOwnedCustomer(user, row.customer_id, label);
    }
  }

  /** SELF-only 业务员只能操作归属本人客户的数据 */
  async assertOwnedCustomer(user: UserContext, customerId: bigint | null | undefined, label = '数据') {
    if (!customerId) throw new BizException(ErrorCode.DATA_SCOPE_DENIED, `无权访问该${label}`, 403);
    const owned = await this.prisma.crm_customer.findFirst({ where: { id: customerId, owner_user_id: BigInt(user.userId), is_deleted: 0 }, select: { id: true } });
    if (!owned) throw new BizException(ErrorCode.DATA_SCOPE_DENIED, `无权访问非本人客户的${label}`, 403);
  }

  async assertOwnerOrOrg(
    user: UserContext,
    row: { org_id: bigint | number | string; owner_user_id?: bigint | null } | null,
    action = '访问',
  ) {
    if (!row) throw BizException.notFound();
    if (user.type === 'CUSTOMER') {
      throw new BizException(ErrorCode.DATA_SCOPE_DENIED, '客户只能访问本人数据', 403);
    }
    if (user.isSuper || user.dataScopes.includes('ALL')) return;
    // SELF-only 必须命中归属人，不能仅凭同组织放行，否则等同把 SELF 降级为 ORG。
    if (this.isSelfOnly(user)) {
      if (row.owner_user_id?.toString() === user.userId) return;
      throw new BizException(ErrorCode.DATA_SCOPE_DENIED, `无权${action}非本人负责的数据`, 403);
    }
    await this.assertOrg(user, row.org_id);
  }
}
