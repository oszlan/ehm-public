import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { evaluateCondition } from '@equiphare/shared';
import { PrismaService } from '../../common/prisma/prisma.module';
import { NumberService } from '../../common/number/number.service';
import { BizException } from '../../common/errors/biz.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { UserContext } from '../../common/auth/user-context';
import { AssigneeResolver } from './assignee.resolver';
import { HookRegistry, type HookContext } from './hook.registry';
import type { FlowEdge, FlowNode, FlowSchema } from './engine.types';

type Tx = Prisma.TransactionClient;

/** 表单定义的最小形状（用于描述性字段兜底） */
type FormLike = { fields?: Array<{ code: string; label?: string; required?: boolean; requiredOn?: string[]; type?: string }> };

export interface CreateBillInput {
  typeCode: string;
  refType?: string;
  refId?: string | bigint | null;
  customerId?: string | bigint | null;
  /** 业务实体所属组织（订单/押金/结算的组织）；缺省回退发起人主组织 */
  orgId?: string | bigint | null;
  title?: string;
  amount?: string | null;
  formData?: Record<string, unknown>;
  /** 外部已取号时复用（如订单变更单：业务单号与流程单据号必须同一个，避免同前缀双号） */
  code?: string;
}

/**
 * 流程引擎运行态（docs/04 第 5 节）
 * - 发起：校验类型/发起人/表单 → 落 biz_bill + wf_instance → 从 START 推进
 * - 推进：条件网关、并行分叉/汇聚、审批/办理/签字/抄送、延时、子流程
 * - 结束：实例 PASS → 执行类型钩子（同一事务）→ 单据 APPROVED/EXECUTING/COMPLETED
 */
@Injectable()
export class InstanceService {
  private readonly logger = new Logger('FlowEngine');

  constructor(
    private readonly prisma: PrismaService,
    private readonly number: NumberService,
    private readonly resolver: AssigneeResolver,
    private readonly hooks: HookRegistry,
  ) {}

  private parseSchema(raw: unknown): FlowSchema {
    return raw as unknown as FlowSchema;
  }

  private edgeTarget(edges: FlowEdge[], nodeKey: string): string | null {
    const out = edges.filter((e) => e.from === nodeKey).sort((a, b) => (a.priority ?? 1) - (b.priority ?? 1));
    return out[0]?.to ?? null;
  }

  private node(schema: FlowSchema, key: string): FlowNode | undefined {
    return schema.nodes.find((n) => n.key === key);
  }

  /**
   * 并行分叉对应的汇聚键：优先节点自身 joinKey，否则沿边 BFS 找到最近的 PARALLEL_JOIN，
   * 用其 joinKey（缺省用节点 key）。避免设计器未在分叉节点上重复填写 joinKey 时计数丢失。
   */
  private resolveJoinKey(schema: FlowSchema, from: string): string {
    const start = this.node(schema, from);
    if (start?.joinKey) return start.joinKey;
    const seen = new Set<string>([from]);
    const queue = [from];
    while (queue.length) {
      const cur = queue.shift()!;
      for (const e of schema.edges.filter((x) => x.from === cur)) {
        if (seen.has(e.to)) continue;
        seen.add(e.to);
        const n = this.node(schema, e.to);
        if (!n) continue;
        if (n.type === 'PARALLEL_JOIN') return n.joinKey ?? n.key;
        queue.push(e.to);
      }
    }
    return start?.joinKey ?? '';
  }

  /** 表达式上下文（docs/04 2.4）：引用为空时结果为 false，不抛错 */
  buildContext(bill: { form_data: unknown; amount: unknown; customer_id: bigint | null }, user?: UserContext) {
    return {
      form: (bill.form_data ?? {}) as Record<string, unknown>,
      bill: {
        amount: bill.amount ? Number(bill.amount) : 0,
        customerId: bill.customer_id?.toString() ?? null,
      },
      user: user ? { id: user.userId, name: user.name, type: user.type } : {},
    };
  }

