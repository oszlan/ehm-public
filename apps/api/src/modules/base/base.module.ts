import { Body, Controller, Delete, Get, Injectable, Module, Param, Post, Put, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.module';
import { ScopeService } from '../../common/security/scope.service';
import { FieldPermissionService } from '../../common/security/field-permission.service';
import { AuditService } from '../../common/audit/audit.service';
import { NumberService } from '../../common/number/number.service';
import { Perm } from '../../common/decorators/auth.decorators';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { UserContext } from '../../common/auth/user-context';
import { PageQueryDto, pageResult } from '../../common/dto/page.dto';
import { BizException } from '../../common/errors/biz.exception';
import { toId, requireOrgId } from '../../common/utils/id';

class SupplierDto {
  @IsString() @IsNotEmpty({ message: '供应商名称必填' }) name!: string;
  @IsOptional() @IsString() type?: string;
  @IsOptional() @IsString() contactName?: string;
  @IsOptional() @IsString() contactPhone?: string;
  @IsOptional() @IsString() settleType?: string;
  @IsOptional() @IsString() taxNo?: string;
  @IsOptional() @IsString() bankAccount?: string;
  @IsOptional() @IsString() remark?: string;
}

class SiteDto {
  @IsString() @IsNotEmpty({ message: '矿区名称必填' }) name!: string;
  @IsOptional() @IsString() customerId?: string;
  @IsOptional() @IsString() orgId?: string;
  @IsOptional() @IsString() province?: string;
  @IsOptional() @IsString() city?: string;
  @IsOptional() @IsString() address?: string;
  @IsOptional() @IsString() lng?: string;
  @IsOptional() @IsString() lat?: string;
  @IsOptional() @IsString() roadDesc?: string;
}

@Injectable()
export class BaseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly fieldPerm: FieldPermissionService,
    private readonly number: NumberService,
  ) {}

  async listSuppliers(query: PageQueryDto, user: UserContext) {
    const where: Prisma.biz_supplierWhereInput = { is_deleted: 0 };
    if (query.keyword) where.OR = [{ name: { contains: query.keyword } }, { code: { contains: query.keyword } }];
    if (query.status) where.status = query.status;
    const [total, rows] = await Promise.all([
      this.prisma.biz_supplier.count({ where }),
      this.prisma.biz_supplier.findMany({ where, orderBy: { id: 'desc' }, skip: query.skip, take: query.pageSize }),
    ]);
    const masked = await this.fieldPerm.mask(user, 'supplier', rows as unknown as Record<string, unknown>[]);
    return pageResult(masked, total, query);
  }

  async createSupplier(dto: SupplierDto, user: UserContext) {
    await this.fieldPerm.assertEditable(user, 'supplier', { contact_phone: dto.contactPhone });
    const code = await this.number.next('SUPPLIER');
    return this.prisma.biz_supplier.create({
      data: {
        code,
        name: dto.name,
        type: dto.type ?? 'OTHER',
        contact_name: dto.contactName,
        contact_phone: dto.contactPhone,
        settle_type: dto.settleType ?? 'MONTH',
        remark: dto.remark,
      },
    });
  }

  async updateSupplier(id: bigint, dto: SupplierDto, user: UserContext) {
    const before = await this.prisma.biz_supplier.findFirst({ where: { id, is_deleted: 0 } });
    if (!before) throw BizException.notFound('供应商不存在');
    await this.fieldPerm.assertEditable(user, 'supplier', { contact_phone: dto.contactPhone });
    return this.prisma.biz_supplier.update({
      where: { id },
      data: {
        name: dto.name,
        type: dto.type ?? before.type,
        contact_name: dto.contactName ?? before.contact_name,
        contact_phone: dto.contactPhone ?? before.contact_phone,
        settle_type: dto.settleType ?? before.settle_type,
        remark: dto.remark ?? before.remark,
        updated_by: BigInt(user.userId),
      },
    });
  }

  async listSites(query: PageQueryDto, user: UserContext) {
    const scopeWhere = await this.scope.where(user, {});
    const where: Prisma.biz_siteWhereInput = { is_deleted: 0, ...scopeWhere };
    if (query.keyword) where.OR = [{ name: { contains: query.keyword } }, { code: { contains: query.keyword } }];
    if (query.status) where.status = query.status;
    const [total, rows] = await Promise.all([
      this.prisma.biz_site.count({ where }),
      this.prisma.biz_site.findMany({ where, orderBy: { id: 'desc' }, skip: query.skip, take: query.pageSize }),
    ]);
    return pageResult(rows, total, query);
  }

  async createSite(dto: SiteDto, user: UserContext) {
    const orgId = dto.orgId ? BigInt(dto.orgId) : requireOrgId(user);
    await this.scope.assertOrg(user, orgId);
    const code = await this.number.next('SITE');
    return this.prisma.biz_site.create({
      data: {
        code,
        name: dto.name,
        org_id: orgId,
        customer_id: dto.customerId ? BigInt(dto.customerId) : null,
        province: dto.province,
        city: dto.city,
        address: dto.address,
        lng: dto.lng ? new Prisma.Decimal(dto.lng) : null,
        lat: dto.lat ? new Prisma.Decimal(dto.lat) : null,
        road_desc: dto.roadDesc,
        created_by: BigInt(user.userId),
      },
    });
  }

  async updateSite(id: bigint, dto: SiteDto, user: UserContext) {
    const before = await this.prisma.biz_site.findFirst({ where: { id, is_deleted: 0 } });
    if (!before) throw BizException.notFound('矿区不存在');
    await this.scope.assertOrg(user, before.org_id);
    return this.prisma.biz_site.update({
      where: { id },
      data: {
        name: dto.name,
        province: dto.province ?? before.province,
        city: dto.city ?? before.city,
        address: dto.address ?? before.address,
        road_desc: dto.roadDesc ?? before.road_desc,
        customer_id: dto.customerId ? BigInt(dto.customerId) : before.customer_id,
        updated_by: BigInt(user.userId),
      },
    });
  }

  async deleteSite(id: bigint, user: UserContext) {
    const before = await this.prisma.biz_site.findFirst({ where: { id, is_deleted: 0 } });
    if (!before) throw BizException.notFound('矿区不存在');
    const used = await this.prisma.so_order.count({ where: { site_id: id, is_deleted: 0, status: { notIn: ['CLOSED', 'CANCELLED'] } } });
    if (used) throw new BizException(10000, '该矿区存在在途订单，不能删除');
    await this.prisma.biz_site.update({ where: { id }, data: { is_deleted: 1, updated_by: BigInt(user.userId) } });
    return { id: id.toString() };
  }
}

