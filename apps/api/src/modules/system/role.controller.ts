import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsArray, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { PrismaService } from '../../common/prisma/prisma.module';
import { AuditService } from '../../common/audit/audit.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Perm } from '../../common/decorators/auth.decorators';
import type { UserContext } from '../../common/auth/user-context';
import { toId } from '../../common/utils/id';
import { BizException } from '../../common/errors/biz.exception';

class RoleDto {
  @IsString() @IsNotEmpty() @MaxLength(64) code!: string;
  @IsString() @IsNotEmpty() @MaxLength(64) name!: string;
  @IsIn(['SELF', 'ORG', 'ORG_AND_CHILD', 'CUSTOM', 'ALL']) dataScope!: string;
  @IsOptional() @IsInt() sort?: number;
  @IsString() @IsOptional() remark?: string;
  @IsOptional() @IsIn(['ENABLED', 'DISABLED']) status?: string;
  @IsOptional() @IsIn(['INTERNAL', 'EXTERNAL']) category?: string;
}

class IdsDto {
  @IsArray() @IsString({ each: true }) ids!: string[];
}

class FieldGrantDto {
  @IsString() @IsNotEmpty() resource!: string;
  @IsArray() items!: Array<{ fieldCode: string; canView: boolean; canEdit: boolean }>;
}

/** 字段权限资源白名单：与 docs/00 及 field-permission.service 保持一致 */
const FIELD_RESOURCES: Record<string, string[]> = {
  equipment: ['lease_in_price', 'supplier_id', 'upstream_contract_id'],
  order: ['gross_profit', 'gross_margin', 'cost_amount'],
  upstream_contract: ['all'],
  settlement_line: ['unit_price', 'system_amount'],
  customer: ['credit_limit', 'bank_account'],
};

