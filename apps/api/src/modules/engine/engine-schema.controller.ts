import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsArray, IsInt, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.module';
import { AuditService } from '../../common/audit/audit.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Perm } from '../../common/decorators/auth.decorators';
import type { UserContext } from '../../common/auth/user-context';
import { PageQueryDto, pageResult } from '../../common/dto/page.dto';
import { BizException } from '../../common/errors/biz.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { toId } from '../../common/utils/id';
import { validateFlow, validateForm } from './flow.validator';
import { diffFlowSchemas } from './flow-diff';
import { FlowSimulator } from './flow.simulator';
import type { FlowSchema, FormSchema } from './engine.types';

class BillTypeDto {
  @IsString() @IsNotEmpty() @MaxLength(64) code!: string;
  @IsString() @IsNotEmpty() @MaxLength(128) name!: string;
  @IsString() @MaxLength(32) domain!: string;
  @IsOptional() @IsString() refType?: string;
  @IsOptional() @IsString() formSchemaId?: string;
  @IsOptional() @IsString() customerFormSchemaId?: string;
  @IsOptional() @IsString() flowSchemaId?: string;
  @IsOptional() @IsString() numberRuleCode?: string;
  @IsOptional() @IsInt() isMoney?: number;
  @IsOptional() @IsArray() hooks?: Array<string | { code: string }>;
  @IsOptional() @IsArray() initiators?: Record<string, unknown>[];
  @IsOptional() acceptorRule?: Record<string, unknown>;
  @IsOptional() @IsString() remark?: string;
}

class FlowSchemaDto {
  @IsOptional() @IsString() code?: string;
  @IsOptional() @IsString() name?: string;
  @IsOptional() schema?: Record<string, unknown>;
  @IsOptional() @IsString() remark?: string;
}

class FormSchemaDto {
  @IsOptional() @IsString() code?: string;
  @IsOptional() @IsString() name?: string;
  @IsOptional() schema?: Record<string, unknown>;
  @IsOptional() @IsString() remark?: string;
}

class SimulateDto {
  @IsOptional() @IsString() flowSchemaId?: string;
  @IsOptional() schema?: Record<string, unknown>;
  @IsOptional() variables?: Record<string, unknown>;
  @IsOptional() @IsString() orgId?: string;
  @IsOptional() @IsString() customerId?: string;
  @IsOptional() @IsString() initiatorId?: string;
  @IsOptional() @IsString() initiatorType?: 'INTERNAL' | 'STAFF' | 'CUSTOMER';
  @IsOptional() @IsString() refType?: string;
  @IsOptional() @IsString() refId?: string;
}

