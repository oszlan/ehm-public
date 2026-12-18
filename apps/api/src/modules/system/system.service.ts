import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.module';
import { BizException } from '../../common/errors/biz.exception';
import { ErrorCode } from '../../common/errors/error-codes';

export interface OrgNode {
  id: string;
  parentId: string;
  code: string;
  name: string;
  type: string;
  level: number;
  path: string;
  leaderUserId: string | null;
  leaderName: string | null;
  isAccountingUnit: boolean;
  status: string;
  memberCount: number;
  children: OrgNode[];
}

/** 系统域通用逻辑：组织树、角色授权同步 */
@Injectable()
export class SystemService {
  constructor(private readonly prisma: PrismaService) {}

  async orgTree(): Promise<OrgNode[]> {
    const [orgs, memberCounts, users] = await Promise.all([
      this.prisma.sys_org.findMany({ where: { is_deleted: 0 }, orderBy: [{ sort: 'asc' }, { id: 'asc' }] }),
      this.prisma.sys_user_org.groupBy({ by: ['org_id'], _count: { _all: true } }),
      this.prisma.sys_user.findMany({ where: { is_deleted: 0 }, select: { id: true, name: true } }),
    ]);
    const nodes = new Map<string, OrgNode>();
    for (const o of orgs) {
      nodes.set(o.id.toString(), {
        id: o.id.toString(),
        parentId: o.parent_id.toString(),
        code: o.code,
        name: o.name,
        type: o.type,
        level: o.level,
        path: o.path,
        leaderUserId: o.leader_user_id?.toString() ?? null,
        leaderName: users.find((u) => u.id === o.leader_user_id)?.name ?? null,
        isAccountingUnit: o.is_accounting_unit === 1,
        status: o.status,
        memberCount: memberCounts.find((m) => m.org_id === o.id)?._count._all ?? 0,
        children: [],
      });
    }
    const roots: OrgNode[] = [];
    for (const node of nodes.values()) {
      const parent = nodes.get(node.parentId);
      if (parent && node.parentId !== '0') parent.children.push(node);
      else roots.push(node);
    }
    return roots;
  }

  /** 组织层级最多 5 层（用户明确要求） */
  async assertDepth(parentId: bigint | null) {
    if (!parentId) return { level: 1, path: '/' };
    const parent = await this.prisma.sys_org.findFirst({ where: { id: parentId, is_deleted: 0 } });
    if (!parent) throw BizException.notFound('上级组织不存在');
    if (parent.level >= 5) throw new BizException(ErrorCode.PARAM_INVALID, '组织层级最多 5 层');
    return { level: parent.level + 1, path: `${parent.path}${parent.id}/` };
  }

  async assertNoChild(orgId: bigint) {
    const child = await this.prisma.sys_org.findFirst({ where: { parent_id: orgId, is_deleted: 0 } });
    if (child) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '存在下级组织，不能删除');
    const [user, customer, equipment, order] = await Promise.all([
      this.prisma.sys_user_org.findFirst({ where: { org_id: orgId } }),
      this.prisma.crm_customer.findFirst({ where: { org_id: orgId, is_deleted: 0 } }),
      this.prisma.eq_equipment.findFirst({ where: { org_id: orgId, is_deleted: 0 } }),
      this.prisma.so_order.findFirst({ where: { org_id: orgId, is_deleted: 0 } }),
    ]);
    if (user) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '组织下存在人员，不能删除');
    if (customer) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '组织下存在客户档案，不能删除');
    if (equipment) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '组织下存在设备台账，不能删除');
    if (order) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '组织下存在租赁订单，不能删除');
  }

  async replaceUserRoles(userId: bigint, roleIds: bigint[], orgId: bigint | null) {
    await this.prisma.$transaction(async (tx) => {
      await tx.sys_user_role.deleteMany({ where: { user_id: userId } });
      if (roleIds.length) {
        await tx.sys_user_role.createMany({
          data: roleIds.map((roleId) => ({ user_id: userId, role_id: roleId, org_id: orgId })),
        });
      }
    });
  }

  async replaceUserOrgs(userId: bigint, orgIds: bigint[], primaryOrgId: bigint | null) {
    await this.prisma.$transaction(async (tx) => {
      await tx.sys_user_org.deleteMany({ where: { user_id: userId } });
      if (orgIds.length) {
        await tx.sys_user_org.createMany({
          data: [...new Set(orgIds.map((o) => o.toString()))].map((o) => ({
            user_id: userId,
            org_id: BigInt(o),
            is_primary: primaryOrgId && BigInt(o) === primaryOrgId ? 1 : 0,
          })),
        });
      }
    });
  }
}