  /** 发起单据：全程在事务内，保证单据与流程实例一致 */
  async createBill(input: CreateBillInput, user: UserContext) {
    const result = await this.prisma.$transaction(async (tx) => {
      const type = await tx.biz_bill_type.findFirst({
        where: { code: input.typeCode, is_deleted: 0 },
      });
      if (!type) throw new BizException(ErrorCode.NOT_FOUND, `单据类型不存在：${input.typeCode}`);
      if (!['ENABLED', 'TRIAL'].includes(type.status)) {
        throw new BizException(ErrorCode.BILL_STATE_INVALID, `单据类型未启用：${type.status}`);
      }
      this.assertInitiator(type, user);
      await this.assertInitiateLimit(tx, type.code, user);

      const formSchema = await this.loadFormSchema(tx, type, user);
      const formData = this.fillDescriptiveFields(formSchema?.schema_json as unknown as FormLike | undefined, { ...(input.formData ?? {}) }, input.title);
      this.validateFormData(formSchema?.schema_json as unknown as { fields?: Array<{ code: string; label: string; required?: boolean; requiredOn?: string[]; type?: string }> }, formData, user);

      // 单据组织决定审批人解析范围：由发起组织改为「业务实体组织优先」。
      // 例：集团财务为某项目部的押金发起退款，单据必须落在该项目部，
      // 否则「项目部确认」节点按集团组织解析不到项目经理，流程被阻断。
      // 调用方必须在完成业务数据范围校验后再传 orgId（本方法只做组织存在性校验）。
      const fallbackOrgId = user.primaryOrgId
        ? BigInt(user.primaryOrgId)
        : (await tx.sys_user_org.findFirst({ where: { user_id: BigInt(user.userId) } }))?.org_id;
      const orgId = input.orgId ? BigInt(input.orgId) : fallbackOrgId;
      if (!orgId) throw new BizException(ErrorCode.PARAM_INVALID, '当前账号未分配组织');
      const org = await tx.sys_org.findFirst({ where: { id: orgId, status: 'ENABLED' } });
      if (!org) throw new BizException(ErrorCode.PARAM_INVALID, '业务组织不存在或已停用');

      const flowId = type.flow_schema_id;
      if (!flowId) throw new BizException(ErrorCode.FLOW_NOT_PUBLISHED, '单据类型未绑定流程模板');
      let flow = await tx.biz_flow_schema.findFirst({ where: { id: flowId } });
      // 流程重新发布后单据类型可能仍指向已归档版本：回退到同编码的最新已发布版本，
      // 避免「设计器发布了新版本 → 所有新单据都报流程未发布」。
      if (!flow || flow.status !== 'PUBLISHED') {
        const latest = flow?.code
          ? await tx.biz_flow_schema.findFirst({ where: { code: flow.code, status: 'PUBLISHED' }, orderBy: { version: 'desc' } })
          : await tx.biz_flow_schema.findFirst({ where: { code: `FLOW_${type.code}`, status: 'PUBLISHED' }, orderBy: { version: 'desc' } });
        if (latest) {
          flow = latest;
          await tx.biz_bill_type.update({ where: { id: type.id }, data: { flow_schema_id: latest.id } });
        }
      }
      if (!flow || flow.status !== 'PUBLISHED') {
        throw new BizException(ErrorCode.FLOW_NOT_PUBLISHED, '流程模板未发布');
      }
      const schema = this.parseSchema(flow.schema_json);
      const start = schema.nodes.find((n) => n.type === 'START');
      if (!start) throw new BizException(ErrorCode.FLOW_INVALID, '流程缺少 START 节点');

      const code = input.code ?? (await this.number.nextTx(tx, type.number_rule_code ?? type.code));
      const refId = input.refId ? BigInt(input.refId) : null;
      // 客户主体即 crm_contact，客户自助发起的单据必须带客户归属：数据范围、审批展示、
      // 通过后自动落订单草稿都依赖 customer_id，缺了会导致单据“无主”。
      const customerId = input.customerId
        ? BigInt(input.customerId)
        : user.type === 'CUSTOMER'
          ? (await tx.crm_contact.findFirst({ where: { id: BigInt(user.userId), is_deleted: 0 } }))?.customer_id ?? null
          : null;
      const amount = input.amount === undefined || input.amount === null ? null : new Prisma.Decimal(input.amount);

      const bill = await tx.biz_bill.create({
        data: {
          code,
          type_code: type.code,
          title: (input.title ?? `${type.name}${code}`).slice(0, 200),
          ref_type: input.refType ?? type.ref_type,
          ref_id: refId,
          customer_id: customerId,
          amount,
          state: 'SUBMITTED',
          initiator_type: user.type,
          initiator_id: BigInt(user.userId),
          org_id: orgId,
          form_schema_version: formSchema?.version ?? null,
          form_data: formData as Prisma.InputJsonValue,
          created_by: BigInt(user.userId),
        },
      });

      const instance = await tx.wf_instance.create({
        data: {
          bill_id: bill.id,
          flow_schema_id: flow.id,
          flow_code: flow.code,
          flow_version: flow.version,
          biz_type: type.code,
          status: 'RUNNING',
          current_nodes: [] as Prisma.InputJsonValue,
        },
      });
      await tx.biz_bill.update({ where: { id: bill.id }, data: { current_instance_id: instance.id } });

      const ctx = this.buildContext(bill, user);
      await this.advance(tx, instance.id, schema, start.key, {
        billId: bill.id,
        billOrgId: orgId,
        customerId,
        refType: bill.ref_type,
        refId,
        initiatorId: BigInt(user.userId),
        initiatorType: user.type,
        formData,
        user,
      }, ctx);
      return { billId: bill.id.toString(), code: bill.code, typeCode: type.code };
    });

    const bill = await this.prisma.biz_bill.findUniqueOrThrow({ where: { id: BigInt(result.billId) } });
    return { ...result, state: bill.state, instanceId: (await this.prisma.wf_instance.findUnique({ where: { bill_id: bill.id } }))?.id.toString() };
  }

