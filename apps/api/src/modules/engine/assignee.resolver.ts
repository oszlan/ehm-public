import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.module';
import type { AssigneeConfig, FlowNode } from './engine.types';

export interface ResolvedAssignee {
  id: string;
  type: 'INTERNAL' | 'STAFF' | 'CUSTOMER';
  name: string;
}

export interface ResolveContext {
  billId: bigint;
  orgId: bigint;
  customerId: bigint | null;
  refType: string;
  refId: bigint | null;
  initiatorId: bigint;
  initiatorType: 'INTERNAL' | 'STAFF' | 'CUSTOMER';
  formData: Record<string, unknown>;
}

/**
 * 审批人解析（docs/04 3.3）。解析为空时返回空数组，由引擎跳过节点并告警，禁止卡死流程。
 */
@Injectable()
export class AssigneeResolver {
  constructor(private readonly prisma: PrismaService) {}

  async resolve(node: FlowNode, ctx: ResolveContext): Promise<ResolvedAssignee[]> {
    const cfg = node.assignee;
    if (!cfg) return [];
    switch (cfg.type) {
      case 'USER':
        return this.usersByIds((cfg.userIds ?? []).map((id) => BigInt(id)));

      case 'ROLE': {
        const codes = (cfg.code ?? '')
          .split(',')
          .map((c) => c.trim())
          .filter(Boolean);
        if (!codes.length) return [];
        const groups = await Promise.all(codes.map((c) => this.usersByRole(c, ctx.orgId)));
        const seen = new Set<string>();
        return groups.flat().filter((u) => (seen.has(u.id) ? false : (seen.add(u.id), true)));
      }

      case 'ORG_LEADER':
      case 'INITIATOR_LEADER':
        return this.orgLeader(ctx.orgId);

      case 'ORDER_OWNER': {
        if (ctx.refType !== 'ORDER' || !ctx.refId) return [];
        const order = await this.prisma.so_order.findFirst({ where: { id: ctx.refId } });
        if (!order?.owner_user_id) return [];
        return this.usersByIds([order.owner_user_id]);
      }

      case 'FIELD_USER': {
        const raw = ctx.formData[cfg.field ?? ''];
        if (!raw) return [];
        return this.usersByIds([BigInt(String(raw))]);
      }

      case 'CUSTOMER_ADMIN': {
        if (!ctx.customerId) return [];
        const contact = await this.prisma.crm_contact.findFirst({
          where: { customer_id: ctx.customerId, role: 'ADMIN', status: 'ENABLED', is_deleted: 0 },
        });
        return contact ? [{ id: contact.id.toString(), type: 'CUSTOMER', name: contact.name }] : [];
      }

      case 'CUSTOMER_CONTACT':
        if (ctx.initiatorType !== 'CUSTOMER') return [];
        return [{ id: ctx.initiatorId.toString(), type: 'CUSTOMER', name: '客户发起人' }];

      case 'EQUIPMENT_MANAGER':
        return this.usersByRole('OPS', ctx.orgId);

      default:
        return [];
    }
  }

  private async usersByIds(ids: bigint[]): Promise<ResolvedAssignee[]> {
    if (!ids.length) return [];
    const users = await this.prisma.sys_user.findMany({ where: { id: { in: ids }, status: 'ENABLED', is_deleted: 0 } });
    return users.map((u) => ({
      id: u.id.toString(),
      type: u.user_type === 'STAFF' ? ('STAFF' as const) : ('INTERNAL' as const),
      name: u.name,
    }));
  }

  /**
   * 角色用户：必须与单据所属组织在同一上下级链上（本组织 / 上级组织 / 下级组织）。
   * - 上级：总部为根组织，任何「总部建单」都能落到具体项目部/区域公司的角色人；
   * - 下级：单据落在区域/项目组织时，仍可由其下属组织对应角色审批；
   * - 跨分支（兄弟组织）仍然排除，避免越权审批。
   */
  private async usersByRole(roleCode: string, orgId: bigint): Promise<ResolvedAssignee[]> {
    const role = await this.prisma.sys_role.findFirst({ where: { code: roleCode, status: 'ENABLED', is_deleted: 0 } });
    if (!role) return [];
    const links = await this.prisma.sys_user_role.findMany({ where: { role_id: role.id } });
    if (!links.length) return [];

    const org = await this.prisma.sys_org.findFirst({ where: { id: orgId } });
    const allowed = new Set<string>();
    if (org) {
      // 上级链：从 path 中逐级取祖先
      for (const s of org.path.split('/').filter(Boolean)) {
        try {
          allowed.add(BigInt(s).toString());
        } catch {
          /* 路径中非数字段忽略 */
        }
      }
      allowed.add(org.id.toString());
      // 下级链：path 以本组织 path 开头的全部组织
      const descendants = await this.prisma.sys_org.findMany({
        where: { path: { startsWith: org.path } },
        select: { id: true },
      });
      descendants.forEach((d) => allowed.add(d.id.toString()));
    }
    // 禁止在上下级链内无人时回退到全公司同角色：跨分支审批可能造成越权审批。
    // 确实需要集团兜底时，应通过 sys_user_role.org_id=0 显式配置集团角色。
    const scoped = links.filter((l) => !l.org_id || allowed.has(l.org_id.toString()) || l.org_id === 0n);
    const userIds = [...new Set(scoped.map((l) => l.user_id))];
    const users = await this.prisma.sys_user.findMany({
      where: { id: { in: userIds }, status: 'ENABLED', is_deleted: 0 },
    });
    return users.map((u) => ({
      id: u.id.toString(),
      type: u.user_type === 'STAFF' ? ('STAFF' as const) : ('INTERNAL' as const),
      name: u.name,
    }));
  }

  private async orgLeader(orgId: bigint): Promise<ResolvedAssignee[]> {
    let current = await this.prisma.sys_org.findFirst({ where: { id: orgId } });
    for (let i = 0; i < 5 && current; i += 1) {
      if (current.leader_user_id) return this.usersByIds([current.leader_user_id]);
      if (!current.parent_id || current.parent_id === 0n) break;
      current = await this.prisma.sys_org.findFirst({ where: { id: current.parent_id } });
    }
    return [];
  }
}