@ApiTags('基础资料')
@Controller('base')
export class BaseController {
  constructor(
    private readonly base: BaseService,
    private readonly audit: AuditService,
  ) {}

  @Get('suppliers')
  @Perm('base:supplier:list')
  @ApiOperation({ summary: '供应商列表（联系人手机号按字段权限裁剪）' })
  suppliers(@Query() query: PageQueryDto, @CurrentUser() user: UserContext) {
    return this.base.listSuppliers(query, user);
  }

  @Post('suppliers')
  @Perm('base:supplier:create')
  @ApiOperation({ summary: '新增供应商' })
  async createSupplier(@Body() dto: SupplierDto, @CurrentUser() user: UserContext) {
    const row = await this.base.createSupplier(dto, user);
    await this.audit.log({ module: 'base.supplier', action: 'CREATE', targetType: 'biz_supplier', targetId: row.id, after: row, operator: user });
    return row;
  }

  @Put('suppliers/:id')
  @Perm('base:supplier:update')
  @ApiOperation({ summary: '修改供应商' })
  updateSupplier(@Param('id') id: string, @Body() dto: SupplierDto, @CurrentUser() user: UserContext) {
    return this.base.updateSupplier(toId(id), dto, user);
  }

  @Get('sites')
  @Perm('base:site:list')
  @ApiOperation({ summary: '矿区/作业地点列表' })
  sites(@Query() query: PageQueryDto, @CurrentUser() user: UserContext) {
    return this.base.listSites(query, user);
  }

  @Post('sites')
  @Perm('base:site:create')
  @ApiOperation({ summary: '新增矿区' })
  createSite(@Body() dto: SiteDto, @CurrentUser() user: UserContext) {
    return this.base.createSite(dto, user);
  }

  @Put('sites/:id')
  @Perm('base:site:update')
  @ApiOperation({ summary: '修改矿区' })
  updateSite(@Param('id') id: string, @Body() dto: SiteDto, @CurrentUser() user: UserContext) {
    return this.base.updateSite(toId(id), dto, user);
  }

  @Delete('sites/:id')
  @Perm('base:site:update')
  @ApiOperation({ summary: '删除矿区（有在途订单则拒绝）' })
  deleteSite(@Param('id') id: string, @CurrentUser() user: UserContext) {
    return this.base.deleteSite(toId(id), user);
  }
}

@Module({
  controllers: [BaseController],
  providers: [BaseService],
  exports: [BaseService],
})
export class BaseModule {}