  private assertInitiator(type: { initiators: unknown; status: string; code: string }, user: UserContext) {
    const rules = Array.isArray(type.initiators) ? (type.initiators as Array<Record<string, unknown>>) : [];
    if (!rules.length) {
      if (user.type !== 'INTERNAL') {
        throw new BizException(ErrorCode.INITIATOR_NOT_ALLOWED, '该单据类型未配置发起人，仅内部用户可发起');
      }
      return;
    }
    const matched = rules.some((r) => {
      if (r.type !== user.type) return false;
      if (r.unlimited === true) return true;
      const roles = (r.roles as string[] | undefined) ?? [];
      if (!roles.length) return true;
      return roles.some((role) => user.roleCodes.includes(role));
    });
    if (!matched) throw new BizException(ErrorCode.INITIATOR_NOT_ALLOWED, '当前账号无权发起该类型单据');
    if (type.status === 'TRIAL') {
      const trialUsers = rules.flatMap((r) => ((r.trialUserIds as string[] | undefined) ?? []));
      if (trialUsers.length && !trialUsers.includes(user.userId)) {
        throw new BizException(ErrorCode.INITIATOR_NOT_ALLOWED, '该类型处于灰度试运行，当前账号不在名单内');
      }
    }
  }

  private async assertInitiateLimit(tx: Tx, typeCode: string, user: UserContext) {
    const type = await tx.biz_bill_type.findFirst({ where: { code: typeCode } });
    const rules = Array.isArray(type?.initiators) ? (type!.initiators as Array<Record<string, unknown>>) : [];
    const limits = rules.find((r) => r.type === user.type)?.limits as { maxPerDay?: number } | undefined;
    if (!limits?.maxPerDay) return;
    const since = new Date(Date.now() - 86400000);
    const count = await tx.biz_bill.count({
      where: { type_code: typeCode, initiator_id: BigInt(user.userId), initiator_type: user.type, created_at: { gte: since } },
    });
    if (count >= limits.maxPerDay) {
      throw new BizException(ErrorCode.DUPLICATE_SUBMIT, `该类型单据每日最多发起 ${limits.maxPerDay} 次`);
    }
  }

  private async loadFormSchema(tx: Tx, type: { form_schema_id: bigint | null; customer_form_schema_id: bigint | null }, user: UserContext) {
    const id = user.type === 'CUSTOMER' ? type.customer_form_schema_id : type.form_schema_id;
    if (!id) return null;
    return tx.biz_form_schema.findFirst({ where: { id } });
  }

  /**
   * 描述性必填字段兜底（评审 P1：押金收款/退款、进退场验收等由业务动作自动建单时，
   * 通用申请表单要求 content「申请内容」，但调用方没有也不应手工填这段文字）。
   *
   * 只兜底 content / remark 这类纯描述字段，值为单据标题；orderCode、customerName、
   * totalAmount 等业务字段仍然严格校验，避免用兜底掩盖真正的数据缺失。
   */
  private fillDescriptiveFields(schema: FormLike | undefined, data: Record<string, unknown>, title?: string) {
    const fields = schema?.fields ?? [];
    if (!fields.length || !title) return data;
    for (const field of fields) {
      if (field.code !== 'content' && field.code !== 'remark') continue;
      const current = data[field.code];
      if (current === undefined || current === null || current === '') data[field.code] = title;
    }
    return data;
  }

