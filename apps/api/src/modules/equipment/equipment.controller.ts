import { Body, Controller, Get, Module, Param, Post, Put, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsArray, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { EquipmentService } from './equipment.service';
import { PrismaService } from '../../common/prisma/prisma.module';
import { PageQueryDto, pageResult } from '../../common/dto/page.dto';
import { Perm } from '../../common/decorators/auth.decorators';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { UserContext } from '../../common/auth/user-context';
import { AuditService } from '../../common/audit/audit.service';
import { toId } from '../../common/utils/id';
import { ScopeService } from '../../common/security/scope.service';

class StatusDto {
  @IsString() @IsNotEmpty() status!: string;
  @IsString() @IsOptional() reason?: string;
}

class ReadingBatchDto {
  @IsArray() items!: Array<Record<string, unknown>>;
}

@ApiTags('设备')
@Controller('equipment')
export class EquipmentController {
  constructor(
    private readonly service: EquipmentService,
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @Perm('equipment:list')
  @ApiOperation({ summary: '设备台账列表（上游成本字段按权限裁剪）' })
  list(@Query() query: PageQueryDto, @CurrentUser() user: UserContext) {
    return this.service.list(query, user);
  }

  @Post()
  @Perm('equipment:create')
  @ApiOperation({ summary: '新增设备（自有/转租）' })
  async create(@Body() body: Record<string, unknown>, @CurrentUser() user: UserContext) {
    const row = await this.service.create(body, user);
    await this.audit.log({ module: 'equipment', action: 'CREATE', targetType: 'eq_equipment', targetId: row.id, after: { code: row.code, ownership: row.ownership_type }, operator: user });
    return row;
  }

  @Get('cert-warnings')
  @Perm('equipment:cert:list')
  @ApiOperation({ summary: '证照到期预警' })
  certWarnings(@Query('days') days: string | undefined, @CurrentUser() user: UserContext) {
    return this.service.certWarnings(user, days ? Number(days) : 30);
  }

  @Get('maintenance-reminders')
  @Perm('equipment:maintenance:list')
  @ApiOperation({ summary: '保养到期提醒' })
  maintenanceReminders(@CurrentUser() user: UserContext) {
    return this.service.maintenanceReminders(user);
  }

  @Get('operators')
  @Perm('equipment:operator:list')
  @ApiOperation({ summary: '操作手列表' })
  operators(@Query() query: PageQueryDto, @CurrentUser() user: UserContext) {
    return this.service.listOperators(query, user);
  }

  @Post('operators')
  @Perm('equipment:operator:manage')
  @ApiOperation({ summary: '新增操作手' })
  createOperator(@Body() body: Record<string, unknown>, @CurrentUser() user: UserContext) {
    return this.service.createOperator(body, user);
  }

  @Get('dispatches')
  @Perm('equipment:dispatch:list')
  @ApiOperation({ summary: '运输派车列表' })
  dispatches(@Query() query: PageQueryDto, @CurrentUser() user: UserContext) {
    return this.service.listDispatches(query, user);
  }

  @Post('dispatches')
  @Perm('equipment:dispatch:create')
  @ApiOperation({ summary: '新建运输派车（增值服务）' })
  createDispatch(@Body() body: Record<string, unknown>, @CurrentUser() user: UserContext) {
    return this.service.createDispatch(body, user);
  }

  @Put('dispatches/:id/status')
  @Perm('equipment:dispatch:update')
  @ApiOperation({ summary: '更新运输状态' })
  updateDispatch(@Param('id') id: string, @Body() dto: StatusDto, @CurrentUser() user: UserContext) {
    return this.service.updateDispatchStatus(toId(id), dto.status, user);
  }

  @Get('idle-gaps')
  @Perm('equipment:idle:list')
  @ApiOperation({ summary: '空档记录（只记录不计算，结算由财务处理）' })
  idleGaps(@Query() query: PageQueryDto, @CurrentUser() user: UserContext) {
    return this.service.listIdleGaps(query, user);
  }

  @Post('idle-gaps')
  @Perm('equipment:idle:record')
  @ApiOperation({ summary: '登记空档' })
  createIdleGap(@Body() body: Record<string, unknown>, @CurrentUser() user: UserContext) {
    return this.service.addIdleGap(body, user);
  }

  @Get('repairs')
  @Perm('equipment:repair:list')
  @ApiOperation({ summary: '维修工单列表' })
  async repairs(@Query() query: PageQueryDto, @CurrentUser() user: UserContext) {
    const scopeWhere = await this.scope.where(user, { ownerField: null, selfAsOrg: true });
    const where = { is_deleted: 0, ...scopeWhere, ...(query.status ? { status: query.status } : {}) };
    const [total, rows] = await Promise.all([
      this.prisma.eq_repair_order.count({ where }),
      this.prisma.eq_repair_order.findMany({ where, orderBy: { id: 'desc' }, skip: query.skip, take: query.pageSize }),
    ]);
    return pageResult(rows, total, query);
  }

  @Post('readings/batch')
  @Perm('equipment:reading:upload')
  @ApiOperation({ summary: '批量补报设备读数（弱网/离线补传）' })
  batchReadings(@Body() dto: ReadingBatchDto, @CurrentUser() user: UserContext) {
    return this.service.batchReadings(dto.items, user);
  }

  @Get('types')
  @Perm('equipment:list')
  @ApiOperation({ summary: '设备类型字典（含各类型特色字段 schema）' })
  types() {
    return this.service.listTypes();
  }

  @Post('types')
  @Perm('equipment:type:manage')
  @ApiOperation({ summary: '新增设备类型（字段 schema 可编辑）' })
  createType(@Body() body: Record<string, unknown>, @CurrentUser() user: UserContext) {
    return this.service.createType(body, user);
  }

  @Put('types/:id')
  @Perm('equipment:type:manage')
  @ApiOperation({ summary: '修改设备类型' })
  updateType(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.service.updateType(toId(id), body);
  }

  @Get(':id')
  @Perm('equipment:list')
  @ApiOperation({ summary: '设备详情' })
  detail(@Param('id') id: string, @CurrentUser() user: UserContext) {
    return this.service.detail(toId(id), user);
  }

  @Put(':id')
  @Perm('equipment:update')
  @ApiOperation({ summary: '修改设备' })
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>, @CurrentUser() user: UserContext) {
    const before = await this.prisma.eq_equipment.findUnique({ where: { id: toId(id) } });
    const row = await this.service.update(toId(id), body, user);
    await this.audit.log({ module: 'equipment', action: 'UPDATE', targetType: 'eq_equipment', targetId: id, before, after: row, operator: user });
    return row;
  }

  @Put(':id/main-photo')
  @Perm('equipment:update')
  @ApiOperation({ summary: '设置设备主照片（fileId 为空表示清除，回落通用占位图）' })
  async setMainPhoto(@Param('id') id: string, @Body() body: { fileId?: string | null }, @CurrentUser() user: UserContext) {
    const row = await this.service.setMainPhoto(toId(id), body?.fileId ? toId(body.fileId) : null, user);
    await this.audit.log({ module: 'equipment', action: 'UPDATE', targetType: 'eq_equipment', targetId: id, after: { main_photo_file_id: body?.fileId ?? null }, operator: user });
    return row;
  }

  @Post(':id/status')
  @Perm('equipment:status')
  @ApiOperation({ summary: '设备状态变更（状态机校验）' })
  async changeStatus(@Param('id') id: string, @Body() dto: StatusDto, @CurrentUser() user: UserContext) {
    const before = await this.prisma.eq_equipment.findUnique({ where: { id: toId(id) } });
    const row = await this.service.changeStatus(toId(id), dto.status, dto.reason ?? '', user);
    await this.audit.log({
      module: 'equipment',
      action: 'STATUS',
      targetType: 'eq_equipment',
      targetId: id,
      before: { status: before?.status },
      after: { status: row.status, reason: dto.reason },
      operator: user,
    });
    return row;
  }

  @Get(':id/certs')
  @Perm('equipment:cert:list')
  @ApiOperation({ summary: '设备证照' })
  async certs(@Param('id') id: string, @CurrentUser() user: UserContext) {
    await this.scope.assertEquipment(user, toId(id));
    const rows = await this.prisma.eq_cert.findMany({ where: { equipment_id: toId(id), is_deleted: 0 }, orderBy: { expire_date: 'asc' } });
    return pageResult(rows, rows.length, { page: 1, pageSize: rows.length || 20 });
  }

  @Post(':id/certs')
  @Perm('equipment:cert:manage')
  @ApiOperation({ summary: '新增证照' })
  addCert(@Param('id') id: string, @Body() body: Record<string, unknown>, @CurrentUser() user: UserContext) {
    return this.service.addCert(toId(id), body, user);
  }

  @Put('certs/:id')
  @Perm('equipment:cert:manage')
  @ApiOperation({ summary: '修改证照' })
  updateCert(@Param('id') id: string, @Body() body: Record<string, unknown>, @CurrentUser() user: UserContext) {
    return this.service.updateCert(toId(id), body, user);
  }

  @Get(':id/maintenance-plans')
  @Perm('equipment:maintenance:list')
  @ApiOperation({ summary: '保养计划' })
  async plans(@Param('id') id: string, @CurrentUser() user: UserContext) {
    await this.scope.assertEquipment(user, toId(id));
    const rows = await this.prisma.eq_maintenance_plan.findMany({ where: { equipment_id: toId(id), is_deleted: 0 } });
    return pageResult(rows, rows.length, { page: 1, pageSize: rows.length || 20 });
  }

  @Post(':id/maintenance-plans')
  @Perm('equipment:maintenance:manage')
  @ApiOperation({ summary: '新增保养计划' })
  addPlan(@Param('id') id: string, @Body() body: Record<string, unknown>, @CurrentUser() user: UserContext) {
    return this.service.addMaintenancePlan(toId(id), body, user);
  }

  @Post(':id/maintenance-records')
  @Perm('equipment:maintenance:manage')
  @ApiOperation({ summary: '登记保养记录（含费用承担方）' })
  addRecord(@Param('id') id: string, @Body() body: Record<string, unknown>, @CurrentUser() user: UserContext) {
    return this.service.addMaintenanceRecord(toId(id), body, user);
  }

  @Post(':id/operators/:operatorId/bind')
  @Perm('equipment:operator:manage')
  @ApiOperation({ summary: '绑定操作手（单设备仅一名在岗）' })
  bindOperator(
    @Param('id') id: string,
    @Param('operatorId') operatorId: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: UserContext,
  ) {
    return this.service.bindOperator(toId(id), toId(operatorId), body, user);
  }

  @Put(':id/data-source')
  @Perm('equipment:datasource:manage')
  @ApiOperation({ summary: '配置设备数据源（接口对接）' })
  upsertDataSource(@Param('id') id: string, @Body() body: Record<string, unknown>, @CurrentUser() user: UserContext) {
    return this.service.upsertDataSource(toId(id), body, user);
  }

  @Post(':id/readings')
  @Perm('equipment:reading:upload')
  @ApiOperation({ summary: '设备读数上报（含人工填报兜底）' })
  reading(@Param('id') id: string, @Body() body: Record<string, unknown>, @CurrentUser() user: UserContext) {
    return this.service.ingestReading({ ...body, equipmentId: id }, user);
  }
}

@Module({
  controllers: [EquipmentController],
  providers: [EquipmentService],
  exports: [EquipmentService],
})
export class EquipmentModule {}
