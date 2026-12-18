import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayNotEmpty, IsArray, IsEmail, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { PrismaService } from '../../common/prisma/prisma.module';
import { AuditService } from '../../common/audit/audit.service';
import { ScopeService } from '../../common/security/scope.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Perm } from '../../common/decorators/auth.decorators';
import type { UserContext } from '../../common/auth/user-context';
import { hashPassword, initialPassword, passwordPolicyError } from '../../common/auth/password';
import { PageQueryDto, pageResult } from '../../common/dto/page.dto';
import { toId, toIdOrNull } from '../../common/utils/id';
import { BizException } from '../../common/errors/biz.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { SystemService } from './system.service';

class CreateUserDto {
  @IsString() @IsNotEmpty() @MaxLength(64) username!: string;
  @IsString() @IsNotEmpty() @MaxLength(64) name!: string;
  @IsString() @IsOptional() @MaxLength(64) password?: string;
  @IsString() @IsOptional() phone?: string;
  @IsOptional() @IsEmail({}, { message: '邮箱格式不正确' }) email?: string;
  @IsOptional() @IsIn(['INTERNAL', 'STAFF']) userType?: 'INTERNAL' | 'STAFF';
  @IsOptional() @IsInt() isSuper?: number;
  @IsArray() @ArrayNotEmpty({ message: '至少选择一个组织' }) @IsString({ each: true }) orgIds!: string[];
  @IsString() primaryOrgId!: string;
  @IsArray() @IsString({ each: true }) roleIds!: string[];
  @IsString() @IsOptional() remark?: string;
}

class UpdateUserDto {
  @IsString() @IsNotEmpty() @MaxLength(64) name!: string;
  @IsString() @IsOptional() phone?: string;
  @IsOptional() @IsEmail({}, { message: '邮箱格式不正确' }) email?: string;
  @IsOptional() @IsIn(['INTERNAL', 'STAFF']) userType?: 'INTERNAL' | 'STAFF';
  @IsArray() @IsString({ each: true }) orgIds!: string[];
  @IsString() primaryOrgId!: string;
  @IsArray() @IsString({ each: true }) roleIds!: string[];
  @IsString() @IsOptional() remark?: string;
}

class StatusDto {
  @IsIn(['ENABLED', 'DISABLED']) status!: 'ENABLED' | 'DISABLED';
}

class ResetPwdDto {
  @IsString() @MinLength(10, { message: '密码至少 10 位' }) @MaxLength(64) password!: string;
}