  private validateFormData(
    schema: { fields?: Array<{ code: string; label: string; required?: boolean; requiredOn?: string[]; type?: string }> } | null,
    data: Record<string, unknown>,
    user: UserContext,
  ) {
    if (!schema?.fields?.length) return;
    const missing: string[] = [];
    for (const field of schema.fields) {
      // 只读字段（订单编号、客户名称等）由系统按单据上下文回填，提交人无从填写，不参与必填校验
      if (field.type === 'DIVIDER' || field.type === 'TEXT_BLOCK' || field.type === 'READONLY') continue;
      const required =
        field.required === true || (field.requiredOn?.length ? field.requiredOn.includes(user.type) : false);
      if (!required) continue;
      const value = data[field.code];
      if (value === undefined || value === null || value === '') missing.push(field.label || field.code);
    }
    if (missing.length) throw new BizException(ErrorCode.FORM_INVALID, `必填项未填写：${missing.join('、')}`);
  }

  /** 推进流程（事务内递归）；返回是否已结束 */
  async advance(
    tx: Tx,
    instanceId: bigint,
    schema: FlowSchema,
    nodeKey: string,
    ctx: {
      billId: bigint;
      billOrgId: bigint;
      customerId: bigint | null;
      refType: string;
      refId: bigint | null;
      initiatorId: bigint;
      initiatorType: 'INTERNAL' | 'STAFF' | 'CUSTOMER';
      formData: Record<string, unknown>;
      user: UserContext;
    },
    exprCtx: Record<string, unknown>,
    depth = 0,
  ): Promise<void> {
    if (depth > 100) throw new BizException(ErrorCode.FLOW_INVALID, '流程推进层级过深，疑似环路');
    const node = this.node(schema, nodeKey);
    if (!node) throw new BizException(ErrorCode.FLOW_INVALID, `流程节点不存在：${nodeKey}`);

    switch (node.type) {
      case 'START': {
        const to = this.edgeTarget(schema.edges, node.key);
        if (!to) throw new BizException(ErrorCode.FLOW_INVALID, 'START 未连线');
        return this.advance(tx, instanceId, schema, to, ctx, exprCtx, depth + 1);
      }

      case 'END': {
        const counters = await tx.wf_join_counter.findMany({ where: { instance_id: instanceId } });
        const pendingJoin = counters.find((c) => c.arrived < c.expected);
        if (pendingJoin) {
          throw new BizException(ErrorCode.FLOW_INVALID, '存在未汇聚的并行分支，流程不能提前结束');
        }
        await this.finishInstance(tx, instanceId, 'PASS', ctx);
        return;
      }

      case 'CONDITION': {
        const out = schema.edges.filter((e) => e.from === node.key).sort((a, b) => (a.priority ?? 1) - (b.priority ?? 1));
        const hit =
          out.find((e) => !e.isDefault && e.condition && evaluateCondition(e.condition, exprCtx)) ??
          out.find((e) => e.isDefault) ??
          out[0];
        if (!hit) throw new BizException(ErrorCode.FLOW_INVALID, '条件网关无可用出口');
        return this.advance(tx, instanceId, schema, hit.to, ctx, exprCtx, depth + 1);
      }

      case 'PARALLEL_SPLIT': {
        const out = schema.edges.filter((e) => e.from === node.key);
        if (!out.length) throw new BizException(ErrorCode.FLOW_INVALID, '并行分支无出口');
        const joinKey = this.resolveJoinKey(schema, node.key);
        await tx.wf_join_counter.upsert({
          where: { instance_id_join_key: { instance_id: instanceId, join_key: joinKey } },
          create: { instance_id: instanceId, join_key: joinKey, expected: out.length, arrived: 0 },
          update: { expected: out.length, arrived: 0 },
        });
        for (const edge of out) {
          await this.advance(tx, instanceId, schema, edge.to, ctx, exprCtx, depth + 1);
        }
        return;
      }

      case 'PARALLEL_JOIN': {
        const joinKey = node.joinKey ?? node.key;
        const counter = await tx.wf_join_counter.findFirst({ where: { instance_id: instanceId, join_key: joinKey } });
        if (!counter) throw new BizException(ErrorCode.FLOW_INVALID, '并行汇聚缺少计数');
        const arrived = counter.arrived + 1;
        await tx.wf_join_counter.update({ where: { id: counter.id }, data: { arrived } });
        if (arrived < counter.expected) return;
        const to = this.edgeTarget(schema.edges, node.key);
        if (!to) throw new BizException(ErrorCode.FLOW_INVALID, '汇聚节点未连线');
        return this.advance(tx, instanceId, schema, to, ctx, exprCtx, depth + 1);
      }

      case 'APPROVE':
      case 'HANDLE':
      case 'SIGN':
      case 'CC': {
        const assignees = await this.resolver.resolve(node, {
          billId: ctx.billId,
          orgId: ctx.billOrgId,
          customerId: ctx.customerId,
          refType: ctx.refType,
          refId: ctx.refId,
          initiatorId: ctx.initiatorId,
          initiatorType: ctx.initiatorType,
          formData: ctx.formData,
        });
        if (!assignees.length) {
          // 抄送节点允许空人跳过；审批/办理/签署节点必须 fail-closed，禁止无人审批直接通过资金或合同单据。
          if (node.type === 'CC') {
            await tx.wf_operation_log.create({
              data: {
                instance_id: instanceId,
                bill_id: ctx.billId,
                node_key: node.key,
                action: 'SKIPPED',
                comment: '抄送对象解析为空，自动跳过',
                operator_name: 'system',
              },
            });
            const ccTo = this.edgeTarget(schema.edges, node.key);
            if (!ccTo) throw new BizException(ErrorCode.FLOW_INVALID, `节点「${node.name}」未连线`);
            return this.advance(tx, instanceId, schema, ccTo, ctx, exprCtx, depth + 1);
          }
          await tx.wf_operation_log.create({
            data: {
              instance_id: instanceId,
              bill_id: ctx.billId,
              node_key: node.key,
              action: 'ERROR',
              comment: '审批人解析为空，流程已阻断，请检查角色/组织/审批人配置',
              operator_name: 'system',
            },
          });
          throw new BizException(ErrorCode.FLOW_INVALID, `审批节点「${node.name}」未解析到有效审批人，流程已阻断`);
        }

        const mode = node.multi?.mode ?? 'SINGLE';
        if (mode === 'SEQUENTIAL') {
          const first = assignees[0];
          await this.createTask(tx, instanceId, ctx.billId, node, first, 1);
        } else {
          for (const [idx, assignee] of assignees.entries()) {
            await this.createTask(tx, instanceId, ctx.billId, node, assignee, idx + 1);
          }
        }
        const inst = await tx.wf_instance.findUniqueOrThrow({ where: { id: instanceId } });
        const current = Array.isArray(inst.current_nodes) ? (inst.current_nodes as string[]) : [];
        await tx.wf_instance.update({
          where: { id: instanceId },
          data: { current_nodes: [...new Set([...current, node.key])] as Prisma.InputJsonValue },
        });
        if (node.type !== 'CC') {
          await tx.biz_bill.update({ where: { id: ctx.billId }, data: { state: 'APPROVING' } });
        }
        if (node.type === 'CC') {
          // 抄送不阻塞：生成已读待办后立即推进
          const to = this.edgeTarget(schema.edges, node.key);
          if (to) return this.advance(tx, instanceId, schema, to, ctx, exprCtx, depth + 1);
        }
        return;
      }

      case 'DELAY': {
        const dueAt = new Date(Date.now() + (node.duration ?? 24) * 3600 * 1000);
        await tx.wf_task.create({
          data: {
            instance_id: instanceId,
            bill_id: ctx.billId,
            node_key: node.key,
            node_name: node.name,
            node_type: 'DELAY',
            assignee_id: ctx.initiatorId,
            assignee_type: 'INTERNAL',
            assignee_name: '系统延时',
            due_at: dueAt,
            seq: 1,
          },
        });
        const inst = await tx.wf_instance.findUniqueOrThrow({ where: { id: instanceId } });
        const current = Array.isArray(inst.current_nodes) ? (inst.current_nodes as string[]) : [];
        await tx.wf_instance.update({
          where: { id: instanceId },
          data: { current_nodes: [...new Set([...current, node.key])] as Prisma.InputJsonValue },
        });
        return;
      }

      case 'SUBPROCESS': {
        const childFlow = await tx.biz_flow_schema.findFirst({
          where: { code: node.flowCode ?? '', status: 'PUBLISHED' },
          orderBy: { version: 'desc' },
        });
        if (!childFlow) throw new BizException(ErrorCode.FLOW_INVALID, `子流程模板不存在或未发布：${node.flowCode}`);
        const parentTask = await tx.wf_task.create({
          data: {
            instance_id: instanceId,
            bill_id: ctx.billId,
            node_key: node.key,
            node_name: node.name,
            node_type: 'SUBPROCESS',
            assignee_id: ctx.initiatorId,
            assignee_type: ctx.initiatorType,
            assignee_name: '子流程等待',
            seq: 1,
          },
        });
        const subResult = await this.createChildBill(tx, node.flowCode!, ctx);
        await tx.wf_instance.update({
          where: { id: BigInt(subResult.instanceId) },
          data: { parent_instance_id: instanceId, parent_task_id: parentTask.id },
        });
        const inst = await tx.wf_instance.findUniqueOrThrow({ where: { id: instanceId } });
        const current = Array.isArray(inst.current_nodes) ? (inst.current_nodes as string[]) : [];
        await tx.wf_instance.update({
          where: { id: instanceId },
          data: { current_nodes: [...new Set([...current, node.key])] as Prisma.InputJsonValue },
        });
        return;
      }

      default:
        throw new BizException(ErrorCode.FLOW_INVALID, `未知节点类型：${(node as FlowNode).type}`);
    }
  }

