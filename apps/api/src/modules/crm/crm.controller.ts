import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsArray, IsBoolean, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { CrmService } from './crm.service';
import { PageQueryDto, pageResult } from '../../common/dto/page.dto';
import { Perm } from '../../common/decorators/auth.decorators';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { UserContext } from '../../common/auth/user-context';
import { AuditService } from '../../common/audit/audit.service';
import { toId } from '../../common/utils/id';
import { PrismaService } from '../../common/prisma/prisma.module';

class AssignDto {
  @IsString() @IsNotEmpty() toUserId!: string;
  @IsString() @IsOptional() reason?: string;
}

class BatchAssignDto {
  @IsArray() customerIds!: string[];
  @IsString() @IsNotEmpty() toUserId!: string;
  @IsString() @IsOptional() reason?: string;
}

class AdmitDecisionDto {
  @IsBoolean() approve!: boolean;
  @IsString() @IsOptional() reason?: string;
}

@ApiTags('CRM')
@Controller('crm')
export class CrmController {
  constructor(
    private readonly crm: CrmService,
    private readonly audit: AuditService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('leads')
  @Perm('crm:lead:list')
  @ApiOperation({ summary: '线索/报备列表' })
  leads(@Query() query: PageQueryDto, @CurrentUser() user: UserContext) {
    return this.crm.listLeads(query, user);
  }

  @Post('leads')
  @Perm('crm:lead:create')
  @ApiOperation({ summary: '客户报备（自动发起准入审批）' })
  async createLead(@Body() body: Record<string, unknown>, @CurrentUser() user: UserContext) {
    const result = await this.crm.createLead(body, user);
    await this.audit.log({
      module: 'crm.lead',
      action: 'CREATE',
      targetType: 'crm_lead',
      targetId: result.leadId,
      after: { name: body.name, billId: result.bill.billId },
      operator: user,
    });
    return result;
  }

  @Get('leads/:id')
  @Perm('crm:lead:list')
  @ApiOperation({ summary: '线索详情（含审批单据与跟进）' })
  lead(@Param('id') id: string, @CurrentUser() user: UserContext) {
    return this.crm.getLead(toId(id), user);
  }

  @Put('leads/:id')
  @Perm('crm:lead:update')
  @ApiOperation({ summary: '修改线索（被驳回后补充资料）' })
  updateLead(@Param('id') id: string, @Body() body: Record<string, unknown>, @CurrentUser() user: UserContext) {
    return this.crm.updateLead(toId(id), body, user);
  }

  @Post('leads/:id/decide')
  @Perm('customer:approve')
  @ApiOperation({ summary: '准入报备审批（通过/驳回，超管可代批并留痕）' })
  async decideLead(@Param('id') id: string, @Body() dto: AdmitDecisionDto, @CurrentUser() user: UserContext) {
    const result = await this.crm.decideAdmit(toId(id), dto.approve !== false, dto.reason ?? '', user);
    await this.audit.log({
      module: 'crm.lead',
      action: dto.approve !== false ? 'ADMIT_APPROVE' : 'ADMIT_REJECT',
      targetType: 'crm_lead',
      targetId: id,
      after: { state: result.state, delegated: result.delegated, originalAssignee: result.originalAssignee, reason: dto.reason ?? null },
      operator: user,
    });
    return result;
  }

  @Post('customers')
  @Perm('crm:customer:create')
  @ApiOperation({ summary: '直接创建客户档案（需权限，免准入流程）' })
  async createCustomer(@Body() body: Record<string, unknown>, @CurrentUser() user: UserContext) {
    const row = await this.crm.createCustomer(body, user);
    await this.audit.log({
      module: 'crm.customer',
      action: 'CREATE_DIRECT',
      targetType: 'crm_customer',
      targetId: row.id,
      after: { code: row.code, name: row.name },
      operator: user,
    });
    return row;
  }

  @Post('customers/import')
  @Perm('crm:customer:import')
  @ApiOperation({ summary: '批量导入客户（逐行校验，单次≤500行）' })
  async importCustomers(
    @Body() body: { rows: Array<Record<string, unknown>>; fileName?: string },
    @CurrentUser() user: UserContext,
  ) {
    const result = await this.crm.importCustomers(body.rows, user, body.fileName);
    await this.audit.log({
      module: 'crm.customer',
      action: 'IMPORT',
      targetType: 'crm_import_log',
      targetId: result.id,
      after: { total: result.total, success: result.success, failed: result.failed },
      operator: user,
    });
    return result;
  }

  @Get('customers/import-logs')
  @Perm('crm:customer:import')
  @ApiOperation({ summary: '批量导入批次记录' })
  async importLogs(@Query() query: PageQueryDto) {
    const [total, rows] = await Promise.all([
      this.prisma.crm_import_log.count(),
      this.prisma.crm_import_log.findMany({ orderBy: { id: 'desc' }, skip: query.skip, take: query.pageSize }),
    ]);
    return pageResult(rows, total, query);
  }

  @Get('customers')
  @Perm('crm:customer:list')
  @ApiOperation({ summary: '客户档案列表（数据范围隔离）' })
  customers(@Query() query: PageQueryDto, @CurrentUser() user: UserContext) {
    return this.crm.listCustomers(query, user);
  }

  @Get('customers/:id')
  @Perm('crm:customer:list')
  @ApiOperation({ summary: '客户详情（联系人/合同/订单/跟进）' })
  customer(@Param('id') id: string, @CurrentUser() user: UserContext) {
    return this.crm.getCustomer(toId(id), user);
  }

  @Put('customers/:id')
  @Perm('crm:customer:update')
  @ApiOperation({ summary: '修改客户档案' })
  async updateCustomer(@Param('id') id: string, @Body() body: Record<string, unknown>, @CurrentUser() user: UserContext) {
    const before = await this.prisma.crm_customer.findUnique({ where: { id: toId(id) } });
    const row = await this.crm.updateCustomer(toId(id), body, user);
    await this.audit.log({
      module: 'crm.customer',
      action: 'UPDATE',
      targetType: 'crm_customer',
      targetId: id,
      before,
      after: row,
      operator: user,
    });
    return row;
  }

  @Get('customers/:id/contacts')
  @Perm('crm:customer:list')
  @ApiOperation({ summary: '客户联系人（按客户归属校验，防跨组织读取）' })
  async contacts(@Param('id') id: string, @CurrentUser() user: UserContext) {
    const rows = await this.crm.listContacts(toId(id), user);
    return pageResult(rows, rows.length, { page: 1, pageSize: rows.length || 20 });
  }

  @Post('customers/:id/contacts')
  @Perm('crm:contact:manage')
  @ApiOperation({ summary: '新增联系人（手机号即客户登录账号）' })
  createContact(@Param('id') id: string, @Body() body: Record<string, unknown>, @CurrentUser() user: UserContext) {
    return this.crm.createContact(toId(id), body, user);
  }

  @Put('contacts/:id')
  @Perm('crm:contact:manage')
  @ApiOperation({ summary: '修改联系人' })
  updateContact(@Param('id') id: string, @Body() body: Record<string, unknown>, @CurrentUser() user: UserContext) {
    return this.crm.updateContact(toId(id), body, user);
  }

  @Delete('contacts/:id')
  @Perm('crm:contact:manage')
  @ApiOperation({ summary: '停用联系人' })
  deleteContact(@Param('id') id: string, @CurrentUser() user: UserContext) {
    return this.crm.deleteContact(toId(id), user);
  }

  @Get('customers/:id/follows')
  @Perm('crm:customer:list')
  @ApiOperation({ summary: '客户跟进记录（按客户归属校验）' })
  follows(@Param('id') id: string, @Query() query: PageQueryDto, @CurrentUser() user: UserContext) {
    return this.crm.listFollows(toId(id), query, user);
  }

  @Post('follows')
  @Perm('crm:follow:create')
  @ApiOperation({ summary: '新增跟进记录' })
  createFollow(@Body() body: Record<string, unknown>, @CurrentUser() user: UserContext) {
    return this.crm.createFollow(body, user);
  }

  @Get('pool')
  @Perm('crm:customer:assign')
  @ApiOperation({ summary: '公共池（仅授权分配人可见）' })
  pool(@Query() query: PageQueryDto, @CurrentUser() user: UserContext) {
    return this.crm.pool(query, user);
  }

  @Post('customers/:id/assign')
  @Perm('crm:customer:assign')
  @ApiOperation({ summary: '分配客户（业务员不可自行领取）' })
  async assign(@Param('id') id: string, @Body() dto: AssignDto, @CurrentUser() user: UserContext) {
    const result = await this.crm.assign(toId(id), dto.toUserId, dto.reason, user);
    await this.audit.log({
      module: 'crm.assign',
      action: 'ASSIGN',
      targetType: 'crm_customer',
      targetId: id,
      after: { toUserId: dto.toUserId, reason: dto.reason },
      operator: user,
    });
    return result;
  }

  @Post('customers/batch-assign')
  @Perm('crm:customer:assign')
  @ApiOperation({ summary: '批量分配客户' })
  async batchAssign(@Body() dto: BatchAssignDto, @CurrentUser() user: UserContext) {
    const result = await this.crm.batchAssign(dto.customerIds, dto.toUserId, dto.reason, user);
    await this.audit.log({
      module: 'crm.assign',
      action: 'BATCH_ASSIGN',
      targetType: 'crm_customer',
      after: { count: result.count, toUserId: dto.toUserId },
      operator: user,
    });
    return result;
  }

  @Get('assign-logs')
  @Perm('crm:customer:assign')
  @ApiOperation({ summary: '客户分配流水（按可见客户收敛）' })
  assignLogs(@Query() query: PageQueryDto, @Query('customerId') customerId: string | undefined, @CurrentUser() user: UserContext) {
    return this.crm.assignLogs(customerId ? toId(customerId) : null, query, user);
  }
}
