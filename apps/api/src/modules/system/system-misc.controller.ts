import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsArray, IsInt, IsOptional, IsString, MaxLength } from 'class-validator';
import { PrismaService } from '../../common/prisma/prisma.module';
import { AuditService } from '../../common/audit/audit.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Perm, Public } from '../../common/decorators/auth.decorators';
import type { UserContext } from '../../common/auth/user-context';
import { PageQueryDto, pageResult } from '../../common/dto/page.dto';
import { buildXlsx } from '../../common/xlsx/xlsx-writer';
import { toId } from '../../common/utils/id';
import { BizException } from '../../common/errors/biz.exception';
import { Prisma } from '@prisma/client';

class DictItemDto {
  @IsString() @MaxLength(64) dictCode!: string;
  @IsString() @MaxLength(64) value!: string;
  @IsString() @MaxLength(64) label!: string;
  @IsOptional() @IsString() color?: string;
  @IsOptional() @IsInt() sort?: number;
  @IsOptional() @IsString() status?: string;
}

class ConfigUpdateDto {
  @IsArray() items!: Array<{ key: string; value: string }>;
}

@ApiTags('系统-字典参数审计')
@Controller('system')
export class SystemMiscController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Public()
  @Get('branding')
  @ApiOperation({ summary: '品牌与登录页配置（免登录，仅暴露白名单键）' })
  async branding() {
    const keys = [
      'system.name', 'system.shortName', 'system.logoText', 'system.logoUrl', 'system.copyright',
      'login.title', 'login.subtitle', 'login.bgUrl', 'login.notice', 'login.showDemoAccounts',
      'ui.label.customer', 'ui.label.contract', 'ui.label.order', 'ui.label.equipment',
      'ui.label.worklog', 'ui.label.settlement', 'ui.label.finance', 'ui.label.report',
    ];
    const rows = await this.prisma.sys_config.findMany({ where: { config_key: { in: keys } } });
    const map = Object.fromEntries(rows.map((r) => [r.config_key, r.config_value]));
    return {
      name: map['system.name'] ?? 'EquipHire Management',
      shortName: map['system.shortName'] ?? 'EHM',
      logoText: map['system.logoText'] ?? 'EHM',
      logoUrl: map['system.logoUrl'] ?? '',
      copyright: map['system.copyright'] ?? '© 2026 EquipHire Management Contributors',
      loginTitle: map['login.title'] ?? 'EquipHire Management',
      loginSubtitle: map['login.subtitle'] ?? '工程机械租赁一体化管理平台',
      loginBgUrl: map['login.bgUrl'] ?? '',
      loginNotice: map['login.notice'] ?? '',
      // 演示账号提示只在非生产环境、且未显式关闭时返回；生产环境永不暴露账号清单
      showDemoAccounts:
        process.env.NODE_ENV !== 'production'
        && process.env.DEMO_ACCOUNTS !== 'false'
        && map['login.showDemoAccounts'] === 'true',
      labels: {
        customer: map['ui.label.customer'] || '客户管理',
        contract: map['ui.label.contract'] || '合同管理',
        order: map['ui.label.order'] || '租赁订单',
        equipment: map['ui.label.equipment'] || '设备台账',
        worklog: map['ui.label.worklog'] || '工时与方量',
        settlement: map['ui.label.settlement'] || '结算复核',
        finance: map['ui.label.finance'] || '应收与核销',
        report: map['ui.label.report'] || '经营报表',
      },
    };
  }

  @Get('dict-types')
  @Perm('system:dict:update')
  @ApiOperation({ summary: '字典类型管理列表（含停用）' })
  async dictTypes(@Query() query: PageQueryDto) {
    const where = query.keyword ? { OR: [{ code: { contains: query.keyword } }, { name: { contains: query.keyword } }] } : {};
    const [total, rows] = await Promise.all([
      this.prisma.sys_dict_type.count({ where }),
      this.prisma.sys_dict_type.findMany({ where, orderBy: { id: 'asc' }, skip: query.skip, take: query.pageSize }),
    ]);
    return pageResult(rows, total, query);
  }

  @Post('dict-types')
  @Perm('system:dict:update')
  @ApiOperation({ summary: '新增字典类型' })
  async createDictType(@Body() body: { code: string; name: string; remark?: string }, @CurrentUser() user: UserContext) {
    if (!body.code || !body.name) throw BizException.param('字典编码与名称必填');
    const dup = await this.prisma.sys_dict_type.findFirst({ where: { code: body.code } });
    if (dup) throw BizException.param('字典编码已存在');
    const row = await this.prisma.sys_dict_type.create({ data: { code: body.code, name: body.name, remark: body.remark, status: 'ENABLED' } });
    await this.audit.log({ module: 'system.dict', action: 'CREATE_TYPE', targetType: 'sys_dict_type', targetId: row.id, after: row, operator: user });
    return row;
  }

  @Put('dict-types/:id')
  @Perm('system:dict:update')
  @ApiOperation({ summary: '修改字典类型' })
  async updateDictType(@Param('id') id: string, @Body() body: { name?: string; status?: string; remark?: string }, @CurrentUser() user: UserContext) {
    const row = await this.prisma.sys_dict_type.update({ where: { id: toId(id) }, data: { name: body.name, status: body.status, remark: body.remark } });
    await this.audit.log({ module: 'system.dict', action: 'UPDATE_TYPE', targetType: 'sys_dict_type', targetId: row.id, after: row, operator: user });
    return row;
  }

  @Delete('dict-types/:id')
  @Perm('system:dict:update')
  @ApiOperation({ summary: '删除字典类型（存在字典项则拒绝）' })
  async removeDictType(@Param('id') id: string, @CurrentUser() user: UserContext) {
    const row = await this.prisma.sys_dict_type.findUnique({ where: { id: toId(id) } });
    if (!row) throw BizException.notFound('字典类型不存在');
    const used = await this.prisma.sys_dict_item.count({ where: { dict_code: row.code } });
    if (used) throw BizException.param('该字典下仍有字典项，请先删除字典项');
    await this.prisma.sys_dict_type.delete({ where: { id: row.id } });
    await this.audit.log({ module: 'system.dict', action: 'DELETE_TYPE', targetType: 'sys_dict_type', targetId: row.id, before: row, operator: user });
    return { deleted: true };
  }

  @Get('dict-items')
  @Perm('system:dict:update')
  @ApiOperation({ summary: '字典项管理列表（可按字典编码过滤，含停用）' })
  async dictItems(@Query() query: PageQueryDto, @Query('dictCode') dictCode?: string) {
    const where: Prisma.sys_dict_itemWhereInput = {};
    if (dictCode) where.dict_code = dictCode;
    if (query.keyword) where.OR = [{ label: { contains: query.keyword } }, { value: { contains: query.keyword } }];
    const [total, rows] = await Promise.all([
      this.prisma.sys_dict_item.count({ where }),
      this.prisma.sys_dict_item.findMany({ where, orderBy: [{ dict_code: 'asc' }, { sort: 'asc' }], skip: query.skip, take: query.pageSize }),
    ]);
    return pageResult(rows, total, query);
  }

  @Delete('dict-items/:id')
  @Perm('system:dict:update')
  @ApiOperation({ summary: '删除字典项' })
  async removeItem(@Param('id') id: string, @CurrentUser() user: UserContext) {
    const row = await this.prisma.sys_dict_item.findUnique({ where: { id: toId(id) } });
    if (!row) throw BizException.notFound('字典项不存在');
    await this.prisma.sys_dict_item.delete({ where: { id: row.id } });
    await this.audit.log({ module: 'system.dict', action: 'DELETE_ITEM', targetType: 'sys_dict_item', targetId: row.id, before: row, operator: user });
    return { deleted: true };
  }

  @Post('configs')
  @Perm('system:config:update')
  @ApiOperation({ summary: '新增参数' })
  async createConfig(@Body() body: { key: string; value: string; type?: string; remark?: string }, @CurrentUser() user: UserContext) {
    if (!body.key) throw BizException.param('参数键必填');
    const dup = await this.prisma.sys_config.findFirst({ where: { config_key: body.key } });
    if (dup) throw BizException.param('参数键已存在');
    const row = await this.prisma.sys_config.create({
      data: { config_key: body.key, config_value: body.value ?? '', config_type: body.type ?? 'STRING', remark: body.remark, updated_by: BigInt(user.userId) },
    });
    await this.audit.log({ module: 'system.config', action: 'CREATE', targetType: 'sys_config', targetId: body.key, after: row, operator: user });
    return row;
  }

  @Delete('configs/:key')
  @Perm('system:config:update')
  @ApiOperation({ summary: '删除参数' })
  async removeConfig(@Param('key') key: string, @CurrentUser() user: UserContext) {
    const row = await this.prisma.sys_config.findFirst({ where: { config_key: key } });
    if (!row) throw BizException.notFound('参数不存在');
    await this.prisma.sys_config.delete({ where: { config_key: key } });
    await this.audit.log({ module: 'system.config', action: 'DELETE', targetType: 'sys_config', targetId: key, before: row, operator: user });
    return { deleted: true };
  }

  @Post('number-rules')
  @Perm('system:number:update')
  @ApiOperation({ summary: '新增编号规则' })
  async createNumberRule(
    @Body() body: { bizType: string; prefix: string; datePattern?: string; seqLength?: number; resetCycle?: string },
    @CurrentUser() user: UserContext,
  ) {
    if (!body.bizType || !body.prefix) throw BizException.param('业务类型与前缀必填');
    const dup = await this.prisma.sys_number_rule.findFirst({ where: { biz_type: body.bizType } });
    if (dup) throw BizException.param('该业务类型已存在编号规则');
    const row = await this.prisma.sys_number_rule.create({
      data: {
        biz_type: body.bizType,
        prefix: body.prefix,
        date_pattern: body.datePattern ?? 'yyyyMM',
        seq_length: body.seqLength ?? 4,
        reset_cycle: body.resetCycle ?? 'MONTH',
        current_seq: 0,
      },
    });
    await this.audit.log({ module: 'system.number', action: 'CREATE', targetType: 'sys_number_rule', targetId: body.bizType, after: row, operator: user });
    return row;
  }

  @Put('number-rules/:bizType')
  @Perm('system:number:update')
  @ApiOperation({ summary: '修改编号规则（已生成单号不回溯）' })
  async updateNumberRule(
    @Param('bizType') bizType: string,
    @Body() body: { prefix?: string; datePattern?: string; seqLength?: number; resetCycle?: string; status?: string },
    @CurrentUser() user: UserContext,
  ) {
    const row = await this.prisma.sys_number_rule.findFirst({ where: { biz_type: bizType } });
    if (!row) throw BizException.notFound('编号规则不存在');
    const updated = await this.prisma.sys_number_rule.update({
      where: { biz_type: bizType },
      data: { prefix: body.prefix, date_pattern: body.datePattern, seq_length: body.seqLength, reset_cycle: body.resetCycle, status: body.status } as any,
    });
    await this.audit.log({ module: 'system.number', action: 'UPDATE', targetType: 'sys_number_rule', targetId: bizType, before: row, after: updated, operator: user });
    return updated;
  }

  @Get('notice-templates')
  @Perm('system:config:list')
  @ApiOperation({ summary: '通知模板列表' })
  async notices(@Query() query: PageQueryDto) {
    const where = query.keyword ? { OR: [{ code: { contains: query.keyword } }, { name: { contains: query.keyword } }] } : {};
    const [total, rows] = await Promise.all([
      this.prisma.sys_notice_template.count({ where: { is_deleted: 0, ...where } }),
      this.prisma.sys_notice_template.findMany({ where: { is_deleted: 0, ...where }, orderBy: { id: 'asc' }, skip: query.skip, take: query.pageSize }),
    ]);
    return pageResult(rows, total, query);
  }

  @Post('notice-templates')
  @Perm('system:config:update')
  @ApiOperation({ summary: '新增通知模板' })
  async createNotice(@Body() body: Record<string, unknown>, @CurrentUser() user: UserContext) {
    if (!body.code || !body.name) throw BizException.param('模板编码与名称必填');
    return this.prisma.sys_notice_template.create({
      data: {
        code: String(body.code),
        name: String(body.name),
        channel: String(body.channel ?? 'INBOX'),
        title_tpl: body.titleTpl ? String(body.titleTpl) : null,
        content_tpl: body.contentTpl ? String(body.contentTpl) : null,
        biz_type: body.bizType ? String(body.bizType) : null,
        status: String(body.status ?? 'ENABLED'),
        remark: body.remark ? String(body.remark) : null,
        updated_by: BigInt(user.userId),
      },
    });
  }

  @Put('notice-templates/:id')
  @Perm('system:config:update')
  @ApiOperation({ summary: '修改通知模板' })
  async updateNotice(@Param('id') id: string, @Body() body: Record<string, unknown>, @CurrentUser() user: UserContext) {
    return this.prisma.sys_notice_template.update({
      where: { id: toId(id) },
      data: {
        name: body.name ? String(body.name) : undefined,
        channel: body.channel ? String(body.channel) : undefined,
        title_tpl: body.titleTpl !== undefined ? String(body.titleTpl) : undefined,
        content_tpl: body.contentTpl !== undefined ? String(body.contentTpl) : undefined,
        status: body.status ? String(body.status) : undefined,
        remark: body.remark !== undefined ? String(body.remark) : undefined,
        updated_by: BigInt(user.userId),
      },
    });
  }

  @Delete('notice-templates/:id')
  @Perm('system:config:update')
  @ApiOperation({ summary: '停用通知模板' })
  async removeNotice(@Param('id') id: string) {
    return this.prisma.sys_notice_template.update({ where: { id: toId(id) }, data: { is_deleted: 1, status: 'DISABLED' } });
  }


  @Get('dicts')
  @ApiOperation({ summary: '全部字典（含字典项，登录即可）' })
  async dicts() {
    const [types, items] = await Promise.all([
      this.prisma.sys_dict_type.findMany({ where: { status: 'ENABLED' }, orderBy: { id: 'asc' } }),
      this.prisma.sys_dict_item.findMany({ where: { status: 'ENABLED' }, orderBy: [{ sort: 'asc' }, { id: 'asc' }] }),
    ]);
    return types.map((t) => ({
      code: t.code,
      name: t.name,
      items: items
        .filter((i) => i.dict_code === t.code)
        .map((i) => ({ value: i.value, label: i.label, color: i.color, sort: i.sort })),
    }));
  }

  @Get('dicts/:code')
  @ApiOperation({ summary: '单字典项' })
  async dict(@Param('code') code: string) {
    const items = await this.prisma.sys_dict_item.findMany({
      where: { dict_code: code, status: 'ENABLED' },
      orderBy: { sort: 'asc' },
    });
    return items.map((i) => ({ value: i.value, label: i.label, color: i.color }));
  }

  @Post('dict-items')
  @Perm('system:dict:update')
  @ApiOperation({ summary: '新增字典项' })
  async createItem(@Body() dto: DictItemDto, @CurrentUser() user: UserContext) {
    const row = await this.prisma.sys_dict_item.create({
      data: {
        dict_code: dto.dictCode,
        value: dto.value,
        label: dto.label,
        color: dto.color,
        sort: dto.sort ?? 0,
        status: dto.status ?? 'ENABLED',
      },
    });
    await this.audit.log({
      module: 'system.dict',
      action: 'CREATE',
      targetType: 'sys_dict_item',
      targetId: row.id,
      after: row,
      operator: user,
    });
    return { id: row.id.toString() };
  }

  @Put('dict-items/:id')
  @Perm('system:dict:update')
  @ApiOperation({ summary: '修改字典项' })
  async updateItem(@Param('id') id: string, @Body() dto: DictItemDto, @CurrentUser() user: UserContext) {
    const itemId = toId(id);
    const before = await this.prisma.sys_dict_item.findUnique({ where: { id: itemId } });
    const row = await this.prisma.sys_dict_item.update({
      where: { id: itemId },
      data: { label: dto.label, color: dto.color, sort: dto.sort, status: dto.status ?? before?.status },
    });
    await this.audit.log({
      module: 'system.dict',
      action: 'UPDATE',
      targetType: 'sys_dict_item',
      targetId: itemId,
      before,
      after: row,
      operator: user,
    });
    return { id: itemId.toString() };
  }

  @Get('configs')
  @Perm('system:config:list')
  @ApiOperation({ summary: '参数列表' })
  async configs(@Query('keyword') keyword?: string) {
    const rows = await this.prisma.sys_config.findMany({
      where: keyword ? { config_key: { contains: keyword } } : {},
      orderBy: { config_key: 'asc' },
    });
    return rows.map((r) => ({ key: r.config_key, value: r.config_value, type: r.config_type, remark: r.remark }));
  }

  @Put('configs')
  @Perm('system:config:update')
  @ApiOperation({ summary: '批量更新参数' })
  async updateConfigs(@Body() dto: ConfigUpdateDto, @CurrentUser() user: UserContext) {
    for (const item of dto.items) {
      const before = await this.prisma.sys_config.findFirst({ where: { config_key: item.key } });
      await this.prisma.sys_config.upsert({
        where: { config_key: item.key },
        create: { config_key: item.key, config_value: item.value, updated_by: BigInt(user.userId) },
        update: { config_value: item.value, updated_by: BigInt(user.userId), updated_at: new Date() },
      });
      await this.audit.log({
        module: 'system.config',
        action: 'UPDATE',
        targetType: 'sys_config',
        targetId: item.key,
        before: before ? { value: before.config_value } : null,
        after: { value: item.value },
        operator: user,
      });
    }
    return { updated: dto.items.length };
  }

  private auditWhere(
    query: PageQueryDto,
    filters: { module?: string; targetId?: string; targetType?: string; traceId?: string; operatorId?: string },
  ): Record<string, unknown> {
    const where: Record<string, unknown> = {};
    if (filters.module) where.module = filters.module;
    if (filters.targetId) where.target_id = filters.targetId;
    if (filters.targetType) where.target_type = filters.targetType;
    if (filters.traceId) where.trace_id = filters.traceId;
    if (filters.operatorId) where.operator_id = BigInt(filters.operatorId);
    if (query.keyword) where.operator_name = { contains: query.keyword };
    if (query.startDate || query.endDate) {
      where.created_at = {
        ...(query.startDate ? { gte: new Date(`${query.startDate}T00:00:00+08:00`) } : {}),
        ...(query.endDate ? { lte: new Date(`${query.endDate}T23:59:59+08:00`) } : {}),
      };
    }
    return where;
  }

  @Get('audit-logs')
  @Perm('system:audit:list')
  @ApiOperation({ summary: '审计日志（按时间倒序；支持 traceId/操作人/对象类型/对象ID 过滤）' })
  async logs(
    @Query() query: PageQueryDto,
    @Query('module') module?: string,
    @Query('targetId') targetId?: string,
    @Query('targetType') targetType?: string,
    @Query('traceId') traceId?: string,
    @Query('operatorId') operatorId?: string,
  ) {
    const where = this.auditWhere(query, { module, targetId, targetType, traceId, operatorId });
    const [total, rows] = await Promise.all([
      this.prisma.sys_audit_log.count({ where }),
      this.prisma.sys_audit_log.findMany({ where, orderBy: { id: 'desc' }, skip: query.skip, take: query.pageSize }),
    ]);
    return pageResult(rows, total, query);
  }

  @Get('audit-logs/export.xlsx')
  @Perm('system:audit:list')
  @ApiOperation({ summary: '审计日志导出 XLSX（按 traceId/操作人/对象过滤，base64）' })
  async exportLogs(
    @CurrentUser() user: UserContext,
    @Query() query: PageQueryDto,
    @Query('module') module?: string,
    @Query('targetId') targetId?: string,
    @Query('targetType') targetType?: string,
    @Query('traceId') traceId?: string,
    @Query('operatorId') operatorId?: string,
  ) {
    const where = this.auditWhere(query, { module, targetId, targetType, traceId, operatorId });
    const rows = await this.prisma.sys_audit_log.findMany({ where, orderBy: { id: 'desc' }, take: 5000 });
    const headers = ['ID', '时间', '模块', '动作', '对象类型', '对象ID', '操作人', '操作人ID', 'IP', 'traceId', '变更前', '变更后'];
    const dataRows = rows.map((r) => [
      String(r.id),
      r.created_at.toISOString(),
      r.module,
      r.action,
      r.target_type ?? '',
      r.target_id ?? '',
      r.operator_name ?? '',
      r.operator_id ? String(r.operator_id) : '',
      r.ip ?? '',
      r.trace_id ?? '',
      JSON.stringify(r.before_json ?? ''),
      JSON.stringify(r.after_json ?? ''),
    ]);
    const infoRows: Array<Array<string | number | null>> = [
      ['生成人', `${user.name}（ID ${user.userId}）`],
      ['生成时间', new Date().toISOString()],
      ['过滤条件', [module && `module=${module}`, targetType && `type=${targetType}`, targetId && `id=${targetId}`, traceId && `trace=${traceId}`, operatorId && `operator=${operatorId}`].filter(Boolean).join(', ')],
      ['说明', '审计行不可删除；row_hash 为行内防篡改摘要，链式防删除校验见未决事项。'],
    ];
    const buffer = buildXlsx([
      { name: '审计日志', headers, rows: dataRows },
      { name: '生成信息', headers: ['项', '内容'], rows: infoRows },
    ]);
    await this.audit.log({
      module: 'system', action: 'audit.export.xlsx', targetType: 'sys_audit_log',
      after: { rows: rows.length, traceId, operatorId, targetType }, operator: user,
    });
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    return {
      fileName: `审计日志_${stamp}_${Date.now()}.xlsx`,
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      bytes: buffer.toString('base64'),
      size: buffer.length,
    };
  }

  @Get('number-rules')
  @Perm('system:number:list')
  @ApiOperation({ summary: '编号规则列表' })
  async numberRules() {
    const rows = await this.prisma.sys_number_rule.findMany({ orderBy: { biz_type: 'asc' } });
    return rows.map((r) => ({
      bizType: r.biz_type,
      prefix: r.prefix,
      datePattern: r.date_pattern,
      seqLength: r.seq_length,
      resetCycle: r.reset_cycle,
      currentSeq: r.current_seq,
      currentPeriod: r.current_period,
      sample: `${r.prefix}${r.current_period ?? ''}${String(r.current_seq + 1).padStart(r.seq_length, '0')}`,
    }));
  }
}