@ApiTags('系统-用户')
@Controller('system/users')
export class UserController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly system: SystemService,
    private readonly audit: AuditService,
    private readonly scope: ScopeService,
  ) {}

  /** 校验目标用户是否落在当前操作人的数据范围内（超级管理员与 ALL 范围直接放行）。 */
  private async assertUserInScope(user: UserContext, userId: bigint) {
    if (user.type === 'CUSTOMER') throw new BizException(ErrorCode.NO_PERMISSION, '客户账号不能访问系统管理', 403);
    if (user.isSuper || user.dataScopes.includes('ALL')) return;
    const links = await this.prisma.sys_user_org.findMany({ where: { user_id: userId } });
    if (!links.length) throw new BizException(ErrorCode.DATA_SCOPE_DENIED, '用户缺少组织归属', 403);
    for (const link of links) await this.scope.assertOrg(user, link.org_id);
  }

  @Get()
  @Perm('system:user:list')
  @ApiOperation({ summary: '用户列表（按数据范围过滤组织）' })
  async list(
    @Query() query: PageQueryDto,
    @CurrentUser() user: UserContext,
    @Query('userType') userType?: string,
    @Query('orgId') orgId?: string,
    @Query('roleId') roleId?: string,
  ) {
    const where: Record<string, unknown> = { is_deleted: 0 };
    if (query.keyword) {
      Object.assign(where, {
        OR: [
          { name: { contains: query.keyword } },
          { username: { contains: query.keyword } },
          { phone: { contains: query.keyword } },
        ],
      });
    }
    if (query.status) where.status = query.status;
    if (userType) where.user_type = userType;
    if (orgId) {
      const links = await this.prisma.sys_user_org.findMany({ where: { org_id: toId(orgId) } });
      where.id = { in: links.map((l) => l.user_id) };
    }
    if (roleId) {
      const links = await this.prisma.sys_user_role.findMany({ where: { role_id: toId(roleId) } });
      const roleUserIds = links.map((l) => l.user_id);
      where.id = where.id
        ? { in: (where.id as { in: bigint[] }).in.filter((id) => roleUserIds.some((r) => r === id)) }
        : { in: roleUserIds };
    }

    if (!user.isSuper && !user.dataScopes.includes('ALL')) {
      const orgIds = user.dataScopes.includes('ORG_AND_CHILD')
        ? await this.scope.orgAndChildIds(user.orgIds)
        : user.orgIds;
      const links = await this.prisma.sys_user_org.findMany({ where: { org_id: { in: orgIds.map((o) => BigInt(o)) } } });
      const allowed = [...new Set(links.map((l) => l.user_id.toString()))];
      where.id = { in: allowed.map((id) => BigInt(id)) };
    }

    const [total, rows] = await Promise.all([
      this.prisma.sys_user.count({ where }),
      this.prisma.sys_user.findMany({
        where,
        orderBy: { id: 'asc' },
        skip: query.skip,
        take: query.pageSize,
      }),
    ]);
    const ids = rows.map((r) => r.id);
    const [orgLinks, roleLinks] = await Promise.all([
      this.prisma.sys_user_org.findMany({ where: { user_id: { in: ids } } }),
      this.prisma.sys_user_role.findMany({ where: { user_id: { in: ids } } }),
    ]);
    const roleIds = [...new Set(roleLinks.map((r) => r.role_id))];
    const roles = roleIds.length ? await this.prisma.sys_role.findMany({ where: { id: { in: roleIds } } }) : [];
    const orgIds = [...new Set(orgLinks.map((o) => o.org_id))];
    const orgs = orgIds.length ? await this.prisma.sys_org.findMany({ where: { id: { in: orgIds } } }) : [];

    return pageResult(
      rows.map((u) => ({
        id: u.id.toString(),
        username: u.username,
        name: u.name,
        phone: u.phone,
        email: u.email,
        userType: u.user_type,
        isSuper: u.is_super === 1,
        status: u.status,
        lastLoginAt: u.last_login_at,
        orgs: orgLinks
          .filter((l) => l.user_id === u.id)
          .map((l) => {
            const org = orgs.find((o) => o.id === l.org_id);
            return { id: l.org_id.toString(), name: org?.name ?? '', isPrimary: l.is_primary === 1 };
          }),
        roles: roleLinks
          .filter((l) => l.user_id === u.id)
          .map((l) => {
            const role = roles.find((r) => r.id === l.role_id);
            return { id: l.role_id.toString(), code: role?.code ?? '', name: role?.name ?? '' };
          }),
      })),
      total,
      query,
    );
  }

  @Get(':id')
  @Perm('system:user:list')
  @ApiOperation({ summary: '用户详情（组织、角色、锁定状态）' })
  async detail(@Param('id') id: string, @CurrentUser() user: UserContext) {
    const userId = toId(id);
    const row = await this.prisma.sys_user.findFirst({ where: { id: userId, is_deleted: 0 } });
    if (!row) throw BizException.notFound('用户不存在');
    const [orgLinks, roleLinks] = await Promise.all([
      this.prisma.sys_user_org.findMany({ where: { user_id: userId } }),
      this.prisma.sys_user_role.findMany({ where: { user_id: userId } }),
    ]);
    const orgs = orgLinks.length
      ? await this.prisma.sys_org.findMany({ where: { id: { in: orgLinks.map((l) => l.org_id) } } })
      : [];
    const roles = roleLinks.length
      ? await this.prisma.sys_role.findMany({ where: { id: { in: roleLinks.map((l) => l.role_id) } } })
      : [];
    if (!user.isSuper) await this.scope.assertOrg(user, orgLinks.find((l) => l.is_primary === 1)?.org_id ?? orgLinks[0]?.org_id);
    return {
      id: row.id.toString(),
      username: row.username,
      name: row.name,
      phone: row.phone,
      email: row.email,
      userType: row.user_type,
      isSuper: row.is_super === 1,
      status: row.status,
      remark: row.remark,
      lastLoginAt: row.last_login_at,
      lockedUntil: row.locked_until,
      loginFailCount: row.login_fail_count,
      orgs: orgLinks.map((l) => ({
        id: l.org_id.toString(),
        name: orgs.find((o) => o.id === l.org_id)?.name ?? '',
        isPrimary: l.is_primary === 1,
      })),
      roles: roleLinks.map((l) => ({
        id: l.role_id.toString(),
        code: roles.find((r) => r.id === l.role_id)?.code ?? '',
        name: roles.find((r) => r.id === l.role_id)?.name ?? '',
        orgId: l.org_id?.toString() ?? null,
      })),
    };
  }

  @Delete(':id')
  @Perm('system:user:delete')
  @ApiOperation({ summary: '删除用户（软删除，禁止删除自己/最后一个超级管理员）' })
  async remove(@Param('id') id: string, @CurrentUser() user: UserContext) {
    const userId = toId(id);
    if (userId === BigInt(user.userId)) throw BizException.param('不能删除当前登录账号');
    const before = await this.prisma.sys_user.findFirst({ where: { id: userId, is_deleted: 0 } });
    if (!before) throw BizException.notFound('用户不存在');
    await this.assertUserInScope(user, userId);
    if (before.is_super === 1) {
      if (!user.isSuper) throw new BizException(ErrorCode.NO_PERMISSION, '只有超级管理员可以删除超级管理员', 403);
      const supers = await this.prisma.sys_user.count({ where: { is_super: 1, is_deleted: 0 } });
      if (supers <= 1) throw BizException.param('系统至少保留一个启用的超级管理员');
    }
    await this.prisma.$transaction([
      this.prisma.sys_user.update({ where: { id: userId }, data: { is_deleted: 1, status: 'DISABLED', updated_by: BigInt(user.userId) } }),
      this.prisma.sys_user_org.deleteMany({ where: { user_id: userId } }),
      this.prisma.sys_user_role.deleteMany({ where: { user_id: userId } }),
    ]);
    await this.audit.log({
      module: 'system.user',
      action: 'DELETE',
      targetType: 'sys_user',
      targetId: userId,
      before,
      operator: user,
    });
    return { deleted: true };
  }

  @Post(':id/unlock')
  @Perm('system:user:update')
  @ApiOperation({ summary: '解除登录锁定并清零失败次数' })
  async unlock(@Param('id') id: string, @CurrentUser() user: UserContext) {
    const userId = toId(id);
    const before = await this.prisma.sys_user.findFirst({ where: { id: userId, is_deleted: 0 } });
    if (!before) throw BizException.notFound('用户不存在');
    const row = await this.prisma.sys_user.update({
      where: { id: userId },
      data: { login_fail_count: 0, locked_until: null, updated_by: BigInt(user.userId) },
    });
    await this.audit.log({
      module: 'system.user',
      action: 'UNLOCK',
      targetType: 'sys_user',
      targetId: userId,
      before: { lockedUntil: before.locked_until, loginFailCount: before.login_fail_count },
      after: { lockedUntil: row.locked_until, loginFailCount: row.login_fail_count },
      operator: user,
    });
    return { id: userId.toString(), unlocked: true };
  }

  @Post()
  @Perm('system:user:create')
  @ApiOperation({ summary: '新增用户' })
  async create(@Body() dto: CreateUserDto, @CurrentUser() user: UserContext) {
    const exists = await this.prisma.sys_user.findFirst({ where: { username: dto.username, is_deleted: 0 } });
    if (exists) throw BizException.param('登录名已存在');
    if (dto.phone) {
      const phoneExists = await this.prisma.sys_user.findFirst({ where: { phone: dto.phone, is_deleted: 0 } });
      if (phoneExists) throw BizException.param('手机号已被其他账号使用');
    }
    const orgIds = dto.orgIds.map((o) => toId(o, 'orgIds'));
    const primaryOrgId = toId(dto.primaryOrgId, 'primaryOrgId');
    if (!orgIds.some((o) => o === primaryOrgId)) throw BizException.param('主组织必须在所属组织内');
    if (dto.isSuper === 1 && !user.isSuper) throw new BizException(ErrorCode.NO_PERMISSION, '只有超级管理员可以创建超级管理员', 403);
    const orgRows = await this.prisma.sys_org.findMany({ where: { id: { in: orgIds }, is_deleted: 0 } });
    if (orgRows.length !== orgIds.length) throw BizException.param('所选组织不存在或已删除');
    if (!user.isSuper) for (const orgId of orgIds) await this.scope.assertOrg(user, orgId);
    const roleIds = [...new Set(dto.roleIds.map((r) => toId(r, 'roleIds')))];
    if (!roleIds.length) throw BizException.param('至少选择一个角色');
    const roleRows = await this.prisma.sys_role.findMany({ where: { id: { in: roleIds }, is_deleted: 0, status: 'ENABLED' } });
    if (roleRows.length !== roleIds.length) throw BizException.param('角色不存在或已停用');
    if (!user.isSuper && roleRows.some((r) => r.is_system === 1)) {
      throw new BizException(ErrorCode.NO_PERMISSION, '只有超级管理员可以分配系统内置角色', 403);
    }

    const plain = dto.password ?? initialPassword();
    const pwdError = passwordPolicyError(plain);
    if (pwdError) throw BizException.param(pwdError);
    const row = await this.prisma.sys_user.create({
      data: {
        username: dto.username,
        name: dto.name,
        password_hash: hashPassword(plain),
        must_change_pwd: 1,
        phone: dto.phone,
        email: dto.email,
        user_type: dto.userType ?? 'INTERNAL',
        is_super: dto.isSuper ?? 0,
        remark: dto.remark,
        created_by: BigInt(user.userId),
      },
    });
    await this.system.replaceUserOrgs(row.id, orgIds, primaryOrgId);
    await this.system.replaceUserRoles(row.id, roleIds, primaryOrgId);
    await this.audit.log({
      module: 'system.user',
      action: 'CREATE',
      targetType: 'sys_user',
      targetId: row.id,
      after: { username: row.username, name: row.name, orgIds: dto.orgIds, roleIds: dto.roleIds },
      operator: user,
    });
    return { id: row.id.toString(), username: row.username, initialPassword: plain, mustChangePassword: true };
  }

  @Put(':id')
  @Perm('system:user:update')
  @ApiOperation({ summary: '修改用户' })
  async update(@Param('id') id: string, @Body() dto: UpdateUserDto, @CurrentUser() user: UserContext) {
    const userId = toId(id);
    const before = await this.prisma.sys_user.findFirst({ where: { id: userId, is_deleted: 0 } });
    if (!before) throw BizException.notFound('用户不存在');
    await this.assertUserInScope(user, userId);
    if (before.is_super === 1 && !user.isSuper) {
      throw new BizException(ErrorCode.NO_PERMISSION, '只有超级管理员可以修改超级管理员', 403);
    }
    if (before.is_super === 1 && dto.userType && dto.userType !== 'INTERNAL') {
      throw BizException.param('超级管理员必须是内部员工账号');
    }
    const orgIds = dto.orgIds.map((o) => toId(o, 'orgIds'));
    const primaryOrgId = toId(dto.primaryOrgId, 'primaryOrgId');
    if (!orgIds.some((o) => o === primaryOrgId)) throw BizException.param('主组织必须在所属组织内');
    if (!user.isSuper) for (const orgId of orgIds) await this.scope.assertOrg(user, orgId);
    const roleIds = [...new Set(dto.roleIds.map((r) => toId(r, 'roleIds')))];
    const roleRows = await this.prisma.sys_role.findMany({ where: { id: { in: roleIds }, is_deleted: 0, status: 'ENABLED' } });
    if (roleRows.length !== roleIds.length) throw BizException.param('角色不存在或已停用');
    if (!user.isSuper && roleRows.some((r) => r.is_system === 1)) {
      throw new BizException(ErrorCode.NO_PERMISSION, '只有超级管理员可以分配系统内置角色', 403);
    }

    const row = await this.prisma.sys_user.update({
      where: { id: userId },
      data: {
        name: dto.name,
        phone: dto.phone,
        email: dto.email,
        user_type: dto.userType ?? before.user_type,
        remark: dto.remark,
        updated_by: BigInt(user.userId),
      },
    });
    await this.system.replaceUserOrgs(userId, orgIds, primaryOrgId);
    await this.system.replaceUserRoles(userId, roleIds, primaryOrgId);
    await this.audit.log({
      module: 'system.user',
      action: 'UPDATE',
      targetType: 'sys_user',
      targetId: userId,
      before,
      after: { name: row.name, phone: row.phone, orgIds: dto.orgIds, roleIds: dto.roleIds },
      operator: user,
    });
    return { id: userId.toString() };
  }

  @Post(':id/status')
  @Perm('system:user:update')
  @ApiOperation({ summary: '启用/停用用户' })
  async status(@Param('id') id: string, @Body() dto: StatusDto, @CurrentUser() user: UserContext) {
    const userId = toId(id);
    if (userId === BigInt(user.userId)) throw BizException.param('不能停用当前登录账号');
    const before = await this.prisma.sys_user.findFirst({ where: { id: userId } });
    if (!before) throw BizException.notFound('用户不存在');
    await this.assertUserInScope(user, userId);
    if (before.is_super === 1) {
      if (!user.isSuper) throw new BizException(ErrorCode.NO_PERMISSION, '只有超级管理员可以停用超级管理员', 403);
      if (dto.status === 'DISABLED') {
        const activeSupers = await this.prisma.sys_user.count({ where: { is_super: 1, status: 'ENABLED', is_deleted: 0 } });
        if (activeSupers <= 1) throw BizException.param('系统至少保留一个启用的超级管理员');
      }
    }
    const row = await this.prisma.sys_user.update({
      where: { id: userId },
      data: { status: dto.status, updated_by: BigInt(user.userId) },
    });
    await this.audit.log({
      module: 'system.user',
      action: 'STATUS',
      targetType: 'sys_user',
      targetId: userId,
      before: { status: before?.status },
      after: { status: row.status },
      operator: user,
    });
    return { id: userId.toString(), status: row.status };
  }

  @Post(':id/reset-password')
  @Perm('system:user:reset')
  @ApiOperation({ summary: '重置密码' })
  async reset(@Param('id') id: string, @Body() dto: ResetPwdDto, @CurrentUser() user: UserContext) {
    const userId = toId(id);
    const before = await this.prisma.sys_user.findFirst({ where: { id: userId } });
    if (!before) throw BizException.notFound('用户不存在');
    await this.assertUserInScope(user, userId);
    if (before.is_super === 1 && !user.isSuper) {
      throw new BizException(ErrorCode.NO_PERMISSION, '只有超级管理员可以重置超级管理员口令', 403);
    }
    const pwdError = passwordPolicyError(dto.password);
    if (pwdError) throw BizException.param(pwdError);
    await this.prisma.sys_user.update({
      where: { id: userId },
      data: {
        password_hash: hashPassword(dto.password),
        must_change_pwd: 1,
        token_version: { increment: 1 },
        login_fail_count: 0,
        locked_until: null,
        updated_by: BigInt(user.userId),
      },
    });
    await this.audit.log({
      module: 'system.user',
      action: 'RESET_PASSWORD',
      targetType: 'sys_user',
      targetId: userId,
      operator: user,
    });
    return { id: userId.toString(), reset: true };
  }
}
