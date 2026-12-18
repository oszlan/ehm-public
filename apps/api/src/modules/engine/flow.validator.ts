import { validateExpression } from '@equiphare/shared';
import type { FlowSchema, FormSchema, ValidationIssue } from './engine.types';

/** 客户端表单禁止出现的内部字段（docs/04 2.3） */
const INTERNAL_FIELDS = ['leaseInPrice', 'lease_in_price', 'costAmount', 'cost_amount', 'purchasePrice', 'supplierId'];

/**
 * 流程发布校验（docs/04 8.3，10 条强制规则）
 * 返回问题列表；存在 ERROR 时禁止发布。
 */
export function validateFlow(schema: FlowSchema, publishedFlowCodes?: Set<string>): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const nodes = schema.nodes ?? [];
  const edges = schema.edges ?? [];
  const byKey = new Map(nodes.map((n) => [n.key, n]));

  const starts = nodes.filter((n) => n.type === 'START');
  if (starts.length !== 1) issues.push({ level: 'ERROR', message: `必须有且仅有一个 START，当前 ${starts.length} 个` });
  if (!nodes.some((n) => n.type === 'END')) issues.push({ level: 'ERROR', message: '至少需要一个 END 节点' });
  if (new Set(nodes.map((n) => n.key)).size !== nodes.length) issues.push({ level: 'ERROR', message: '节点 key 重复' });
  if (starts[0] && edges.filter((e) => e.from === starts[0].key).length !== 1) {
    issues.push({ level: 'ERROR', nodeKey: starts[0].key, message: 'START 必须有且仅有一条出边' });
  }
  for (const end of nodes.filter((n) => n.type === 'END')) {
    if (edges.some((e) => e.from === end.key)) {
      issues.push({ level: 'ERROR', nodeKey: end.key, message: `END「${end.name}」不允许有出边` });
    }
  }

  for (const edge of edges) {
    if (!byKey.has(edge.from)) issues.push({ level: 'ERROR', message: `连线起点不存在：${edge.from}` });
    if (!byKey.has(edge.to)) issues.push({ level: 'ERROR', message: `连线终点不存在：${edge.to}` });
    if (edge.from === edge.to) issues.push({ level: 'ERROR', nodeKey: edge.from, message: '禁止自连' });
  }

  for (const node of nodes) {
    const inEdges = edges.filter((e) => e.to === node.key);
    const outEdges = edges.filter((e) => e.from === node.key);
    if (node.type !== 'START' && inEdges.length === 0) {
      issues.push({ level: 'ERROR', nodeKey: node.key, message: `节点「${node.name}」无入边` });
    }
    if (node.type !== 'END' && outEdges.length === 0) {
      issues.push({ level: 'ERROR', nodeKey: node.key, message: `节点「${node.name}」无出边` });
    }
    if (['APPROVE', 'HANDLE', 'SIGN', 'CC'].includes(node.type) && !node.assignee?.type) {
      issues.push({ level: 'ERROR', nodeKey: node.key, message: `节点「${node.name}」未配置审批人` });
    }
    if (node.type === 'CONDITION') {
      const defaults = outEdges.filter((e) => e.isDefault);
      if (outEdges.length < 1) issues.push({ level: 'ERROR', nodeKey: node.key, message: '条件网关至少一条出边' });
      if (defaults.length !== 1) {
        issues.push({ level: 'ERROR', nodeKey: node.key, message: '条件网关必须有且仅有一条默认出边' });
      }
      for (const e of outEdges) {
        if (e.isDefault) continue;
        if (!e.condition) {
          issues.push({ level: 'ERROR', nodeKey: node.key, message: '非默认出边必须配置条件表达式' });
          continue;
        }
        const check = validateExpression(e.condition);
        if (!check.ok) {
          issues.push({ level: 'ERROR', nodeKey: node.key, message: `条件表达式非法：${check.message ?? e.condition}` });
        }
      }
    }
    if (node.type === 'PARALLEL_SPLIT') {
      const join = node.joinKey ? byKey.get(node.joinKey) : undefined;
      if (!join || join.type !== 'PARALLEL_JOIN') {
        issues.push({ level: 'ERROR', nodeKey: node.key, message: '并行分支必须关联存在的汇聚节点' });
      } else {
        const splitOut = outEdges.length;
        const joinIn = edges.filter((e) => e.to === join.key).length;
        if (splitOut !== joinIn) {
          issues.push({ level: 'ERROR', nodeKey: node.key, message: `并行分支数(${splitOut})与汇聚入边数(${joinIn})不一致` });
        }
        for (const branch of outEdges) {
          const seen = new Set<string>();
          const queue = [branch.to];
          let reachesJoin = false;
          let hitsEnd = false;
          while (queue.length) {
            const cur = queue.shift()!;
            if (cur === join.key) { reachesJoin = true; break; }
            if (seen.has(cur)) continue;
            seen.add(cur);
            if (byKey.get(cur)?.type === 'END') { hitsEnd = true; break; }
            for (const e of edges.filter((x) => x.from === cur)) queue.push(e.to);
          }
          if (!reachesJoin || hitsEnd) {
            issues.push({ level: 'ERROR', nodeKey: node.key, message: `并行分支「${byKey.get(branch.to)?.name ?? branch.to}」必须在 END 之前汇入「${join.name}」` });
          }
        }
      }
    }
    if (node.type === 'SUBPROCESS') {
      if (!node.flowCode) issues.push({ level: 'ERROR', nodeKey: node.key, message: '子流程未指定 flowCode' });
      else if (publishedFlowCodes && !publishedFlowCodes.has(node.flowCode)) {
        issues.push({ level: 'ERROR', nodeKey: node.key, message: `子流程 ${node.flowCode} 未发布` });
      }
      if (node.flowCode === schema.code) {
        issues.push({ level: 'ERROR', nodeKey: node.key, message: '子流程不能引用自身（成环）' });
      }
    }
    if (node.type === 'DELAY' && !node.duration) {
      issues.push({ level: 'ERROR', nodeKey: node.key, message: '延时节点必须配置时长（小时）' });
    }
  }

  // 环检测（DFS 三色）
  const color = new Map<string, 0 | 1 | 2>();
  let cycle = false;
  const dfs = (key: string) => {
    color.set(key, 1);
    for (const e of edges.filter((x) => x.from === key)) {
      const c = color.get(e.to) ?? 0;
      if (c === 1) cycle = true;
      else if (c === 0) dfs(e.to);
    }
    color.set(key, 2);
  };
  for (const n of nodes) if ((color.get(n.key) ?? 0) === 0) dfs(n.key);
  if (cycle) issues.push({ level: 'ERROR', message: '流程存在环路' });

  // 可达性：所有节点必须从 START 可达
  const start = starts[0];
  if (start) {
    const reach = new Set<string>([start.key]);
    const queue = [start.key];
    while (queue.length) {
      const cur = queue.shift()!;
      for (const e of edges.filter((x) => x.from === cur)) {
        if (!reach.has(e.to)) {
          reach.add(e.to);
          queue.push(e.to);
        }
      }
    }
    for (const n of nodes) {
      if (!reach.has(n.key)) issues.push({ level: 'ERROR', nodeKey: n.key, message: `节点「${n.name}」从 START 不可达，发布后将永远不执行` });
    }
  }
  return issues;
}