  private async createTask(
    tx: Tx,
    instanceId: bigint,
    billId: bigint,
    node: FlowNode,
    assignee: { id: string; type: string; name: string },
    seq: number,
  ) {
    const dueAt = node.timeout?.hours ? new Date(Date.now() + node.timeout.hours * 3600 * 1000) : null;
    await tx.wf_task.create({
      data: {
        instance_id: instanceId,
        bill_id: billId,
        node_key: node.key,
        node_name: node.name,
        node_type: node.type,
        assignee_id: BigInt(assignee.id),
        assignee_type: assignee.type,
        assignee_name: assignee.name,
        due_at: dueAt,
        seq,
      },
    });
  }

  /** 子流程：创建子单据与子实例（父实例与父待办在调用方回填）；typeCode 实为已发布流程编码 FLOW_xxx */
  private async createChildBill(
    tx: Tx,
    flowCode: string,
    ctx: { billId: bigint; billOrgId: bigint; customerId: bigint | null; refType: string; refId: bigint | null; formData: Record<string, unknown>; user: UserContext },
  ) {
    const flow = await tx.biz_flow_schema.findFirst({
      where: { code: flowCode, status: 'PUBLISHED' },
      orderBy: { version: 'desc' },
    });
    if (!flow) throw new BizException(ErrorCode.FLOW_NOT_PUBLISHED, `子流程模板未发布：${flowCode}`);
    const type = await tx.biz_bill_type.findFirst({ where: { flow_schema_id: flow.id, is_deleted: 0 } });
    if (!type) throw new BizException(ErrorCode.FLOW_INVALID, `子流程未绑定单据类型：${flowCode}`);
    const schema = this.parseSchema(flow.schema_json);
    const start = schema.nodes.find((n) => n.type === 'START');
    if (!start) throw new BizException(ErrorCode.FLOW_INVALID, '子流程缺少 START');

    const code = await this.number.nextTx(tx, type.number_rule_code ?? type.code);
    // 子单标题要能看懂所为何来：带上父单标题（父单已本地化），否则审批人只看到“备件申请BJSQ...”无法判断
    const parentBill = await tx.biz_bill.findFirst({ where: { id: ctx.billId }, select: { code: true, title: true } });
    const parentHint = parentBill ? parentBill.title.replace(/^[^：:]*[：:]/, '').trim() || parentBill.code : '';
    const childTitle = parentHint ? `${type.name}：${parentHint}` : `${type.name}${code}`;
    const bill = await tx.biz_bill.create({
      data: {
        code,
        type_code: type.code,
        title: childTitle.slice(0, 200),
        ref_type: ctx.refType,
        ref_id: ctx.refId,
        customer_id: ctx.customerId,
        state: 'SUBMITTED',
        initiator_type: ctx.user.type,
        initiator_id: BigInt(ctx.user.userId),
        org_id: ctx.billOrgId,
        form_data: ctx.formData as Prisma.InputJsonValue,
        created_by: BigInt(ctx.user.userId),
      },
    });
    const instance = await tx.wf_instance.create({
      data: {
        bill_id: bill.id,
        flow_schema_id: flow.id,
        flow_code: flow.code,
        flow_version: flow.version,
        biz_type: type.code,
        status: 'RUNNING',
        current_nodes: [] as Prisma.InputJsonValue,
      },
    });
    await tx.biz_bill.update({ where: { id: bill.id }, data: { current_instance_id: instance.id } });
    const exprCtx = this.buildContext(bill, ctx.user);
    await this.advance(
      tx,
      instance.id,
      schema,
      start.key,
      {
        billId: bill.id,
        billOrgId: ctx.billOrgId,
        customerId: ctx.customerId,
        refType: ctx.refType,
        refId: ctx.refId,
        initiatorId: BigInt(ctx.user.userId),
        initiatorType: ctx.user.type,
        formData: ctx.formData,
        user: ctx.user,
      },
      exprCtx,
    );
    return { billId: bill.id.toString(), instanceId: instance.id.toString(), code: bill.code };
  }

