import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { PrismaService } from '../../common/prisma/prisma.module';
import { AuditService } from '../../common/audit/audit.service';
import { ScopeService } from '../../common/security/scope.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Perm } from '../../common/decorators/auth.decorators';
import type { UserContext } from '../../common/auth/user-context';
import { PageQueryDto, pageResult } from '../../common/dto/page.dto';
import { toId } from '../../common/utils/id';
import { BizException } from '../../common/errors/biz.exception';
import { ErrorCode } from '../../common/errors/error-codes';

class CustomerAccountDto {
  @IsString() @IsNotEmpty({ message: '客户不能为空' }) customerId!: string;
  @IsString() @IsNotEmpty({ message: '姓名不能为空' }) @MaxLength(64) name!: string;
  @IsString() @Matches(/^1[3-9]\d{9}$/, { message: '手机号格式不正确' }) phone!: string;
  @IsString() @IsOptional() @MaxLength(64) position?: string;
  @IsOptional() @IsIn(['ADMIN', 'STAFF']) role?: 'ADMIN' | 'STAFF';
}

/** 客户账号管理：客户经办人通过手机号验证码登录，账号主体存 crm_contact。 */
@ApiTags('系统-客户账号')
@Controller('system/customer-accounts')
export class CustomerAccountController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly scope: ScopeService,
  ) {}

  /** 系统管理只允许内部账号操作；客户账号即便被误授权限也不得进入。 */
  private assertInternal(user: UserContext) {
    if (user.type === 'CUSTOMER') throw new BizException(ErrorCode.NO_PERMISSION, '客户账号不能访问系统管理', 403);
  }

  @Get()
  @Perm('system:account:list')
  @ApiOperation({ summary: '客户账号列表' })
  async list(
    @Query() query: PageQueryDto,
    @CurrentUser() user: UserContext,
    @Query('customerId') customerId?: string,
    @Query('status') status?: string,
  ) {
    this.assertInternal(user);
    const where: Record<string, unknown> = { is_deleted: 0 };
    if (query.keyword) where.OR = [{ name: { contains: query.keyword } }, { phone: { contains: query.keyword } }];
    if (customerId) where.customer_id = toId(customerId);
    if (status) where.status = status;
    const scopeWhere = await this.scope.where(user, { ownerField: null, customerField: 'customer_id' });
    if (Object.keys(scopeWhere).length) {
      const customers = await this.prisma.crm_customer.findMany({ where: { ...(scopeWhere as object), is_deleted: 0 }, select: { id: true } });
      where.customer_id = { in: customers.map((c) => c.id) };
    }
    const [total, rows] = await Promise.all([
      this.prisma.crm_contact.count({ where }),
      this.prisma.crm_contact.findMany({ where, orderBy: { id: 'desc' }, skip: query.skip, take: query.pageSize }),
    ]);
    const customers = rows.length
      ? await this.prisma.crm_customer.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.customer_id))] } } })
      : [];
    return pageResult(
      rows.map((r) => {
        const customer = customers.find((c) => c.id === r.customer_id);
        return {
          id: r.id.toString(),
          customerId: r.customer_id.toString(),
          customerName: customer?.name ?? '',
          customerStatus: customer?.status ?? '',
          name: r.name,
          phone: r.phone,
          position: r.position,
          role: r.role,
          status: r.status,
          boundUserId: r.user_id?.toString() ?? null,
          createdAt: r.created_at,
        };
      }),
      total,
      query,
    );
  }

  @Post()
  @Perm('system:account:create')
  @ApiOperation({ summary: '新增客户账号（仅允许准入客户）' })
  async create(@Body() dto: CustomerAccountDto, @CurrentUser() user: UserContext) {
    this.assertInternal(user);
    const customerId = toId(dto.customerId);
    const customer = await this.prisma.crm_customer.findFirst({ where: { id: customerId, is_deleted: 0 } });
    if (!customer) throw BizException.notFound('客户不存在');
    if (customer.status !== 'ADMITTED') throw BizException.param('客户尚未准入，不能开通账号');
    if (!user.isSuper && user.type !== 'CUSTOMER') await this.scope.assertOrg(user, customer.org_id);
    const phoneExists = await Promise.all([
      this.prisma.crm_contact.findFirst({ where: { phone: dto.phone, is_deleted: 0 } }),
      this.prisma.sys_user.findFirst({ where: { phone: dto.phone, is_deleted: 0 } }),
    ]);
    if (phoneExists.some(Boolean)) throw BizException.param('手机号已被其他账号使用');
    const row = await this.prisma.crm_contact.create({
      data: {
        customer_id: customerId,
        name: dto.name,
        phone: dto.phone,
        position: dto.position,
        role: dto.role ?? 'STAFF',
        created_by: BigInt(user.userId),
      },
    });
    await this.audit.log({
      module: 'system.account',
      action: 'CREATE',
      targetType: 'crm_contact',
      targetId: row.id,
      after: { customerId: row.customer_id.toString(), name: row.name, phone: row.phone, role: row.role },
      operator: user,
    });
    return { id: row.id.toString() };
  }

  @Put(':id')
  @Perm('system:account:update')
  @ApiOperation({ summary: '修改客户账号' })
  async update(@Param('id') id: string, @Body() dto: CustomerAccountDto, @CurrentUser() user: UserContext) {
    this.assertInternal(user);
    const accountId = toId(id);
    const before = await this.prisma.crm_contact.findFirst({ where: { id: accountId, is_deleted: 0 } });
    if (!before) throw BizException.notFound('客户账号不存在');
    const customer = await this.prisma.crm_customer.findFirst({ where: { id: before.customer_id } });
    if (!customer) throw BizException.notFound('客户不存在');
    if (!user.isSuper) await this.scope.assertOrg(user, customer.org_id);
    if (before.phone !== dto.phone) {
      const [contactExists, userExists] = await Promise.all([
        this.prisma.crm_contact.findFirst({ where: { phone: dto.phone, is_deleted: 0, id: { not: accountId } } }),
        this.prisma.sys_user.findFirst({ where: { phone: dto.phone, is_deleted: 0 } }),
      ]);
      if (contactExists || userExists) throw BizException.param('手机号已被其他账号使用');
    }
    if (before.role === 'ADMIN' && dto.role === 'STAFF') {
      const admins = await this.prisma.crm_contact.count({ where: { customer_id: before.customer_id, role: 'ADMIN', status: 'ENABLED', is_deleted: 0 } });
      if (admins <= 1) throw BizException.param('每个客户至少保留一个启用的管理员账号');
    }
    const row = await this.prisma.crm_contact.update({
      where: { id: accountId },
      data: { name: dto.name, phone: dto.phone, position: dto.position, role: dto.role ?? before.role, updated_by: BigInt(user.userId) },
    });
    await this.audit.log({
      module: 'system.account',
      action: 'UPDATE',
      targetType: 'crm_contact',
      targetId: accountId,
      before,
      after: row,
      operator: user,
    });
    return { id: accountId.toString() };
  }

  @Post(':id/status')
  @Perm('system:account:update')
  @ApiOperation({ summary: '启用/停用客户账号' })
  async status(@Param('id') id: string, @Body() body: { status: 'ENABLED' | 'DISABLED' }, @CurrentUser() user: UserContext) {
    this.assertInternal(user);
    const accountId = toId(id);
    const before = await this.prisma.crm_contact.findFirst({ where: { id: accountId, is_deleted: 0 } });
    if (!before) throw BizException.notFound('客户账号不存在');
    const customer = await this.prisma.crm_customer.findFirst({ where: { id: before.customer_id } });
    if (!customer) throw BizException.notFound('客户不存在');
    if (!user.isSuper) await this.scope.assertOrg(user, customer.org_id);
    if (!['ENABLED', 'DISABLED'].includes(body.status)) throw BizException.param('状态不合法');
    if (before.role === 'ADMIN' && body.status === 'DISABLED') {
      const admins = await this.prisma.crm_contact.count({ where: { customer_id: before.customer_id, role: 'ADMIN', status: 'ENABLED', is_deleted: 0 } });
      if (admins <= 1) throw BizException.param('每个客户至少保留一个启用的管理员账号');
    }
    const row = await this.prisma.crm_contact.update({ where: { id: accountId }, data: { status: body.status, updated_by: BigInt(user.userId) } });
    await this.audit.log({
      module: 'system.account',
      action: 'STATUS',
      targetType: 'crm_contact',
      targetId: accountId,
      before: { status: before.status },
      after: { status: row.status },
      operator: user,
    });
    return { id: accountId.toString(), status: row.status };
  }

  @Delete(':id')
  @Perm('system:account:delete')
  @ApiOperation({ summary: '删除客户账号（软删除）' })
  async remove(@Param('id') id: string, @CurrentUser() user: UserContext) {
    this.assertInternal(user);
    const accountId = toId(id);
    const before = await this.prisma.crm_contact.findFirst({ where: { id: accountId, is_deleted: 0 } });
    if (!before) throw BizException.notFound('客户账号不存在');
    const customer = await this.prisma.crm_customer.findFirst({ where: { id: before.customer_id } });
    if (!customer) throw BizException.notFound('客户不存在');
    if (!user.isSuper) await this.scope.assertOrg(user, customer.org_id);
    if (before.role === 'ADMIN') {
      const admins = await this.prisma.crm_contact.count({ where: { customer_id: before.customer_id, role: 'ADMIN', status: 'ENABLED', is_deleted: 0 } });
      if (admins <= 1) throw BizException.param('每个客户至少保留一个启用的管理员账号');
    }
    await this.prisma.crm_contact.update({ where: { id: accountId }, data: { is_deleted: 1, status: 'DISABLED', updated_by: BigInt(user.userId) } });
    await this.audit.log({
      module: 'system.account',
      action: 'DELETE',
      targetType: 'crm_contact',
      targetId: accountId,
      before,
      operator: user,
    });
    return { deleted: true };
  }
}