/** 表单发布校验：字段唯一、必填规则合法、客户端表单不含内部字段 */
export function validateForm(schema: FormSchema, forCustomer = false): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const fields = schema.fields ?? [];
  const codes = new Set<string>();
  for (const f of fields) {
    if (codes.has(f.code)) issues.push({ level: 'ERROR', message: `字段编码重复：${f.code}` });
    codes.add(f.code);
    if (!f.type) issues.push({ level: 'ERROR', message: `字段 ${f.code} 缺少类型` });
    if (forCustomer && INTERNAL_FIELDS.includes(f.code)) {
      issues.push({ level: 'ERROR', message: `客户端表单不得包含内部字段：${f.code}` });
    }
    if (f.type === 'SELECT' || f.type === 'MULTI_SELECT') {
      const props = f.props ?? {};
      if (!props.dictCode && !props.options) {
        issues.push({ level: 'ERROR', message: `字段 ${f.code} 缺少选项或字典` });
      }
    }
  }
  for (const rule of schema.rules ?? []) {
    if (rule.type === 'EXPRESSION') {
      const check = validateExpression(rule.expr);
      if (!check.ok) issues.push({ level: 'ERROR', message: `校验表达式非法：${rule.expr}（${check.message ?? ''}）` });
    }
  }
  return issues;
}
