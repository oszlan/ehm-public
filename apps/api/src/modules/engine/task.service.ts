import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.module';
import { BizException } from '../../common/errors/biz.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { UserContext } from '../../common/auth/user-context';
import { AssigneeResolver } from './assignee.resolver';
import { InstanceService } from './instance.service';
import { HookRegistry, type BillLifecycleContext } from './hook.registry';
import type { FlowSchema } from './engine.types';

type Tx = Prisma.TransactionClient;

export type TaskAction = 'APPROVE' | 'REJECT' | 'HANDLE' | 'READ';

/**
 * 待办处理（docs/04 5.3）：行锁 + 会签/或签/依次判定；驳回按类型设置决定回到发起或上一节点。
 */
@Injectable()
export class TaskService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly resolver: AssigneeResolver,
    private readonly instance: InstanceService,
    private readonly hooks: HookRegistry,
  ) {}

  private async loadSchema(tx: Tx, instanceId: bigint): Promise<FlowSchema> {
    const inst = await tx.wf_instance.findUniqueOrThrow({ where: { id: instanceId } });
    const flow = await tx.biz_flow_schema.findUniqueOrThrow({ where: { id: inst.flow_schema_id } });
    return flow.schema_json as unknown as FlowSchema;
  }

  private async dispatchLifecycle(
    tx: Tx,
    bill: {
      id: bigint;
      type_code?: string;
      org_id: bigint;
      customer_id: bigint | null;
      ref_type: string;
      ref_id: bigint | null;
      form_data: unknown;
    },
    user: UserContext,
    action: BillLifecycleContext['action'],
    comment?: string,
  ) {
    await this.hooks.dispatchLifecycle(
      {
        billId: bill.id,
        typeCode: bill.type_code ?? '',
        refType: bill.ref_type,
        refId: bill.ref_id,
        customerId: bill.customer_id,
        orgId: bill.org_id,
        formData: (bill.form_data ?? {}) as Record<string, unknown>,
        operatorId: BigInt(user.userId),
        operatorName: user.name,
        action,
        comment,
      },
      tx,
    );
  }

  private buildCtx(bill: {
    id: bigint;
    org_id: bigint;
    customer_id: bigint | null;
    ref_type: string;
    ref_id: bigint | null;
    initiator_id: bigint;
    initiator_type: string;
    form_data: unknown;
  }, user: UserContext) {
    return {
      billId: bill.id,
      billOrgId: bill.org_id,
      customerId: bill.customer_id,
      refType: bill.ref_type,
      refId: bill.ref_id,
      initiatorId: bill.initiator_id,
      initiatorType: bill.initiator_type as 'INTERNAL' | 'STAFF' | 'CUSTOMER',
      formData: (bill.form_data ?? {}) as Record<string, unknown>,
      user,
    };
  }

  async complete(taskId: bigint, action: TaskAction, comment: string, user: UserContext, opts?: { allowDelegate?: boolean }) {
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: bigint; status: string; assignee_id: bigint; assignee_type: string; instance_id: bigint; node_key: string; node_type: string }>>`
        SELECT id, status, assignee_id, assignee_type, instance_id, node_key, node_type FROM wf_task WHERE id = ${taskId} FOR UPDATE`;
      const row = locked[0];
      if (!row) throw BizException.notFound('待办不存在');
      if (row.status !== 'PENDING') throw new BizException(ErrorCode.TASK_ALREADY_DONE, '该待办已处理');
      if (row.assignee_id !== BigInt(user.userId) || row.assignee_type !== user.type) {
        // 代批只对「具备审批权限的超管」开放，且由调用方（如客户准入）显式声明；日志里保留代批痕迹
        if (!(opts?.allowDelegate && user.isSuper)) {
          throw new BizException(ErrorCode.TASK_NOT_ASSIGNEE, '不是该待办的处理人');
        }
      }
      if (row.node_type === 'CC' && action !== 'READ') {
        throw new BizException(ErrorCode.BILL_STATE_INVALID, '抄送任务只需标记已读');
      }
      if (row.node_type === 'DELAY' || row.node_type === 'SUBPROCESS') {
        throw new BizException(ErrorCode.BILL_STATE_INVALID, '系统任务不允许人工处理');
      }

      const task = await tx.wf_task.findUniqueOrThrow({ where: { id: taskId } });
      await tx.wf_task.update({
        where: { id: taskId },
        data: {
          status: action === 'READ' ? 'READ' : 'DONE',
          action,
          comment: comment?.slice(0, 1000),
          done_at: new Date(),
        },
      });
      await tx.wf_operation_log.create({
        data: {
          instance_id: task.instance_id,
          bill_id: task.bill_id,
          task_id: task.id,
          node_key: task.node_key,
          operator_id: BigInt(user.userId),
          operator_name: user.name,
          action,
          comment: comment?.slice(0, 1000),
        },
      });

      const schema = await this.loadSchema(tx, task.instance_id);
      const node = schema.nodes.find((n) => n.key === task.node_key);
      if (!node) throw new BizException(ErrorCode.FLOW_INVALID, '流程节点不存在');
      const bill = await tx.biz_bill.findUniqueOrThrow({ where: { id: task.bill_id } });
      const ctx = this.buildCtx(bill, user);
      const exprCtx = this.instance.buildContext(bill, user);

      if (action === 'REJECT') {
        await tx.wf_task.updateMany({
          where: { instance_id: task.instance_id, status: 'PENDING', id: { not: taskId } },
          data: { status: 'CANCELLED', done_at: new Date() },
        });
        const rejectTo = schema.settings?.rejectTo ?? 'START';
        if (rejectTo === 'PREV') {
          await this.backToPrevious(tx, task.instance_id, task.bill_id, task.node_key, schema, ctx, exprCtx);
        } else {
          await tx.wf_instance.update({
            where: { id: task.instance_id },
            data: { status: 'FINISHED', result: 'REJECT', end_at: new Date(), current_nodes: [] as Prisma.InputJsonValue },
          });
          await tx.biz_bill.update({
            where: { id: task.bill_id },
            data: { state: 'REJECTED', finished_at: new Date() },
          });
          await this.dispatchLifecycle(tx, bill, user, 'REJECT', comment);
        }
        return { taskId: taskId.toString(), instanceStatus: 'FINISHED', billState: 'REJECTED' };
      }

      // 抄送：不阻塞流程
      if (node.type === 'CC') {
        return { taskId: taskId.toString(), instanceStatus: 'RUNNING', billState: bill.state };
      }

      const mode = node.multi?.mode ?? 'SINGLE';
      const pending = await tx.wf_task.count({
        where: { instance_id: task.instance_id, node_key: task.node_key, status: 'PENDING' },
      });

      if (mode === 'SINGLE' && pending > 0) {
        await tx.wf_task.updateMany({
          where: { instance_id: task.instance_id, node_key: task.node_key, status: 'PENDING' },
          data: { status: 'CANCELLED', done_at: new Date(), comment: '或签已由他人处理' },
        });
      }
      if (mode === 'ALL' && pending > 0) {
        return { taskId: taskId.toString(), instanceStatus: 'RUNNING', billState: 'APPROVING' };
      }
      if (mode === 'SEQUENTIAL') {
        const assignees = await this.resolver.resolve(node, {
          billId: bill.id,
          orgId: bill.org_id,
          customerId: bill.customer_id,
          refType: bill.ref_type,
          refId: bill.ref_id,
          initiatorId: bill.initiator_id,
          initiatorType: bill.initiator_type as 'INTERNAL' | 'STAFF' | 'CUSTOMER',
          formData: (bill.form_data ?? {}) as Record<string, unknown>,
        });
        const next = assignees[task.seq];
        if (next) {
          await tx.wf_task.create({
            data: {
              instance_id: task.instance_id,
              bill_id: task.bill_id,
              node_key: task.node_key,
              node_name: task.node_name,
              node_type: task.node_type,
              assignee_id: BigInt(next.id),
              assignee_type: next.type,
              assignee_name: next.name,
              due_at: node.timeout?.hours ? new Date(Date.now() + node.timeout.hours * 3600 * 1000) : null,
              seq: task.seq + 1,
            },
          });
          return { taskId: taskId.toString(), instanceStatus: 'RUNNING', billState: 'APPROVING' };
        }
      }

      // 清空当前节点
      const inst = await tx.wf_instance.findUniqueOrThrow({ where: { id: task.instance_id } });
      const current = (Array.isArray(inst.current_nodes) ? (inst.current_nodes as string[]) : []).filter(
        (k) => k !== task.node_key,
      );
      await tx.wf_instance.update({
        where: { id: task.instance_id },
        data: { current_nodes: current as Prisma.InputJsonValue },
      });

      const out = schema.edges.filter((e) => e.from === node.key).sort((a, b) => (a.priority ?? 1) - (b.priority ?? 1))[0];
      if (!out) throw new BizException(ErrorCode.FLOW_INVALID, `节点「${node.name}」未连线`);
      await this.instance.advance(tx, task.instance_id, schema, out.to, ctx, exprCtx);

      const after = await tx.wf_instance.findUniqueOrThrow({ where: { id: task.instance_id } });
      const afterBill = await tx.biz_bill.findUniqueOrThrow({ where: { id: task.bill_id } });
      const afterNodes = Array.isArray(after.current_nodes) ? (after.current_nodes as string[]) : [];
      // 节点 key 只是内部标识，返回节点中文名供前端提示「已流转到/等待会签」
      const nextNodeNames = afterNodes
        .map((k) => schema.nodes.find((n) => n.key === k)?.name)
        .filter((n): n is string => Boolean(n));
      return {
        taskId: taskId.toString(),
        instanceStatus: after.status,
        billState: afterBill.state,
        nextNodes: afterNodes,
        nextNodeNames,
        waitingNodeNames: nextNodeNames.length > 1 ? nextNodeNames : [],
      };
    });
  }

  /** 驳回退回上一审批节点：取最近一条非本节点的审批日志，重新在该节点生成待办 */
  private async backToPrevious(
    tx: Tx,
    instanceId: bigint,
    billId: bigint,
    currentNodeKey: string,
    schema: FlowSchema,
    ctx: ReturnType<TaskService['buildCtx']>,
    exprCtx: Record<string, unknown>,
  ) {
    const last = await tx.wf_operation_log.findFirst({
      where: { instance_id: instanceId, action: 'APPROVE', node_key: { not: currentNodeKey } },
      orderBy: { id: 'desc' },
    });
    if (!last?.node_key) {
      await tx.wf_instance.update({
        where: { id: instanceId },
        data: { status: 'FINISHED', result: 'REJECT', end_at: new Date(), current_nodes: [] as Prisma.InputJsonValue },
      });
      const rejectedBill = await tx.biz_bill.update({ where: { id: billId }, data: { state: 'REJECTED', finished_at: new Date() } });
      await this.dispatchLifecycle(tx, rejectedBill, ctx.user, 'REJECT');
      return;
    }
    await tx.wf_instance.update({
      where: { id: instanceId },
      data: { current_nodes: [] as Prisma.InputJsonValue },
    });
    await this.instance.advance(tx, instanceId, schema, last.node_key, ctx, exprCtx);
  }

  async transfer(taskId: bigint, targetUserId: string, comment: string, user: UserContext) {
    return this.prisma.$transaction(async (tx) => {
      const task = await tx.wf_task.findFirst({ where: { id: taskId, status: 'PENDING' } });
      if (!task) throw new BizException(ErrorCode.TASK_ALREADY_DONE, '待办不存在或已处理');
      if (task.assignee_id !== BigInt(user.userId)) throw new BizException(ErrorCode.TASK_NOT_ASSIGNEE, '只能转办自己的待办');
      const target = await tx.sys_user.findFirst({ where: { id: BigInt(targetUserId), status: 'ENABLED', is_deleted: 0 } });
      if (!target) throw BizException.notFound('目标用户不存在或已停用');
      await tx.wf_task.update({
        where: { id: taskId },
        data: {
          assignee_id: target.id,
          assignee_type: target.user_type === 'STAFF' ? 'STAFF' : 'INTERNAL',
          assignee_name: target.name,
          status: 'PENDING',
        },
      });
      await tx.wf_operation_log.create({
        data: {
          instance_id: task.instance_id,
          bill_id: task.bill_id,
          task_id: task.id,
          node_key: task.node_key,
          operator_id: BigInt(user.userId),
          operator_name: user.name,
          action: 'TRANSFER',
          comment: `${comment ?? ''} → ${target.name}`.slice(0, 1000),
        },
      });
      return { taskId: taskId.toString(), assignee: target.name };
    });
  }

  async addSign(taskId: bigint, targetUserId: string, comment: string, user: UserContext) {
    return this.prisma.$transaction(async (tx) => {
      const task = await tx.wf_task.findFirst({ where: { id: taskId, status: 'PENDING' } });
      if (!task) throw new BizException(ErrorCode.TASK_ALREADY_DONE, '待办不存在或已处理');
      const target = await tx.sys_user.findFirst({ where: { id: BigInt(targetUserId), status: 'ENABLED', is_deleted: 0 } });
      if (!target) throw BizException.notFound('加签用户不存在');
      const extra = await tx.wf_task.create({
        data: {
          instance_id: task.instance_id,
          bill_id: task.bill_id,
          node_key: task.node_key,
          node_name: `${task.node_name}（加签）`,
          node_type: task.node_type,
          assignee_id: target.id,
          assignee_type: target.user_type === 'STAFF' ? 'STAFF' : 'INTERNAL',
          assignee_name: target.name,
          seq: task.seq + 100,
        },
      });
      await tx.wf_operation_log.create({
        data: {
          instance_id: task.instance_id,
          bill_id: task.bill_id,
          task_id: task.id,
          node_key: task.node_key,
          operator_id: BigInt(user.userId),
          operator_name: user.name,
          action: 'ADD_SIGN',
          comment: `加签：${target.name} ${comment ?? ''}`.slice(0, 1000),
        },
      });
      return { taskId: extra.id.toString(), assignee: target.name };
    });
  }

  async withdraw(billId: bigint, user: UserContext) {
    return this.prisma.$transaction(async (tx) => {
      const bill = await tx.biz_bill.findUniqueOrThrow({ where: { id: billId } });
      if (bill.initiator_id !== BigInt(user.userId) || bill.initiator_type !== user.type) {
        throw new BizException(ErrorCode.NO_PERMISSION, '只有发起人可以撤回', 403);
      }
      if (!['SUBMITTED', 'APPROVING'].includes(bill.state)) {
        throw new BizException(ErrorCode.BILL_STATE_INVALID, '当前状态不允许撤回');
      }
      const done = await tx.wf_operation_log.count({
        where: { bill_id: billId, action: { in: ['APPROVE', 'REJECT', 'HANDLE'] } },
      });
      if (done > 0) throw new BizException(ErrorCode.BILL_STATE_INVALID, '已有审批动作，不能撤回');
      await tx.wf_task.updateMany({
        where: { bill_id: billId, status: 'PENDING' },
        data: { status: 'CANCELLED', done_at: new Date() },
      });
      if (bill.current_instance_id) {
        await tx.wf_instance.update({
          where: { id: bill.current_instance_id },
          data: { status: 'TERMINATED', end_at: new Date(), current_nodes: [] as Prisma.InputJsonValue },
        });
      }
      const withdrawnBill = await tx.biz_bill.update({ where: { id: billId }, data: { state: 'WITHDRAWN', finished_at: new Date() } });
      await this.dispatchLifecycle(tx, withdrawnBill, user, 'WITHDRAW');
      return { billId: billId.toString(), state: 'WITHDRAWN' };
    });
  }

  async terminate(billId: bigint, reason: string, user: UserContext) {
    return this.prisma.$transaction(async (tx) => {
      const bill = await tx.biz_bill.findUniqueOrThrow({ where: { id: billId } });
      if (['COMPLETED', 'CLOSED'].includes(bill.state)) {
        throw new BizException(ErrorCode.BILL_STATE_INVALID, '单据已结束');
      }
      await tx.wf_task.updateMany({
        where: { bill_id: billId, status: 'PENDING' },
        data: { status: 'CANCELLED', done_at: new Date(), comment: `管理员终止：${reason}` },
      });
      if (bill.current_instance_id) {
        await tx.wf_instance.update({
          where: { id: bill.current_instance_id },
          data: { status: 'TERMINATED', end_at: new Date(), current_nodes: [] as Prisma.InputJsonValue },
        });
        await tx.wf_operation_log.create({
          data: {
            instance_id: bill.current_instance_id,
            bill_id: billId,
            operator_id: BigInt(user.userId),
            operator_name: user.name,
            action: 'TERMINATE',
            comment: reason,
          },
        });
      }
      const terminatedBill = await tx.biz_bill.update({ where: { id: billId }, data: { state: 'CLOSED', finished_at: new Date() } });
      await this.dispatchLifecycle(tx, terminatedBill, user, 'TERMINATE', reason);
      return { billId: billId.toString(), state: 'CLOSED' };
    });
  }

  /** 延时任务自动推进（定时任务调用） */
  async advanceDueDelays() {
    const due = await this.prisma.wf_task.findMany({
      where: { node_type: 'DELAY', status: 'PENDING', due_at: { lte: new Date() } },
      take: 100,
    });
    for (const task of due) {
      await this.prisma.$transaction(async (tx) => {
        await tx.wf_task.update({
          where: { id: task.id },
          data: { status: 'DONE', action: 'HANDLE', done_at: new Date(), comment: '延时到期自动推进' },
        });
        const schema = await this.loadSchema(tx, task.instance_id);
        const bill = await tx.biz_bill.findUniqueOrThrow({ where: { id: task.bill_id } });
        const user: UserContext = {
          userId: bill.initiator_id.toString(),
          username: '',
          name: 'system',
          type: bill.initiator_type as UserContext['type'],
          isSuper: false,
          orgIds: [bill.org_id.toString()],
          primaryOrgId: bill.org_id.toString(),
          roleCodes: [],
          dataScopes: ['SELF'],
          perms: [],
        };
        const node = schema.nodes.find((n) => n.key === task.node_key);
        const out = node ? schema.edges.filter((e) => e.from === node.key)[0] : undefined;
        if (out) {
          await this.instance.advance(tx, task.instance_id, schema, out.to, this.buildCtx(bill, user), this.instance.buildContext(bill, user));
        }
      });
    }
    return due.length;
  }
}