@ApiTags('系统-角色权限')
@Controller('system')
export class RoleController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get('roles')
  @Perm('system:role:list')
  @ApiOperation({ summary: '角色列表' })
  async roles() {
    const [roles, userCounts, permCounts, fieldCounts] = await Promise.all([
      this.prisma.sys_role.findMany({ where: { is_deleted: 0 }, orderBy: { sort: 'asc' } }),
      this.prisma.sys_user_role.groupBy({ by: ['role_id'], _count: { _all: true } }),
      this.prisma.sys_role_permission.groupBy({ by: ['role_id'], _count: { _all: true } }),
      this.prisma.sys_role_field.groupBy({ by: ['role_id'], _count: { _all: true } }),
    ]);
    return roles.map((r) => ({
      ...r,
      id: r.id.toString(),
      userCount: userCounts.find((c) => c.role_id === r.id)?._count._all ?? 0,
      permissionCount: permCounts.find((c) => c.role_id === r.id)?._count._all ?? 0,
      fieldCount: fieldCounts.find((c) => c.role_id === r.id)?._count._all ?? 0,
    }));
  }

  @Get('roles/:id')
  @Perm('system:role:list')
  @ApiOperation({ summary: '角色详情（含授权统计）' })
  async roleDetail(@Param('id') id: string) {
    const roleId = toId(id);
    const role = await this.prisma.sys_role.findFirst({ where: { id: roleId, is_deleted: 0 } });
    if (!role) throw BizException.notFound('角色不存在');
    const [userCount, permissionCount, fieldCount] = await Promise.all([
      this.prisma.sys_user_role.count({ where: { role_id: roleId } }),
      this.prisma.sys_role_permission.count({ where: { role_id: roleId } }),
      this.prisma.sys_role_field.count({ where: { role_id: roleId } }),
    ]);
    return { ...role, id: role.id.toString(), userCount, permissionCount, fieldCount };
  }

  @Delete('roles/:id')
  @Perm('system:role:delete')
  @ApiOperation({ summary: '删除角色（内置角色/已分配用户不可删）' })
  async removeRole(@Param('id') id: string, @CurrentUser() user: UserContext) {
    const roleId = toId(id);
    const before = await this.prisma.sys_role.findFirst({ where: { id: roleId, is_deleted: 0 } });
    if (!before) throw BizException.notFound('角色不存在');
    if (before.is_system === 1) throw BizException.param('系统内置角色不能删除');
    const userCount = await this.prisma.sys_user_role.count({ where: { role_id: roleId } });
    if (userCount > 0) throw BizException.param(`角色仍分配给 ${userCount} 名人员，请先解除关联`);
    await this.prisma.$transaction([
      this.prisma.sys_role.update({ where: { id: roleId }, data: { is_deleted: 1, updated_by: BigInt(user.userId) } }),
      this.prisma.sys_role_permission.deleteMany({ where: { role_id: roleId } }),
      this.prisma.sys_role_field.deleteMany({ where: { role_id: roleId } }),
    ]);
    await this.audit.log({
      module: 'system.role',
      action: 'DELETE',
      targetType: 'sys_role',
      targetId: roleId,
      before,
      operator: user,
    });
    return { deleted: true };
  }

  @Post('roles')
  @Perm('system:role:create')
  @ApiOperation({ summary: '新增角色' })
  async createRole(@Body() dto: RoleDto, @CurrentUser() user: UserContext) {
    const exists = await this.prisma.sys_role.findFirst({ where: { code: dto.code, is_deleted: 0 } });
    if (exists) throw BizException.param('角色编码已存在');
    const row = await this.prisma.sys_role.create({
      data: {
        code: dto.code,
        name: dto.name,
        data_scope: dto.dataScope,
        category: dto.category ?? 'INTERNAL',
        sort: dto.sort ?? 0,
        remark: dto.remark,
        created_by: BigInt(user.userId),
      },
    });
    await this.audit.log({
      module: 'system.role',
      action: 'CREATE',
      targetType: 'sys_role',
      targetId: row.id,
      after: row,
      operator: user,
    });
    return { id: row.id.toString() };
  }

  @Put('roles/:id')
  @Perm('system:role:update')
  @ApiOperation({ summary: '修改角色（系统角色不可改编码/数据范围）' })
  async updateRole(@Param('id') id: string, @Body() dto: RoleDto, @CurrentUser() user: UserContext) {
    const roleId = toId(id);
    const before = await this.prisma.sys_role.findFirst({ where: { id: roleId } });
    if (!before) throw BizException.notFound('角色不存在');
    if (before.is_system === 1 && before.code === 'ADMIN' && dto.dataScope !== 'ALL') {
      throw BizException.param('超级管理员角色的数据范围必须为 ALL');
    }
    if (before.is_system === 1 && dto.status === 'DISABLED') {
      throw BizException.param('系统内置角色不能停用');
    }
    const row = await this.prisma.sys_role.update({
      where: { id: roleId },
      data: {
        name: dto.name,
        data_scope: before.is_system === 1 ? before.data_scope : dto.dataScope,
        sort: dto.sort ?? before.sort,
        status: dto.status ?? before.status,
        remark: dto.remark,
        updated_by: BigInt(user.userId),
      },
    });
    await this.audit.log({
      module: 'system.role',
      action: 'UPDATE',
      targetType: 'sys_role',
      targetId: roleId,
      before,
      after: row,
      operator: user,
    });
    return { id: roleId.toString() };
  }

  @Post('roles/:id/permissions')
  @Perm('system:role:grant')
  @ApiOperation({ summary: '分配功能权限（全量覆盖）' })
  async grant(@Param('id') id: string, @Body() dto: IdsDto, @CurrentUser() user: UserContext) {
    const roleId = toId(id);
    const role = await this.prisma.sys_role.findFirst({ where: { id: roleId, is_deleted: 0 } });
    if (!role) throw BizException.notFound('角色不存在');
    const ids = [...new Set(dto.ids.map((pid) => toId(pid).toString()))];
    const perms = await this.prisma.sys_permission.findMany({ where: { id: { in: ids.map((v) => BigInt(v)) } } });
    if (perms.length !== ids.length) throw BizException.param('包含不存在的权限点');
    // 防越权提权：非超管只能把自己已拥有的权限点授予其他角色
    if (!user.isSuper) {
      const owned = new Set(user.perms);
      const escalated = perms.filter((p) => !owned.has(p.code));
      if (escalated.length) throw BizException.param(`不能授予自身未持有的权限：${escalated.map((p) => p.code).join(', ')}`);
    }
    const before = await this.prisma.sys_role_permission.findMany({ where: { role_id: roleId } });
    await this.prisma.$transaction(async (tx) => {
      await tx.sys_role_permission.deleteMany({ where: { role_id: roleId } });
      if (ids.length) {
        await tx.sys_role_permission.createMany({
          data: ids.map((pid) => ({ role_id: roleId, permission_id: BigInt(pid) })),
        });
      }
    });
    await this.audit.log({
      module: 'system.role',
      action: 'GRANT_PERMISSION',
      targetType: 'sys_role',
      targetId: roleId,
      before: { permissionIds: before.map((b) => b.permission_id.toString()) },
      after: { permissionIds: ids },
      operator: user,
    });
    return { id: roleId.toString(), count: ids.length };
  }

  @Post('roles/:id/fields')
  @Perm('system:role:grant')
  @ApiOperation({ summary: '分配字段权限（敏感字段白名单）' })
  async grantFields(@Param('id') id: string, @Body() dto: FieldGrantDto, @CurrentUser() user: UserContext) {
    const roleId = toId(id);
    const role = await this.prisma.sys_role.findFirst({ where: { id: roleId, is_deleted: 0 } });
    if (!role) throw BizException.notFound('角色不存在');
    const allowed = FIELD_RESOURCES[dto.resource];
    if (!allowed) throw BizException.param('未知的字段权限资源');
    const seen = new Set<string>();
    for (const item of dto.items) {
      if (!item || !allowed.includes(item.fieldCode)) throw BizException.param(`资源 ${dto.resource} 不存在字段 ${item?.fieldCode ?? ''}`);
      if (seen.has(item.fieldCode)) throw BizException.param(`字段 ${item.fieldCode} 重复授权`);
      if (item.canEdit && !item.canView) throw BizException.param(`字段 ${item.fieldCode} 可编辑时必须同时可查看`);
      seen.add(item.fieldCode);
    }
    const before = await this.prisma.sys_role_field.findMany({ where: { role_id: roleId, resource: dto.resource } });
    await this.prisma.$transaction(async (tx) => {
      await tx.sys_role_field.deleteMany({ where: { role_id: roleId, resource: dto.resource } });
      if (dto.items.length) {
        await tx.sys_role_field.createMany({
          data: dto.items.map((i) => ({
            role_id: roleId,
            resource: dto.resource,
            field_code: i.fieldCode,
            can_view: i.canView ? 1 : 0,
            can_edit: i.canEdit ? 1 : 0,
          })),
        });
      }
    });
    await this.audit.log({
      module: 'system.role',
      action: 'GRANT_FIELD',
      targetType: 'sys_role',
      targetId: roleId,
      before: { items: before.map((b) => ({ f: b.field_code, v: b.can_view, e: b.can_edit })) },
      after: { resource: dto.resource, items: dto.items },
      operator: user,
    });
    return { id: roleId.toString(), count: dto.items.length };
  }

  @Get('permissions/tree')
  @Perm('system:perm:list')
  @ApiOperation({ summary: '权限点树（菜单 + 按钮）' })
  async permissionTree() {
    const perms = await this.prisma.sys_permission.findMany({ orderBy: [{ sort: 'asc' }, { id: 'asc' }] });
    const nodes = new Map<string, Record<string, unknown>>();
    for (const p of perms) {
      nodes.set(p.id.toString(), {
        id: p.id.toString(),
        parentId: p.parent_id.toString(),
        code: p.code,
        name: p.name,
        type: p.type,
        routePath: p.route_path,
        icon: p.icon,
        sort: p.sort,
        children: [],
      });
    }
    const roots: Record<string, unknown>[] = [];
    for (const node of nodes.values()) {
      const parent = nodes.get(node.parentId as string);
      if (parent) (parent.children as Record<string, unknown>[]).push(node);
      else roots.push(node);
    }
    return roots;
  }

  @Get('roles/:id/users')
  @Perm('system:role:list')
  @ApiOperation({ summary: '角色成员列表' })
  async roleUsers(@Param('id') id: string) {
    const roleId = toId(id);
    const links = await this.prisma.sys_user_role.findMany({ where: { role_id: roleId } });
    const users = await this.prisma.sys_user.findMany({ where: { id: { in: links.map((l) => l.user_id) }, is_deleted: 0 } });
    return users.map((u) => ({ id: u.id.toString(), username: u.username, name: u.name, phone: u.phone, status: u.status, userType: u.user_type }));
  }

  @Post('roles/:id/users')
  @Perm('system:role:member')
  @ApiOperation({ summary: '批量加入角色成员（不改变主组织）' })
  async addRoleUsers(@Param('id') id: string, @Body() dto: IdsDto, @CurrentUser() user: UserContext) {
    const roleId = toId(id);
    const role = await this.prisma.sys_role.findFirst({ where: { id: roleId, is_deleted: 0 } });
    if (!role) throw BizException.notFound('角色不存在');
    const ids = [...new Set(dto.ids)].map((v) => toId(v));
    const existingUsers = await this.prisma.sys_user.findMany({ where: { id: { in: ids }, is_deleted: 0 } });
    if (existingUsers.length !== ids.length) throw BizException.param('包含不存在的人员');
    if (role.code === 'ADMIN' && !user.isSuper) throw BizException.param('只有超级管理员可以调整管理员角色成员');
    const existing = await this.prisma.sys_user_role.findMany({ where: { role_id: roleId, user_id: { in: ids } } });
    const toAdd = ids.filter((x) => !existing.some((e) => e.user_id === x));
    if (toAdd.length) {
      const primaryOrgs = await this.prisma.sys_user_org.findMany({ where: { user_id: { in: toAdd }, is_primary: 1 } });
      await this.prisma.sys_user_role.createMany({
        data: toAdd.map((uid) => ({ user_id: uid, role_id: roleId, org_id: primaryOrgs.find((o) => o.user_id === uid)?.org_id ?? null })),
      });
    }
    await this.audit.log({ module: 'system.role', action: 'ADD_MEMBER', targetType: 'sys_role', targetId: roleId, after: { userIds: ids.map(String) }, operator: user });
    return { added: toAdd.length, skipped: ids.length - toAdd.length };
  }

  @Delete('roles/:id/users/:userId')
  @Perm('system:role:member')
  @ApiOperation({ summary: '移出角色成员（禁止移除自己最后一个管理角色）' })
  async removeRoleUser(@Param('id') id: string, @Param('userId') userId: string, @CurrentUser() user: UserContext) {
    const roleId = toId(id);
    const uid = toId(userId);
    const role = await this.prisma.sys_role.findFirst({ where: { id: roleId, is_deleted: 0 } });
    if (!role) throw BizException.notFound('角色不存在');
    if (role.code === 'ADMIN' && !user.isSuper) throw BizException.param('只有超级管理员可以调整管理员角色成员');
    if (uid === BigInt(user.userId)) {
      const mine = await this.prisma.sys_user_role.findMany({ where: { user_id: uid } });
      if (mine.length <= 1) throw BizException.param('不能移除自己的最后一个角色');
    }
    await this.prisma.sys_user_role.deleteMany({ where: { role_id: roleId, user_id: uid } });
    await this.audit.log({ module: 'system.role', action: 'REMOVE_MEMBER', targetType: 'sys_role', targetId: roleId, before: { userId: userId }, operator: user });
    return { removed: true };
  }

  @Post('roles/:id/copy')
  @Perm('system:role:create')
  @ApiOperation({ summary: '复制角色（含功能权限与字段权限，不含成员）' })
  async copyRole(@Param('id') id: string, @Body() body: { code: string; name: string }, @CurrentUser() user: UserContext) {
    const sourceId = toId(id);
    if (!body.code || !body.name) throw BizException.param('新角色编码与名称必填');
    const source = await this.prisma.sys_role.findFirst({ where: { id: sourceId, is_deleted: 0 } });
    if (!source) throw BizException.notFound('角色不存在');
    const dup = await this.prisma.sys_role.findFirst({ where: { code: body.code, is_deleted: 0 } });
    if (dup) throw BizException.param('角色编码已存在');
    const [perms, fields] = await Promise.all([
      this.prisma.sys_role_permission.findMany({ where: { role_id: sourceId } }),
      this.prisma.sys_role_field.findMany({ where: { role_id: sourceId } }),
    ]);
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.sys_role.create({
        data: { code: body.code, name: body.name, data_scope: source.data_scope, sort: source.sort, remark: `复制自 ${source.name}`, is_system: 0, created_by: BigInt(user.userId) },
      });
      if (perms.length) await tx.sys_role_permission.createMany({ data: perms.map((p) => ({ role_id: created.id, permission_id: p.permission_id })) });
      if (fields.length) await tx.sys_role_field.createMany({ data: fields.map((f) => ({ role_id: created.id, resource: f.resource, field_code: f.field_code, can_view: f.can_view, can_edit: f.can_edit })) });
      return created;
    });
    await this.audit.log({ module: 'system.role', action: 'COPY', targetType: 'sys_role', targetId: row.id, after: { from: source.code, code: row.code }, operator: user });
    return { id: row.id.toString() };
  }

  @Get('roles/:id/permissions')
  @Perm('system:role:list')
  @ApiOperation({ summary: '角色已分配权限点' })
  async rolePermissions(@Param('id') id: string) {
    const rows = await this.prisma.sys_role_permission.findMany({ where: { role_id: toId(id) } });
    return rows.map((r) => r.permission_id.toString());
  }

  @Get('roles/:id/fields')
  @Perm('system:role:list')
  @ApiOperation({ summary: '角色字段权限' })
  async roleFields(@Param('id') id: string) {
    const rows = await this.prisma.sys_role_field.findMany({ where: { role_id: toId(id) } });
    return rows.map((r) => ({
      resource: r.resource,
      fieldCode: r.field_code,
      canView: r.can_view === 1,
      canEdit: r.can_edit === 1,
    }));
  }
}
