import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsArray, IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.module';
import { ScopeService } from '../../common/security/scope.service';
import { AuditService } from '../../common/audit/audit.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Perm } from '../../common/decorators/auth.decorators';
import type { UserContext } from '../../common/auth/user-context';
import { PageQueryDto, pageResult } from '../../common/dto/page.dto';
import { BizException } from '../../common/errors/biz.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { toId } from '../../common/utils/id';
import { InstanceService } from './instance.service';
import { TaskService, type TaskAction } from './task.service';
import { HookRegistry } from './hook.registry';

class CreateBillDto {
  @IsString() @IsNotEmpty({ message: 'typeCode 必填' }) typeCode!: string;
  @IsOptional() @IsString() refType?: string;
  @IsOptional() @IsString() refId?: string;
  @IsOptional() @IsString() customerId?: string;
  @IsOptional() @IsString() title?: string;
  @IsOptional() @IsString() amount?: string;
  @IsOptional() formData?: Record<string, unknown>;
}

class CompleteDto {
  @IsIn(['APPROVE', 'REJECT', 'HANDLE', 'READ']) action!: TaskAction;
  @IsString() @IsOptional() @MaxLength(1000) comment?: string;
}

class TransferDto {
  @IsString() @IsNotEmpty() targetUserId!: string;
  @IsString() @IsOptional() comment?: string;
}

class ReasonDto {
  @IsString() @IsNotEmpty({ message: '原因必填' }) reason!: string;
}

class SubmitDto {
  @IsOptional() @IsArray() attachments?: string[];
}