@ApiTags('引擎-类型与模板')
@Controller('engine')
export class EngineSchemaController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly simulator: FlowSimulator,
  ) {}

  // ---------------- 单据类型 ----------------
  @Get('bill-types')
  @Perm('engine:type:list', 'bill:list', 'bill:create', 'bill:handle')
  @ApiOperation({ summary: '单据类型列表' })
  async types(@Query() query: PageQueryDto) {
    const where: Prisma.biz_bill_typeWhereInput = { is_deleted: 0 };
    if (query.keyword) where.OR = [{ code: { contains: query.keyword } }, { name: { contains: query.keyword } }];
    if (query.status) where.status = query.status;
    const [total, rows] = await Promise.all([
      this.prisma.biz_bill_type.count({ where }),
      this.prisma.biz_bill_type.findMany({ where, orderBy: { id: 'asc' }, skip: query.skip, take: query.pageSize }),
    ]);
    return pageResult(rows, total, query);
  }

  /**
   * 发起页取表单定义：客户走 customer_form_schema，内部走 form_schema。
   * 只读字段（READONLY）由系统回填，不作为提交人必填项返回，避免前端渲染出无法填写的必填项。
   */
  @Get('bill-types/:code/form')
  @Perm('bill:create')
  @ApiOperation({ summary: '获取单据类型的发起表单定义（按当前角色）' })
  async typeForm(@Param('code') code: string, @CurrentUser() user: UserContext) {
    const type = await this.prisma.biz_bill_type.findFirst({ where: { code, is_deleted: 0 } });
    if (!type) throw BizException.param('单据类型不存在');
    const schemaId = user.type === 'CUSTOMER' ? type.customer_form_schema_id : type.form_schema_id;
    if (!schemaId) return { code, name: type.name, fields: [] };
    const schema = await this.prisma.biz_form_schema.findFirst({ where: { id: schemaId } });
    const json = (schema?.schema_json ?? {}) as { fields?: Array<Record<string, unknown>> };
    const fields = (json.fields ?? []).filter((f) => f.type !== 'READONLY');
    return { code, name: type.name, version: schema?.version ?? null, fields };
  }

  @Post('bill-types')
  @Perm('engine:type:create')
  @ApiOperation({ summary: '新建单据类型' })
  async createType(@Body() dto: BillTypeDto, @CurrentUser() user: UserContext) {
    const exists = await this.prisma.biz_bill_type.findFirst({ where: { code: dto.code, is_deleted: 0 } });
    if (exists) throw BizException.param('类型编码已存在');
    const row = await this.prisma.biz_bill_type.create({
      data: {
        code: dto.code,
        name: dto.name,
        domain: dto.domain,
        ref_type: dto.refType ?? 'NONE',
        form_schema_id: dto.formSchemaId ? toId(dto.formSchemaId) : null,
        customer_form_schema_id: dto.customerFormSchemaId ? toId(dto.customerFormSchemaId) : null,
        flow_schema_id: dto.flowSchemaId ? toId(dto.flowSchemaId) : null,
        number_rule_code: dto.numberRuleCode,
        is_money: dto.isMoney ?? 0,
        hooks: (dto.hooks ?? []) as Prisma.InputJsonValue,
        initiators: (dto.initiators ?? []) as Prisma.InputJsonValue,
        acceptor_rule: (dto.acceptorRule ?? {}) as Prisma.InputJsonValue,
        remark: dto.remark,
        created_by: BigInt(user.userId),
      },
    });
    await this.audit.log({
      module: 'engine.type',
      action: 'CREATE',
      targetType: 'biz_bill_type',
      targetId: row.id,
      after: row,
      operator: user,
    });
    return { id: row.id.toString() };
  }

  @Get('bill-types/:id')
  @Perm('engine:type:list')
  @ApiOperation({ summary: '单据类型详情' })
  async type(@Param('id') id: string) {
    const row = await this.prisma.biz_bill_type.findFirst({ where: { id: toId(id), is_deleted: 0 } });
    if (!row) throw BizException.notFound('单据类型不存在');
    return row;
  }

  @Put('bill-types/:id')
  @Perm('engine:type:update')
  @ApiOperation({ summary: '修改单据类型（发布前）' })
  async updateType(@Param('id') id: string, @Body() dto: BillTypeDto, @CurrentUser() user: UserContext) {
    const typeId = toId(id);
    const before = await this.prisma.biz_bill_type.findUnique({ where: { id: typeId } });
    if (!before) throw BizException.notFound('单据类型不存在');
    if (before.status === 'ENABLED') throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '已启用的类型不允许直接修改，请先停用或新建版本');
    const row = await this.prisma.biz_bill_type.update({
      where: { id: typeId },
      data: {
        name: dto.name,
        domain: dto.domain,
        ref_type: dto.refType ?? before.ref_type,
        form_schema_id: dto.formSchemaId ? toId(dto.formSchemaId) : before.form_schema_id,
        customer_form_schema_id: dto.customerFormSchemaId ? toId(dto.customerFormSchemaId) : before.customer_form_schema_id,
        flow_schema_id: dto.flowSchemaId ? toId(dto.flowSchemaId) : before.flow_schema_id,
        number_rule_code: dto.numberRuleCode ?? before.number_rule_code,
        is_money: dto.isMoney ?? before.is_money,
        hooks: (dto.hooks ?? before.hooks) as Prisma.InputJsonValue,
        initiators: (dto.initiators ?? before.initiators) as Prisma.InputJsonValue,
        acceptor_rule: (dto.acceptorRule ?? before.acceptor_rule) as Prisma.InputJsonValue,
        remark: dto.remark ?? before.remark,
        updated_by: BigInt(user.userId),
      },
    });
    await this.audit.log({
      module: 'engine.type',
      action: 'UPDATE',
      targetType: 'biz_bill_type',
      targetId: typeId,
      before,
      after: row,
      operator: user,
    });
    return { id: typeId.toString() };
  }

  @Post('bill-types/:id/publish')
  @Perm('engine:type:publish')
  @ApiOperation({ summary: '发布类型（校验表单、流程、编号规则、钩子均存在）' })
  async publish(@Param('id') id: string, @CurrentUser() user: UserContext) {
    const typeId = toId(id);
    const type = await this.prisma.biz_bill_type.findUnique({ where: { id: typeId } });
    if (!type) throw BizException.notFound('单据类型不存在');
    if (!type.flow_schema_id) throw new BizException(ErrorCode.FLOW_NOT_PUBLISHED, '未绑定流程模板');
    const flow = await this.prisma.biz_flow_schema.findUnique({ where: { id: type.flow_schema_id } });
    if (!flow || flow.status !== 'PUBLISHED') throw new BizException(ErrorCode.FLOW_NOT_PUBLISHED, '流程模板未发布');
    if (type.form_schema_id) {
      const form = await this.prisma.biz_form_schema.findUnique({ where: { id: type.form_schema_id } });
      if (!form || form.status !== 'PUBLISHED') throw new BizException(ErrorCode.FORM_INVALID, '表单模板未发布');
    }
    if (type.number_rule_code) {
      const rule = await this.prisma.sys_number_rule.findFirst({ where: { biz_type: type.number_rule_code } });
      if (!rule) throw BizException.param(`编号规则未配置：${type.number_rule_code}`);
    }
    const row = await this.prisma.biz_bill_type.update({
      where: { id: typeId },
      data: { status: 'ENABLED', updated_by: BigInt(user.userId) },
    });
    await this.audit.log({
      module: 'engine.type',
      action: 'PUBLISH',
      targetType: 'biz_bill_type',
      targetId: typeId,
      before: { status: type.status },
      after: { status: row.status },
      operator: user,
    });
    return { id: typeId.toString(), status: row.status };
  }

  @Post('bill-types/:id/trial')
  @Perm('engine:type:publish')
  @ApiOperation({ summary: '灰度试运行（仅名单内用户可发起）' })
  async trial(@Param('id') id: string, @CurrentUser() user: UserContext) {
    const row = await this.prisma.biz_bill_type.update({
      where: { id: toId(id) },
      data: { status: 'TRIAL', updated_by: BigInt(user.userId) },
    });
    return { id: row.id.toString(), status: row.status };
  }

  // ---------------- 流程模板 ----------------
  @Get('flow-schemas')
  @Perm('engine:flow:list')
  @ApiOperation({ summary: '流程模板列表（按 code 分组取各版本）' })
  async flows(@Query() query: PageQueryDto) {
    const where: Prisma.biz_flow_schemaWhereInput = {};
    if (query.keyword) where.OR = [{ code: { contains: query.keyword } }, { name: { contains: query.keyword } }];
    if (query.status) where.status = query.status;
    const [total, rows] = await Promise.all([
      this.prisma.biz_flow_schema.count({ where }),
      this.prisma.biz_flow_schema.findMany({ where, orderBy: [{ code: 'asc' }, { version: 'desc' }], skip: query.skip, take: query.pageSize }),
    ]);
    return pageResult(rows, total, query);
  }

  @Post('flow-schemas')
  @Perm('engine:flow:create')
  @ApiOperation({ summary: '新建流程模板（草稿，version=1）' })
  async createFlow(@Body() dto: FlowSchemaDto, @CurrentUser() user: UserContext) {
    if (!dto.code || !dto.name) throw BizException.param('code 与 name 必填');
    const exists = await this.prisma.biz_flow_schema.findFirst({ where: { code: dto.code } });
    if (exists) throw BizException.param('流程编码已存在，修改请使用新版本接口');
    const row = await this.prisma.biz_flow_schema.create({
      data: {
        code: dto.code,
        name: dto.name,
        version: 1,
        schema_json: (dto.schema ?? { code: dto.code, name: dto.name, version: 1, nodes: [], edges: [] }) as Prisma.InputJsonValue,
        status: 'DRAFT',
        remark: dto.remark,
        created_by: BigInt(user.userId),
      },
    });
    return { id: row.id.toString(), version: row.version };
  }

  @Put('flow-schemas/:id')
  @Perm('engine:flow:update')
  @ApiOperation({ summary: '保存流程草稿（已发布版本不可改）' })
  async updateFlow(@Param('id') id: string, @Body() dto: FlowSchemaDto, @CurrentUser() user: UserContext) {
    const flowId = toId(id);
    const before = await this.prisma.biz_flow_schema.findUnique({ where: { id: flowId } });
    if (!before) throw BizException.notFound('流程模板不存在');
    if (before.status === 'PUBLISHED') throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '已发布版本不可修改，请新建版本');
    const row = await this.prisma.biz_flow_schema.update({
      where: { id: flowId },
      data: {
        schema_json: (dto.schema ?? before.schema_json) as Prisma.InputJsonValue,
        name: dto.name ?? before.name,
        remark: dto.remark ?? before.remark,
        updated_by: BigInt(user.userId),
      },
    });
    return { id: row.id.toString(), version: row.version };
  }

  @Post('flow-schemas/validate')
  @Perm('engine:flow:update')
  @ApiOperation({ summary: '校验流程 schema（不保存）' })
  async validate(@Body() dto: FlowSchemaDto) {
    const published = await this.prisma.biz_flow_schema.findMany({ where: { status: 'PUBLISHED' } });
    const issues = validateFlow(dto.schema as unknown as FlowSchema, new Set(published.map((p) => p.code)));
    return { ok: !issues.some((i) => i.level === 'ERROR'), issues };
  }

  @Post('flow-schemas/simulate')
  @Perm('engine:flow:update')
  @ApiOperation({ summary: '流程模拟运行（dry-run，不写业务数据）' })
  async simulate(@Body() dto: SimulateDto) {
    let schemaJson: Record<string, unknown>;
    if (dto.flowSchemaId) {
      const flow = await this.prisma.biz_flow_schema.findUnique({ where: { id: toId(dto.flowSchemaId) } });
      if (!flow) throw BizException.notFound('流程模板不存在');
      schemaJson = (flow.schema_json ?? {}) as Record<string, unknown>;
    } else if (dto.schema) {
      schemaJson = dto.schema;
    } else {
      throw BizException.param('请提供 flowSchemaId 或 schema');
    }
    const toBigInt = (v?: string) => (v ? BigInt(v) : null);
    return this.simulator.simulate(schemaJson as unknown as FlowSchema, {
      variables: dto.variables ?? {},
      orgId: dto.orgId ? BigInt(dto.orgId) : undefined,
      customerId: toBigInt(dto.customerId),
      initiatorId: dto.initiatorId ? BigInt(dto.initiatorId) : undefined,
      initiatorType: dto.initiatorType ?? 'STAFF',
      refType: dto.refType ?? 'ORDER',
      refId: toBigInt(dto.refId),
    });
  }

  @Post('flow-schemas/:id/publish')
  @Perm('engine:flow:publish')
  @ApiOperation({ summary: '发布流程（10 条校验通过后置为 PUBLISHED，旧版本 ARCHIVED）' })
  async publishFlow(@Param('id') id: string, @CurrentUser() user: UserContext) {
    const flowId = toId(id);
    const flow = await this.prisma.biz_flow_schema.findUnique({ where: { id: flowId } });
    if (!flow) throw BizException.notFound('流程模板不存在');
    const published = await this.prisma.biz_flow_schema.findMany({ where: { status: 'PUBLISHED' } });
    const issues = validateFlow(flow.schema_json as unknown as FlowSchema, new Set(published.map((p) => p.code)));
    const errors = issues.filter((i) => i.level === 'ERROR');
    if (errors.length) throw new BizException(ErrorCode.FLOW_INVALID, `流程校验失败：${errors.map((e) => e.message).join('；')}`, 200, errors);

    await this.prisma.$transaction(async (tx) => {
      await tx.biz_flow_schema.updateMany({
        where: { code: flow.code, status: 'PUBLISHED', id: { not: flowId } },
        data: { status: 'ARCHIVED' },
      });
      await tx.biz_flow_schema.update({
        where: { id: flowId },
        data: { status: 'PUBLISHED', updated_by: BigInt(user.userId) },
      });
      // 引用该流程任一历史版本的单据类型，统一指向刚发布的版本
      const sameCode = await tx.biz_flow_schema.findMany({ where: { code: flow.code }, select: { id: true } });
      await tx.biz_bill_type.updateMany({
        where: { flow_schema_id: { in: sameCode.map((x) => x.id) } },
        data: { flow_schema_id: flow.id },
      });
    });
    await this.audit.log({
      module: 'engine.flow',
      action: 'PUBLISH',
      targetType: 'biz_flow_schema',
      targetId: flowId,
      before: { status: flow.status },
      after: { status: 'PUBLISHED' },
      operator: user,
    });
    return { id: flowId.toString(), version: flow.version, status: 'PUBLISHED', warnings: issues.filter((i) => i.level === 'WARN') };
  }

  @Get('flow-schemas/:id/versions')
  @Perm('engine:flow:list')
  @ApiOperation({ summary: '流程版本历史' })
  async versions(@Param('id') id: string) {
    const flow = await this.prisma.biz_flow_schema.findUnique({ where: { id: toId(id) } });
    if (!flow) throw BizException.notFound('流程模板不存在');
    const rows = await this.prisma.biz_flow_schema.findMany({ where: { code: flow.code }, orderBy: { version: 'desc' } });
    return rows.map((r) => ({ id: r.id.toString(), version: r.version, status: r.status, updatedAt: r.updated_at }));
  }

  @Get('flow-schemas/:id/diff')
  @Perm('engine:flow:list')
  @ApiOperation({ summary: '版本差异比对（节点/连线增删改）' })
  async diff(@Param('id') id: string, @Query('compare') compare: string) {
    const base = await this.prisma.biz_flow_schema.findUnique({ where: { id: toId(id) } });
    if (!base) throw BizException.notFound('流程模板不存在');
    if (!compare) throw BizException.param('缺少 compare 版本 ID');
    const other = await this.prisma.biz_flow_schema.findUnique({ where: { id: toId(compare) } });
    if (!other || other.code !== base.code) throw BizException.param('只能比对同一流程编码的版本');
    const a = (base.schema_json ?? {}) as { nodes: Array<Record<string, any>>; edges: Array<Record<string, any>> };
    const b = (other.schema_json ?? {}) as { nodes: Array<Record<string, any>>; edges: Array<Record<string, any>> };
    return { base: { id: base.id.toString(), version: base.version, status: base.status }, compare: { id: other.id.toString(), version: other.version, status: other.status }, diff: diffFlowSchemas(a, b) };
  }

  @Post('flow-schemas/:id/rollback')
  @Perm('engine:flow:publish')
  @ApiOperation({ summary: '回滚：复制历史版本为新的草稿版本' })
  async rollback(@Param('id') id: string, @CurrentUser() user: UserContext) {
    const source = await this.prisma.biz_flow_schema.findUnique({ where: { id: toId(id) } });
    if (!source) throw BizException.notFound('流程模板不存在');
    const latest = await this.prisma.biz_flow_schema.findFirst({ where: { code: source.code }, orderBy: { version: 'desc' } });
    const row = await this.prisma.biz_flow_schema.create({
      data: {
        code: source.code,
        name: source.name,
        version: (latest?.version ?? source.version) + 1,
        schema_json: source.schema_json as Prisma.InputJsonValue,
        status: 'DRAFT',
        remark: `回滚自 v${source.version}`,
        created_by: BigInt(user.userId),
      },
    });
    return { id: row.id.toString(), version: row.version };
  }

  // ---------------- 表单模板 ----------------
  @Get('form-schemas')
  @Perm('engine:form:list')
  @ApiOperation({ summary: '表单模板列表' })
  async forms(@Query() query: PageQueryDto) {
    const where: Prisma.biz_form_schemaWhereInput = {};
    if (query.keyword) where.OR = [{ code: { contains: query.keyword } }, { name: { contains: query.keyword } }];
    const [total, rows] = await Promise.all([
      this.prisma.biz_form_schema.count({ where }),
      this.prisma.biz_form_schema.findMany({ where, orderBy: [{ code: 'asc' }, { version: 'desc' }], skip: query.skip, take: query.pageSize }),
    ]);
    return pageResult(rows, total, query);
  }

  @Post('form-schemas')
  @Perm('engine:form:create')
  @ApiOperation({ summary: '新建表单模板' })
  async createForm(@Body() dto: FormSchemaDto, @CurrentUser() user: UserContext) {
    if (!dto.code || !dto.name) throw BizException.param('code 与 name 必填');
    const exists = await this.prisma.biz_form_schema.findFirst({ where: { code: dto.code } });
    if (exists) throw BizException.param('表单编码已存在');
    const row = await this.prisma.biz_form_schema.create({
      data: {
        code: dto.code,
        name: dto.name,
        schema_json: (dto.schema ?? { code: dto.code, name: dto.name, version: 1, fields: [], rules: [] }) as Prisma.InputJsonValue,
        status: 'DRAFT',
        remark: dto.remark,
        created_by: BigInt(user.userId),
      },
    });
    return { id: row.id.toString(), version: row.version };
  }

  @Put('form-schemas/:id')
  @Perm('engine:form:update')
  @ApiOperation({ summary: '保存表单草稿' })
  async updateForm(@Param('id') id: string, @Body() dto: FormSchemaDto, @CurrentUser() user: UserContext) {
    const formId = toId(id);
    const before = await this.prisma.biz_form_schema.findUnique({ where: { id: formId } });
    if (!before) throw BizException.notFound('表单模板不存在');
    if (before.status === 'PUBLISHED') throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '已发布表单不可修改');
    const row = await this.prisma.biz_form_schema.update({
      where: { id: formId },
      data: {
        schema_json: (dto.schema ?? before.schema_json) as Prisma.InputJsonValue,
        name: dto.name ?? before.name,
        remark: dto.remark ?? before.remark,
        updated_by: BigInt(user.userId),
      },
    });
    return { id: row.id.toString() };
  }

  @Post('form-schemas/validate')
  @Perm('engine:form:update')
  @ApiOperation({ summary: '校验表单 schema' })
  validateFormSchema(@Body() dto: FormSchemaDto & { forCustomer?: boolean }) {
    const issues = validateForm(dto.schema as unknown as FormSchema, dto.forCustomer === true);
    return { ok: !issues.some((i) => i.level === 'ERROR'), issues };
  }

  @Post('form-schemas/:id/publish')
  @Perm('engine:form:publish')
  @ApiOperation({ summary: '发布表单' })
  async publishForm(@Param('id') id: string, @CurrentUser() user: UserContext) {
    const formId = toId(id);
    const form = await this.prisma.biz_form_schema.findUnique({ where: { id: formId } });
    if (!form) throw BizException.notFound('表单模板不存在');
    const issues = validateForm(form.schema_json as unknown as FormSchema, false);
    const errors = issues.filter((i) => i.level === 'ERROR');
    if (errors.length) throw new BizException(ErrorCode.FORM_INVALID, errors.map((e) => e.message).join('；'));
    const row = await this.prisma.biz_form_schema.update({
      where: { id: formId },
      data: { status: 'PUBLISHED', updated_by: BigInt(user.userId) },
    });
    await this.audit.log({
      module: 'engine.form',
      action: 'PUBLISH',
      targetType: 'biz_form_schema',
      targetId: formId,
      before: { status: form.status },
      after: { status: row.status },
      operator: user,
    });
    return { id: formId.toString(), status: row.status };
  }
}
