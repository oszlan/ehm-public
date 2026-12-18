import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsIn, IsInt, IsNotEmpty, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { PrismaService } from '../../common/prisma/prisma.module';
import { AuditService } from '../../common/audit/audit.service';
import { ScopeService } from '../../common/security/scope.service';
import { BizException } from '../../common/errors/biz.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Perm } from '../../common/decorators/auth.decorators';
import type { UserContext } from '../../common/auth/user-context';
import { toId, toIdOrNull } from '../../common/utils/id';
import { SystemService } from './system.service';

class OrgDto {
  @IsString() @IsNotEmpty({ message: '组织编码不能为空' }) @MaxLength(64) code!: string;
  @IsString() @IsNotEmpty({ message: '组织名称不能为空' }) @MaxLength(128) name!: string;
  @IsString() @IsOptional() parentId?: string;
  @IsString() @IsOptional() type?: string;
  @IsString() @IsOptional() leaderUserId?: string;
  @IsOptional() @IsInt() @Min(0) isAccountingUnit?: number;
  @IsOptional() @IsInt() sort?: number;
  @IsString() @IsOptional() remark?: string;
  @IsOptional() @IsIn(['ENABLED', 'DISABLED']) status?: string;
}

@ApiTags('系统-组织')
@Controller('system/orgs')
export class OrgController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly system: SystemService,
    private readonly audit: AuditService,
    private readonly scope: ScopeService,
  ) {}

  @Get('tree')
  @Perm('system:org:list')
  @ApiOperation({ summary: '组织树' })
  tree() {
    return this.system.orgTree();
  }

  @Get()
  @Perm('system:org:list')
  @ApiOperation({ summary: '组织列表（平铺）' })
  async list(@Query('keyword') keyword?: string, @Query('status') status?: string) {
    const rows = await this.prisma.sys_org.findMany({
      where: {
        is_deleted: 0,
        ...(keyword ? { OR: [{ name: { contains: keyword } }, { code: { contains: keyword } }] } : {}),
        ...(status ? { status } : {}),
      },
      orderBy: [{ sort: 'asc' }, { id: 'asc' }],
    });
    return rows;
  }

  @Get(':id')
  @Perm('system:org:list')
  @ApiOperation({ summary: '组织详情（含人员/客户/设备/订单数量）' })
  async detail(@Param('id') id: string) {
    const orgId = toId(id);
    const org = await this.prisma.sys_org.findFirst({ where: { id: orgId, is_deleted: 0 } });
    if (!org) throw BizException.notFound('组织不存在');
    const descendants = await this.prisma.sys_org.findMany({
      where: { is_deleted: 0, path: { startsWith: `${org.path}${org.id}/` } },
      orderBy: [{ sort: 'asc' }, { id: 'asc' }],
    });
    const scopeIds = [org.id, ...descendants.map((o) => o.id)];
    const [memberLinks, customers, equipments, orders, leader, childLinks] = await Promise.all([
      this.prisma.sys_user_org.findMany({ where: { org_id: { in: scopeIds } }, select: { user_id: true } }),
      this.prisma.crm_customer.count({ where: { org_id: { in: scopeIds }, is_deleted: 0 } }),
      this.prisma.eq_equipment.count({ where: { org_id: { in: scopeIds }, is_deleted: 0 } }),
      this.prisma.so_order.count({ where: { org_id: { in: scopeIds }, is_deleted: 0 } }),
      org.leader_user_id ? this.prisma.sys_user.findUnique({ where: { id: org.leader_user_id } }) : null,
      this.prisma.sys_user_org.findMany({ where: { org_id: { in: descendants.map((o) => o.id) } }, select: { org_id: true, user_id: true } }),
    ]);
    const members = new Set(memberLinks.map((l) => l.user_id.toString())).size;
    const children = descendants
      .filter((o) => o.parent_id === org.id)
      .map((o) => ({
        id: o.id.toString(),
        code: o.code,
        name: o.name,
        type: o.type,
        level: o.level,
        status: o.status,
        isAccountingUnit: o.is_accounting_unit === 1,
        memberCount: new Set(childLinks.filter((l) => l.org_id === o.id).map((l) => l.user_id.toString())).size,
      }));
    return {
      ...org,
      id: org.id.toString(),
      parentId: org.parent_id.toString(),
      leaderUserId: org.leader_user_id?.toString() ?? null,
      leaderName: leader?.name ?? null,
      isAccountingUnit: org.is_accounting_unit === 1,
      stats: { members, customers, equipments, orders },
      children,
      descendantCount: descendants.length,
    };
  }

  @Post()
  @Perm('system:org:create')
  @ApiOperation({ summary: '新增组织' })
  async create(@Body() dto: OrgDto, @CurrentUser() user: UserContext) {
    if (user.type === 'CUSTOMER') throw new BizException(ErrorCode.NO_PERMISSION, '客户账号不能访问系统管理', 403);
    const parentId = toIdOrNull(dto.parentId);
    if (!user.isSuper && parentId) await this.scope.assertOrg(user, parentId);
    const { level, path } = await this.system.assertDepth(parentId);
    const exists = await this.prisma.sys_org.findFirst({ where: { code: dto.code, is_deleted: 0 } });
    if (exists) throw new BizException(ErrorCode.PARAM_INVALID, '组织编码已存在');
    if (!['GROUP', 'COMPANY', 'PROJECT'].includes(dto.type ?? 'COMPANY')) {
      throw new BizException(ErrorCode.PARAM_INVALID, '组织类型不合法');
    }
    if (dto.leaderUserId) {
      const leader = await this.prisma.sys_user.findFirst({ where: { id: toId(dto.leaderUserId), is_deleted: 0 } });
      if (!leader) throw new BizException(ErrorCode.PARAM_INVALID, '负责人不存在');
    }
    const row = await this.prisma.sys_org.create({
      data: {
        parent_id: parentId ?? 0n,
        path,
        level,
        code: dto.code,
        name: dto.name,
        type: dto.type ?? 'COMPANY',
        leader_user_id: toIdOrNull(dto.leaderUserId),
        is_accounting_unit: dto.isAccountingUnit ?? 0,
        sort: dto.sort ?? 0,
        remark: dto.remark,
        created_by: BigInt(user.userId),
      },
    });
    await this.audit.log({
      module: 'system.org',
      action: 'CREATE',
      targetType: 'sys_org',
      targetId: row.id,
      after: row,
      operator: user,
    });
    return { id: row.id.toString() };
  }

  @Put(':id')
  @Perm('system:org:update')
  @ApiOperation({ summary: '修改组织' })
  async update(@Param('id') id: string, @Body() dto: OrgDto, @CurrentUser() user: UserContext) {
    if (user.type === 'CUSTOMER') throw new BizException(ErrorCode.NO_PERMISSION, '客户账号不能访问系统管理', 403);
    const orgId = toId(id);
    const before = await this.prisma.sys_org.findFirst({ where: { id: orgId, is_deleted: 0 } });
    if (!before) throw BizException.notFound('组织不存在');
    if (!user.isSuper) await this.scope.assertOrg(user, orgId);
    if (dto.code !== before.code) throw new BizException(ErrorCode.PARAM_INVALID, '组织编码创建后不可修改');
    if (toIdOrNull(dto.parentId) !== null && toIdOrNull(dto.parentId) !== before.parent_id) {
      throw new BizException(ErrorCode.PARAM_INVALID, '暂不支持调整上级组织，请新建组织后迁移人员');
    }
    if (dto.leaderUserId) {
      const leader = await this.prisma.sys_user.findFirst({ where: { id: toId(dto.leaderUserId), is_deleted: 0 } });
      if (!leader) throw new BizException(ErrorCode.PARAM_INVALID, '负责人不存在');
    }
    const row = await this.prisma.sys_org.update({
      where: { id: orgId },
      data: {
        name: dto.name,
        type: dto.type ?? before.type,
        leader_user_id: dto.leaderUserId ? toId(dto.leaderUserId) : before.leader_user_id,
        is_accounting_unit: dto.isAccountingUnit ?? before.is_accounting_unit,
        sort: dto.sort ?? before.sort,
        status: dto.status ?? before.status,
        remark: dto.remark ?? before.remark,
        updated_by: BigInt(user.userId),
      },
    });
    await this.audit.log({
      module: 'system.org',
      action: 'UPDATE',
      targetType: 'sys_org',
      targetId: orgId,
      before,
      after: row,
      operator: user,
    });
    return { id: row.id.toString() };
  }

  @Delete(':id')
  @Perm('system:org:delete')
  @ApiOperation({ summary: '删除组织（软删除）' })
  async remove(@Param('id') id: string, @CurrentUser() user: UserContext) {
    if (user.type === 'CUSTOMER') throw new BizException(ErrorCode.NO_PERMISSION, '客户账号不能访问系统管理', 403);
    const orgId = toId(id);
    const before = await this.prisma.sys_org.findFirst({ where: { id: orgId, is_deleted: 0 } });
    if (!before) throw BizException.notFound('组织不存在');
    if (!user.isSuper) await this.scope.assertOrg(user, orgId);
    await this.system.assertNoChild(orgId);
    await this.prisma.sys_org.update({ where: { id: orgId }, data: { is_deleted: 1, updated_by: BigInt(user.userId) } });
    await this.audit.log({
      module: 'system.org',
      action: 'DELETE',
      targetType: 'sys_org',
      targetId: orgId,
      before,
      operator: user,
    });
    return { deleted: true };
  }
}