@ApiTags('引擎-单据与待办')
@Controller('engine')
export class EngineBillController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly audit: AuditService,
    private readonly instance: InstanceService,
    private readonly tasks: TaskService,
    private readonly hooks: HookRegistry,
  ) {}

  @Get('bills')
  @Perm('bill:list')
  @ApiOperation({ summary: '单据列表（按数据范围）' })
  async list(@Query() query: PageQueryDto, @CurrentUser() user: UserContext) {
    const scopeWhere = await this.scope.where(user, { ownerField: null });
    const where: Prisma.biz_billWhereInput = { is_deleted: 0, ...scopeWhere };
    if (query.keyword) where.OR = [{ code: { contains: query.keyword } }, { title: { contains: query.keyword } }];
    if (query.status) where.state = { in: query.status.split(',') };
    if (query.startDate || query.endDate) {
      where.created_at = {
        ...(query.startDate ? { gte: new Date(`${query.startDate}T00:00:00+08:00`) } : {}),
        ...(query.endDate ? { lte: new Date(`${query.endDate}T23:59:59+08:00`) } : {}),
      };
    }
    const [total, rows] = await Promise.all([
      this.prisma.biz_bill.count({ where }),
      this.prisma.biz_bill.findMany({ where, orderBy: { id: 'desc' }, skip: query.skip, take: query.pageSize }),
    ]);
    const typeCodes = [...new Set(rows.map((b) => b.type_code))];
    const [types, customers] = await Promise.all([
      typeCodes.length ? this.prisma.biz_bill_type.findMany({ where: { code: { in: typeCodes } }, select: { code: true, name: true } }) : [],
      rows.some((b) => b.customer_id)
        ? this.prisma.crm_customer.findMany({ where: { id: { in: rows.map((b) => b.customer_id).filter((v): v is bigint => !!v) } }, select: { id: true, name: true } })
        : [],
    ]);
    return pageResult(
      rows.map((b) => ({
        id: b.id.toString(),
        code: b.code,
        typeCode: b.type_code,
        typeName: types.find((t) => t.code === b.type_code)?.name ?? b.type_code,
        title: b.title,
        state: b.state,
        amount: b.amount?.toFixed(2) ?? null,
        refType: b.ref_type,
        refId: b.ref_id?.toString() ?? null,
        customerId: b.customer_id?.toString() ?? null,
        customerName: customers.find((c) => c.id === b.customer_id)?.name ?? null,
        initiatorType: b.initiator_type,
        ownerUserId: b.owner_user_id?.toString() ?? null,
        createdAt: b.created_at,
        finishedAt: b.finished_at,
      })),
      total,
      query,
    );
  }

  @Post('bills')
  @Perm('bill:create')
  @ApiOperation({ summary: '发起单据（自动提交并进入流程）' })
  async create(@Body() dto: CreateBillDto, @CurrentUser() user: UserContext) {
    // P1-7：后端按单据类型 initiators 强校验发起身份（客户不可发起内部流程；前端目录过滤仅为收敛入口）
    const billType = await this.prisma.biz_bill_type.findFirst({ where: { code: dto.typeCode, is_deleted: 0 } });
    if (!billType) throw BizException.param('单据类型不存在');
    const initiators = Array.isArray(billType.initiators)
      ? (billType.initiators as Array<{ type?: string }>).map((x) => x?.type).filter(Boolean)
      : [];
    const allowed = user.type === 'CUSTOMER' ? initiators.includes('CUSTOMER') : initiators.includes('INTERNAL') || initiators.includes('STAFF');
    if (!allowed) throw new BizException(ErrorCode.NO_PERMISSION, `当前身份无权发起「${billType.name}」`, 403);
    const result = await this.instance.createBill(
      {
        typeCode: dto.typeCode,
        refType: dto.refType,
        refId: dto.refId,
        customerId: dto.customerId,
        title: dto.title,
        amount: dto.amount,
        formData: dto.formData,
      },
      user,
    );
    await this.audit.log({
      module: 'engine.bill',
      action: 'CREATE',
      targetType: 'biz_bill',
      targetId: result.billId,
      after: { typeCode: dto.typeCode, state: result.state },
      operator: user,
    });
    return result;
  }

  @Get('bills/pool')
  @Perm('bill:accept')
  @ApiOperation({ summary: '待受理池（无归属人）' })
  async pool(@Query() query: PageQueryDto) {
    const where: Prisma.biz_billWhereInput = { is_deleted: 0, owner_user_id: null, state: { in: ['SUBMITTED', 'APPROVING'] } };
    const [total, rows] = await Promise.all([
      this.prisma.biz_bill.count({ where }),
      this.prisma.biz_bill.findMany({ where, orderBy: { id: 'asc' }, skip: query.skip, take: query.pageSize }),
    ]);
    return pageResult(
      rows.map((b) => ({ id: b.id.toString(), code: b.code, typeCode: b.type_code, title: b.title, state: b.state, createdAt: b.created_at })),
      total,
      query,
    );
  }

  @Get('bills/:id')
  @Perm('bill:list')
  @ApiOperation({ summary: '单据详情（表单、流程、待办、日志、钩子）' })
  async detail(@Param('id') id: string, @CurrentUser() user: UserContext) {
    const billId = toId(id);
    const bill = await this.prisma.biz_bill.findFirst({ where: { id: billId, is_deleted: 0 } });
    if (!bill) throw BizException.notFound('单据不存在');
    await this.scope.assertOrg(user, bill.org_id);
    const [instance, tasks, logs, hookLogs] = await Promise.all([
      this.prisma.wf_instance.findUnique({ where: { bill_id: billId } }),
      this.prisma.wf_task.findMany({ where: { bill_id: billId }, orderBy: { id: 'asc' } }),
      this.prisma.wf_operation_log.findMany({ where: { bill_id: billId }, orderBy: { id: 'asc' } }),
      this.prisma.biz_hook_log.findMany({ where: { bill_id: billId }, orderBy: { id: 'asc' } }),
    ]);
    return {
      id: bill.id.toString(),
      code: bill.code,
      typeCode: bill.type_code,
      title: bill.title,
      state: bill.state,
      amount: bill.amount?.toFixed(2) ?? null,
      refType: bill.ref_type,
      refId: bill.ref_id?.toString() ?? null,
      customerId: bill.customer_id?.toString() ?? null,
      formData: bill.form_data,
      initiatorType: bill.initiator_type,
      initiatorId: bill.initiator_id.toString(),
      orgId: bill.org_id.toString(),
      ownerUserId: bill.owner_user_id?.toString() ?? null,
      createdAt: bill.created_at,
      finishedAt: bill.finished_at,
      instance: instance
        ? {
            id: instance.id.toString(),
            status: instance.status,
            flowCode: instance.flow_code,
            flowVersion: instance.flow_version,
            currentNodes: instance.current_nodes,
            startAt: instance.start_at,
            endAt: instance.end_at,
            result: instance.result,
          }
        : null,
      tasks: tasks.map((t) => ({
        id: t.id.toString(),
        nodeKey: t.node_key,
        nodeName: t.node_name,
        nodeType: t.node_type,
        assigneeId: t.assignee_id.toString(),
        assigneeType: t.assignee_type,
        assigneeName: t.assignee_name,
        status: t.status,
        action: t.action,
        comment: t.comment,
        dueAt: t.due_at,
        doneAt: t.done_at,
      })),
      logs: logs.map((l) => ({
        id: l.id.toString(),
        nodeKey: l.node_key,
        action: l.action,
        operatorName: l.operator_name,
        comment: l.comment,
        createdAt: l.created_at,
      })),
      hooks: hookLogs.map((h) => ({
        code: h.hook_code,
        status: h.status,
        errorMsg: h.error_msg,
        executedAt: h.executed_at,
      })),
    };
  }

  @Post('bills/:id/withdraw')
  @Perm('bill:withdraw')
  @ApiOperation({ summary: '撤回（发起人、且尚无审批动作）' })
  async withdraw(@Param('id') id: string, @CurrentUser() user: UserContext) {
    const result = await this.tasks.withdraw(toId(id), user);
    await this.audit.log({
      module: 'engine.bill',
      action: 'WITHDRAW',
      targetType: 'biz_bill',
      targetId: id,
      operator: user,
    });
    return result;
  }

  @Post('bills/:id/accept')
  @Perm('bill:accept')
  @ApiOperation({ summary: '受理认领（公共池单据）' })
  async accept(@Param('id') id: string, @CurrentUser() user: UserContext) {
    const billId = toId(id);
    const bill = await this.prisma.biz_bill.findUnique({ where: { id: billId } });
    if (!bill) throw BizException.notFound('单据不存在');
    if (bill.owner_user_id) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '该单据已被受理');
    const row = await this.prisma.biz_bill.update({
      where: { id: billId },
      data: { owner_user_id: BigInt(user.userId), accepted_at: new Date() },
    });
    await this.audit.log({
      module: 'engine.bill',
      action: 'ACCEPT',
      targetType: 'biz_bill',
      targetId: billId,
      before: { ownerUserId: null },
      after: { ownerUserId: user.userId },
      operator: user,
    });
    return { billId: id, ownerUserId: row.owner_user_id?.toString(), acceptedAt: row.accepted_at };
  }

  @Post('bills/:id/terminate')
  @Perm('bill:handle')
  @ApiOperation({ summary: '管理员终止单据' })
  async terminate(@Param('id') id: string, @Body() dto: ReasonDto, @CurrentUser() user: UserContext) {
    const result = await this.tasks.terminate(toId(id), dto.reason, user);
    await this.audit.log({
      module: 'engine.bill',
      action: 'TERMINATE',
      targetType: 'biz_bill',
      targetId: id,
      after: { reason: dto.reason },
      operator: user,
    });
    return result;
  }

  /** 类型编码 -> {字段code: 中文label}，内部表单与客户表单字段合并 */
  private async formLabels(typeCodes: string[]) {
    const out = new Map<string, Map<string, string>>();
    if (!typeCodes.length) return out;
    const types = await this.prisma.biz_bill_type.findMany({
      where: { code: { in: typeCodes } },
      select: { code: true, form_schema_id: true, customer_form_schema_id: true },
    });
    const schemaIds = [...new Set(types.flatMap((t) => [t.form_schema_id, t.customer_form_schema_id]).filter(Boolean))] as bigint[];
    const schemas = schemaIds.length ? await this.prisma.biz_form_schema.findMany({ where: { id: { in: schemaIds } } }) : [];
    for (const t of types) {
      const map = new Map<string, string>();
      for (const id of [t.form_schema_id, t.customer_form_schema_id]) {
        const s = schemas.find((x) => x.id === id);
        const fields = ((s?.schema_json ?? {}) as { fields?: Array<{ code: string; label?: string }> }).fields ?? [];
        for (const f of fields) map.set(f.code, f.label || f.code);
      }
      out.set(t.code, map);
    }
    return out;
  }

  /** 内置字段中文名：类型未配置表单 schema 时的兜底，避免审批人看到英文 key */
  private static readonly FIELD_LABELS: Record<string, string> = {
    orderId: '订单', orderCode: '订单编号', orderEquipmentId: '订单设备', acceptType: '验收类型',
    result: '验收结果', hourMeter: '工时表读数(h)', fuelLevel: '油量(L)', amount: '金额',
    content: '申请内容', remark: '备注', reason: '原因', expectAt: '期望时间',
    originalDeposit: '原押金单', equipmentId: '设备', equipmentCode: '设备编号', faultDesc: '故障描述',
    faultLevel: '故障等级', occurredAt: '发生时间', changeType: '变更类型', effectiveDate: '生效日期',
    depositAmount: '押金金额', customerName: '客户', startDate: '开始日期', endDate: '结束日期', rentType: '租赁方式',
    totalAmount: '合同总额', taxRate: '税率', qualFiles: '资质附件', creditLimit: '信用额度',
    contactPerson: '联系人', phone: '联系电话', address: '联系地址', amountDelta: '金额变动',
    requestType: '请求类型', urgency: '紧急程度', lineId: '结算明细行', orderNo: '订单编号',
    customerType: '客户类型', customer_type: '客户类型', contactName: '联系人', contactPhone: '联系电话',
    creditCode: '统一社会信用代码', legalPerson: '法定代表人',
  };

  /** 枚举值中文：审批时直接可读 */
  private static readonly VALUE_LABELS: Record<string, Record<string, string>> = {
    result: { PASS: '合格', FAIL: '不合格', CONDITIONAL: '有条件通过' },
    acceptType: { IN: '进场', OUT: '退场' },
    rentType: { YEAR: '按年', MONTH: '按月', DAY: '按天', SHIFT: '按台班', HOUR: '按小时', VOLUME: '按方量', TON_KM: '按吨公里' },
    billingUnit: { YEAR: '按年', MONTH: '按月', DAY: '按天', SHIFT: '按台班', HOUR: '按小时', VOLUME: '按方量', TON_KM: '按吨公里' },
    changeType: { ADD: '新增', MODIFY: '变更', PRICE: '价格调整', OTHER: '其他' },
    requestType: { REPAIR: '报修', MAINTENANCE: '保养', PARTS: '配件', FUEL: '油料', OPERATOR: '人员', TRANSPORT: '运输' },
    urgency: { LOW: '一般', NORMAL: '普通', HIGH: '紧急', URGENT: '特急' },
    customerType: { MINING_OWNER: '矿山业主', MINING_CONTRACTOR: '矿山承包方', OTHER: '其他企业' },
    customer_type: { MINING_OWNER: '矿山业主', MINING_CONTRACTOR: '矿山承包方', OTHER: '其他企业' },
  };

  /** 内部主键字段：单据标题已含订单号，不向审批人暴露数据库 id */
  private static readonly HIDDEN_FIELDS = new Set(['orderId', 'orderEquipmentId', 'lineId']);

  /** 值格式化：税率转百分比、日期截取、附件数组拼接，避免审批人看到裸英文/裸数值 */
  private static formatValue(key: string, value: unknown): string {
    const text = String(value ?? '');
    if (key === 'taxRate') {
      const n = Number(text);
      if (!Number.isNaN(n)) return `${Math.round(n * 10000) / 100}%`;
    }
    if (Array.isArray(value)) {
      return value.map((v) => EngineBillController.formatValue(key, v)).filter(Boolean).join('、');
    }
    if (/Date$|At$/.test(key) && /^\d{4}-\d{2}-\d{2}/.test(text)) {
      return text.slice(0, 10);
    }
    return text;
  }

  private renderFields(data: unknown, labels: Map<string, string>, title?: string | null) {
    if (!data || typeof data !== 'object') return [] as Array<{ label: string; value: string }>;
    const skip = new Set(['desc', 'orderNo']);
    return Object.entries(data as Record<string, unknown>)
      .filter(([k, v]) => !skip.has(k) && !EngineBillController.HIDDEN_FIELDS.has(k) && v !== null && v !== undefined && v !== '')
      .map(([k, v]) => ({
        label: labels.get(k) || EngineBillController.FIELD_LABELS[k] || k,
        value: EngineBillController.VALUE_LABELS[k]?.[String(v)] ?? EngineBillController.formatValue(k, v),
      }))
      .filter((f) => f.value.trim() !== '' && (!title || f.value !== title));
  }

  @Get('tasks/todo')
  @ApiOperation({ summary: '我的待办' })
  async todo(@Query() query: PageQueryDto, @CurrentUser() user: UserContext) {
    // SUBPROCESS 的“子流程等待”占位任务不进入我的待办：它只是挂起标记，由子实例完成时自动了结
    const where: Prisma.wf_taskWhereInput = { assignee_id: BigInt(user.userId), assignee_type: user.type, status: 'PENDING', node_type: { not: 'SUBPROCESS' } };
    const [total, rows] = await Promise.all([
      this.prisma.wf_task.count({ where }),
      this.prisma.wf_task.findMany({ where, orderBy: [{ due_at: 'asc' }, { id: 'asc' }], skip: query.skip, take: query.pageSize }),
    ]);
    const billIds = [...new Set(rows.map((r) => r.bill_id))];
    const bills = billIds.length ? await this.prisma.biz_bill.findMany({ where: { id: { in: billIds } } }) : [];
    const initiatorIds = [...new Set(bills.filter((b) => b.initiator_type !== 'CUSTOMER').map((b) => b.initiator_id))];
    const initiators = initiatorIds.length
      ? await this.prisma.sys_user.findMany({ where: { id: { in: initiatorIds } }, select: { id: true, name: true } })
      : [];
    // 审批人必须能看到单据内容：按类型取表单字段中文名，避免“只看标题就盲批”
    const labels = await this.formLabels([...new Set(bills.map((b) => b.type_code))]);
    return pageResult(
      rows.map((t) => {
        const bill = bills.find((b) => b.id === t.bill_id);
        const initiatorName = bill?.initiator_type === 'CUSTOMER'
          ? '客户'
          : initiators.find((u) => u.id === bill?.initiator_id)?.name ?? null;
        return {
          id: t.id.toString(),
          billId: t.bill_id.toString(),
          billCode: bill?.code,
          billTitle: bill?.title,
          typeCode: bill?.type_code,
          nodeKey: t.node_key,
          nodeName: t.node_name,
          nodeType: t.node_type,
          initiatorId: bill?.initiator_id?.toString() ?? null,
          initiatorType: bill?.initiator_type ?? null,
          initiatorName,
          formData: (bill?.form_data ?? null) as Record<string, unknown> | null,
          formFields: this.renderFields(bill?.form_data, labels.get(bill?.type_code ?? '') ?? new Map<string, string>(), bill?.title),
          dueAt: t.due_at,
          createdAt: t.created_at,
        };
      }),
      total,
      query,
    );
  }

  @Get('tasks/done')
  @ApiOperation({ summary: '我的已办' })
  async done(@Query() query: PageQueryDto, @CurrentUser() user: UserContext) {
    const where: Prisma.wf_taskWhereInput = {
      assignee_id: BigInt(user.userId),
      assignee_type: user.type,
      status: { in: ['DONE', 'READ'] },
    };
    const [total, rows] = await Promise.all([
      this.prisma.wf_task.count({ where }),
      this.prisma.wf_task.findMany({ where, orderBy: { done_at: 'desc' }, skip: query.skip, take: query.pageSize }),
    ]);
    return pageResult(
      rows.map((t) => ({
        id: t.id.toString(),
        billId: t.bill_id.toString(),
        nodeName: t.node_name,
        action: t.action,
        comment: t.comment,
        doneAt: t.done_at,
      })),
      total,
      query,
    );
  }

  @Post('tasks/:id/complete')
  @Perm('bill:handle')
  @ApiOperation({ summary: '处理待办（通过/驳回/办理/抄送已读）' })
  async complete(@Param('id') id: string, @Body() dto: CompleteDto, @CurrentUser() user: UserContext) {
    const result = await this.tasks.complete(toId(id), dto.action, dto.comment ?? '', user);
    await this.audit.log({
      module: 'engine.task',
      action: dto.action,
      targetType: 'wf_task',
      targetId: id,
      after: { comment: dto.comment, billState: result.billState },
      operator: user,
    });
    return result;
  }

  @Post('tasks/:id/transfer')
  @Perm('bill:handle')
  @ApiOperation({ summary: '转办' })
  async transfer(@Param('id') id: string, @Body() dto: TransferDto, @CurrentUser() user: UserContext) {
    const result = await this.tasks.transfer(toId(id), dto.targetUserId, dto.comment ?? '', user);
    await this.audit.log({
      module: 'engine.task',
      action: 'TRANSFER',
      targetType: 'wf_task',
      targetId: id,
      after: { targetUserId: dto.targetUserId },
      operator: user,
    });
    return result;
  }

  @Post('tasks/:id/add-sign')
  @Perm('bill:handle')
  @ApiOperation({ summary: '加签' })
  async addSign(@Param('id') id: string, @Body() dto: TransferDto, @CurrentUser() user: UserContext) {
    return this.tasks.addSign(toId(id), dto.targetUserId, dto.comment ?? '', user);
  }

  @Get('hooks')
  @Perm('engine:type:list')
  @ApiOperation({ summary: '可用钩子清单' })
  hooksList() {
    return { codes: this.hooks.codes() };
  }

  @Get('hook-logs')
  @Perm('engine:type:list')
  @ApiOperation({ summary: '钩子执行日志' })
  async hookLogs(@Query() query: PageQueryDto) {
    const where: Prisma.biz_hook_logWhereInput = query.status ? { status: query.status } : {};
    const [total, rows] = await Promise.all([
      this.prisma.biz_hook_log.count({ where }),
      this.prisma.biz_hook_log.findMany({ where, orderBy: { id: 'desc' }, skip: query.skip, take: query.pageSize }),
    ]);
    return pageResult(rows, total, query);
  }

  @Post('bills/:id/submit')
  @Perm('bill:submit')
  @ApiOperation({ summary: '提交草稿单据（当前版本创建即提交，此接口用于历史草稿）' })
  async submit(@Param('id') id: string, @Body() dto: SubmitDto) {
    void dto;
    const bill = await this.prisma.biz_bill.findUnique({ where: { id: toId(id) } });
    if (!bill) throw BizException.notFound('单据不存在');
    throw new BizException(ErrorCode.BILL_STATE_INVALID, `当前单据状态为 ${bill.state}，无需再次提交`);
  }
}
