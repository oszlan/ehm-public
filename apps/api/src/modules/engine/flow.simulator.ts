import { Injectable } from '@nestjs/common';
import { evaluateCondition, validateExpression } from '@equiphare/shared';
import { AssigneeResolver, type ResolvedAssignee, type ResolveContext } from './assignee.resolver';
import type { FlowNode, FlowSchema, FlowEdge } from './engine.types';

export interface SimulateOptions {
  variables: Record<string, unknown>;
  orgId?: bigint;
  customerId?: bigint | null;
  initiatorId?: bigint;
  initiatorType?: 'INTERNAL' | 'STAFF' | 'CUSTOMER';
  refType?: string;
  refId?: bigint | null;
}

export interface SimulatedEdge {
  to: string;
  condition?: string;
  isDefault?: boolean;
  matched: boolean;
  reason: string;
}

export interface SimulatedNode {
  key: string;
  name: string;
  type: string;
  assigneePreview: ResolvedAssignee[];
  warnings: string[];
  outgoing: SimulatedEdge[];
}

export interface SimulateResult {
  schemaCode: string;
  schemaName: string;
  version: number;
  dryRun: true;
  reached: string[];
  trace: SimulatedNode[];
  warnings: string[];
}

const MAX_VISITED = 200;

/**
 * 流程模拟运行（BUILD-10 第 6 条）：
 * 仅按测试输入走条件分支、节点路由与审批人解析，不写任何业务数据、不产生实例/任务。
 * 审批人解析为只读查询；解析为空时记入警告，不阻断模拟。
 */
@Injectable()
export class FlowSimulator {
  constructor(private readonly resolver: AssigneeResolver) {}

  async simulate(schema: FlowSchema, options: SimulateOptions): Promise<SimulateResult> {
    const nodes = schema.nodes ?? [];
    const edges = schema.edges ?? [];
    const byKey = new Map(nodes.map((n) => [n.key, n]));
    const start = nodes.find((n) => n.type === 'START');
    const warnings: string[] = [];
    if (!start) {
      return this.emptyResult(schema, ['未找到 START 节点'], []);
    }

    const resolveCtx: ResolveContext = {
      billId: 0n,
      orgId: options.orgId ?? 0n,
      customerId: options.customerId ?? null,
      refType: options.refType ?? 'ORDER',
      refId: options.refId ?? null,
      initiatorId: options.initiatorId ?? 0n,
      initiatorType: options.initiatorType ?? 'STAFF',
      formData: options.variables,
    };

    const trace: SimulatedNode[] = [];
    const reached: string[] = [];
    const visited = new Set<string>();
    const queue: string[] = [start.key];

    while (queue.length) {
      const key = queue.shift() as string;
      if (visited.has(key) || visited.size >= MAX_VISITED) continue;
      const node = byKey.get(key);
      if (!node) {
        warnings.push(`节点不存在：${key}`);
        continue;
      }
      visited.add(key);
      reached.push(key);

      const nodeWarnings: string[] = [];
      const assigneePreview = await this.resolveAssignees(node, resolveCtx, nodeWarnings);
      const outgoing = this.traceOutgoing(node, edges, options.variables, nodeWarnings);

      trace.push({
        key: node.key,
        name: node.name,
        type: node.type,
        assigneePreview,
        warnings: nodeWarnings,
        outgoing,
      });

      for (const edge of outgoing) {
        if (edge.matched && byKey.has(edge.to)) queue.push(edge.to);
      }
    }

    const unreachable = nodes.filter((n) => !visited.has(n.key)).map((n) => n.key);
    if (unreachable.length) warnings.push(`以下节点未被路由到达：${unreachable.join('、')}`);

    return {
      schemaCode: schema.code,
      schemaName: schema.name,
      version: schema.version,
      dryRun: true,
      reached,
      trace,
      warnings,
    };
  }

  private async resolveAssignees(
    node: FlowNode,
    ctx: ResolveContext,
    warnings: string[],
  ): Promise<ResolvedAssignee[]> {
    if (!['APPROVE', 'HANDLE', 'SIGN', 'CC'].includes(node.type)) return [];
    if (!node.assignee) return [];
    let assignees: ResolvedAssignee[] = [];
    try {
      assignees = await this.resolver.resolve(node, ctx);
    } catch (error) {
      warnings.push(`审批人解析异常：${error instanceof Error ? error.message : '未知错误'}`);
    }
    if (!assignees.length) warnings.push('审批人解析为空（模拟环境可能缺少组织/角色/客户上下文）');
    return assignees;
  }

  private traceOutgoing(
    node: FlowNode,
    edges: FlowEdge[],
    variables: Record<string, unknown>,
    warnings: string[],
  ): SimulatedEdge[] {
    const out = edges.filter((e) => e.from === node.key);
    if (!out.length) return [];
    const defaultEdge = out.find((e) => e.isDefault);
    const result: SimulatedEdge[] = [];

    for (const edge of out) {
      if (edge.isDefault) {
        result.push({ to: edge.to, condition: edge.condition, isDefault: true, matched: false, reason: '默认出边（条件均不命中时回退）' });
        continue;
      }
      if (!edge.condition) {
        result.push({ to: edge.to, condition: undefined, isDefault: false, matched: false, reason: '未配置条件，不参与路由' });
        continue;
      }
      const check = validateExpression(edge.condition);
      if (!check.ok) {
        warnings.push(`条件表达式非法：${edge.condition}（${check.message ?? ''}）`);
        result.push({ to: edge.to, condition: edge.condition, isDefault: false, matched: false, reason: '表达式非法' });
        continue;
      }
      const matched = evaluateCondition(edge.condition, variables);
      result.push({
        to: edge.to,
        condition: edge.condition,
        isDefault: false,
        matched,
        reason: matched ? '条件命中' : '条件不命中',
      });
    }

    const anyMatched = result.some((r) => r.matched);
    if (!anyMatched) {
      if (defaultEdge) {
        const def = result.find((r) => r.to === defaultEdge.to);
        if (def) def.matched = true;
      } else if (node.type === 'CONDITION') {
        warnings.push('条件网关无任何命中出边且未配置默认出边');
      }
    }
    return result;
  }

  private emptyResult(schema: FlowSchema, warnings: string[], reached: string[]): SimulateResult {
    return {
      schemaCode: schema.code,
      schemaName: schema.name,
      version: schema.version,
      dryRun: true,
      reached,
      trace: [],
      warnings,
    };
  }
}