  /** 实例结束：PASS 执行钩子；REJECT 直接驳回 */
  async finishInstance(
    tx: Tx,
    instanceId: bigint,
    result: 'PASS' | 'REJECT',
    ctx: { billId: bigint; billOrgId: bigint; customerId: bigint | null; refType: string; refId: bigint | null; formData: Record<string, unknown>; user: UserContext },
  ) {
    const instance = await tx.wf_instance.findUniqueOrThrow({ where: { id: instanceId } });
    await tx.wf_instance.update({
      where: { id: instanceId },
      data: { status: 'FINISHED', result, end_at: new Date(), current_nodes: [] as Prisma.InputJsonValue },
    });
    await tx.biz_bill.update({
      where: { id: instance.bill_id },
      data: result === 'PASS' ? { state: 'APPROVED' } : { state: 'REJECTED', finished_at: new Date() },
    });

    if (result === 'PASS') {
      await this.runHooks(tx, instance.bill_id, ctx);
      await tx.biz_bill.update({ where: { id: instance.bill_id }, data: { finished_at: new Date() } });
    }

    if (instance.parent_instance_id && instance.parent_task_id) {
      await this.resumeParent(tx, instance, result);
    }
  }

  private async runHooks(
    tx: Tx,
    billId: bigint,
    ctx: { billOrgId: bigint; customerId: bigint | null; refType: string; refId: bigint | null; formData: Record<string, unknown>; user: UserContext },
  ) {
    const bill = await tx.biz_bill.findUniqueOrThrow({ where: { id: billId } });
    const type = await tx.biz_bill_type.findFirst({ where: { code: bill.type_code } });
    const codes = Array.isArray(type?.hooks)
      ? (type!.hooks as Array<string | { code: string }>).map((h) => (typeof h === 'string' ? h : h.code))
      : [];
    let executing = false;

    for (const code of codes) {
      const done = await tx.biz_hook_log.findFirst({ where: { bill_id: billId, hook_code: code, status: 'SUCCESS' } });
      if (done) continue;
      const handler = this.hooks.get(code);
      if (!handler) {
        this.logger.warn(`钩子未实现：${code}（bill=${billId}），已记录跳过`);
        await tx.biz_hook_log.upsert({
          where: { bill_id_hook_code: { bill_id: billId, hook_code: code } },
          create: { bill_id: billId, hook_code: code, status: 'SKIPPED', error_msg: '钩子未实现' },
          update: { status: 'SKIPPED', executed_at: new Date() },
        });
        continue;
      }
      const hookCtx: HookContext = {
        billId,
        typeCode: bill.type_code,
        refType: bill.ref_type,
        refId: bill.ref_id,
        customerId: bill.customer_id,
        orgId: ctx.billOrgId,
        formData: (bill.form_data ?? {}) as Record<string, unknown>,
        operatorId: BigInt(ctx.user.userId),
        operatorName: ctx.user.name,
      };
      try {
        const res = await handler.execute(hookCtx, tx);
        if (res.executing) executing = true;
        await tx.biz_hook_log.upsert({
          where: { bill_id_hook_code: { bill_id: billId, hook_code: code } },
          create: { bill_id: billId, hook_code: code, status: 'SUCCESS', response: (res.data ?? {}) as Prisma.InputJsonValue },
          update: { status: 'SUCCESS', response: (res.data ?? {}) as Prisma.InputJsonValue, executed_at: new Date() },
        });
      } catch (e) {
        await tx.biz_hook_log.upsert({
          where: { bill_id_hook_code: { bill_id: billId, hook_code: code } },
          create: { bill_id: billId, hook_code: code, status: 'FAILED', error_msg: (e as Error).message.slice(0, 1000) },
          update: { status: 'FAILED', error_msg: (e as Error).message.slice(0, 1000), executed_at: new Date() },
        });
        throw e; // 钩子失败 → 事务回滚，审批不通过
      }
    }

    await tx.biz_bill.update({
      where: { id: billId },
      data: { state: executing ? 'EXECUTING' : 'COMPLETED' },
    });
  }

  /** 子流程结束 → 唤醒父流程等待任务 */
  private async resumeParent(tx: Tx, child: { id: bigint; parent_instance_id: bigint | null; parent_task_id: bigint | null }, result: 'PASS' | 'REJECT') {
    if (!child.parent_instance_id || !child.parent_task_id) return;
    const parentTask = await tx.wf_task.findUnique({ where: { id: child.parent_task_id } });
    if (!parentTask || parentTask.status !== 'PENDING') return;
    await tx.wf_task.update({
      where: { id: parentTask.id },
      data: { status: 'DONE', action: result === 'PASS' ? 'APPROVE' : 'REJECT', done_at: new Date(), comment: '子流程完成' },
    });

    const parent = await tx.wf_instance.findUniqueOrThrow({ where: { id: child.parent_instance_id } });
    const parentBill = await tx.biz_bill.findUniqueOrThrow({ where: { id: parent.bill_id } });
    const flow = await tx.biz_flow_schema.findUniqueOrThrow({ where: { id: parent.flow_schema_id } });
    const schema = this.parseSchema(flow.schema_json);

    if (result === 'REJECT') {
      await tx.wf_instance.update({
        where: { id: parent.id },
        data: { status: 'FINISHED', result: 'REJECT', end_at: new Date(), current_nodes: [] as Prisma.InputJsonValue },
      });
      await tx.biz_bill.update({ where: { id: parent.bill_id }, data: { state: 'REJECTED', finished_at: new Date() } });
      return;
    }

    const node = schema.nodes.find((n) => n.key === parentTask.node_key);
    // 父流程节点或出口缺失属于流程模板配置错误：必须显式失败并回滚，否则父单据永久停在“审批中”且无人知晓
    if (!node) {
      throw new BizException(
        ErrorCode.FLOW_INVALID,
        `子流程结束但父流程（${parent.flow_code}）中找不到节点「${parentTask.node_key}」，请检查流程模板`,
      );
    }
    const to = this.edgeTarget(schema.edges, node.key);
    if (!to) {
      throw new BizException(
        ErrorCode.FLOW_INVALID,
        `子流程结束但父流程（${parent.flow_code}）节点「${parentTask.node_name ?? node.name}」没有出口连线，请检查流程模板`,
      );
    }
    const orgId = parentBill.org_id;
    const user: UserContext = {
      userId: parentBill.initiator_id.toString(),
      username: '',
      name: 'system',
      type: parentBill.initiator_type as UserContext['type'],
      isSuper: false,
      orgIds: [orgId.toString()],
      primaryOrgId: orgId.toString(),
      roleCodes: [],
      dataScopes: ['SELF'],
      perms: [],
    };
    await this.advance(
      tx,
      parent.id,
      schema,
      to,
      {
        billId: parentBill.id,
        billOrgId: orgId,
        customerId: parentBill.customer_id,
        refType: parentBill.ref_type,
        refId: parentBill.ref_id,
        initiatorId: parentBill.initiator_id,
        initiatorType: parentBill.initiator_type as 'INTERNAL' | 'STAFF' | 'CUSTOMER',
        formData: (parentBill.form_data ?? {}) as Record<string, unknown>,
        user,
      },
      this.buildContext(parentBill, user),
    );
  }
}
