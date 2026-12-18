/**
 * 流程版本差异比对（RT-05-04）：纯函数，不依赖 DB，便于单测与前端复用。
 * 以节点 key、连线 from-to 为身份键，输出新增 / 删除 / 变更的节点与连线。
 */

export interface DiffNode {
  key: string;
  type?: string;
  name?: string;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  changedFields?: string[];
}

export interface DiffEdge {
  key: string;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  changedFields?: string[];
}

export interface FlowDiff {
  addedNodes: DiffNode[];
  removedNodes: DiffNode[];
  changedNodes: DiffNode[];
  addedEdges: DiffEdge[];
  removedEdges: DiffEdge[];
  changedEdges: DiffEdge[];
  summary: { nodesAdded: number; nodesRemoved: number; nodesChanged: number; edgesAdded: number; edgesRemoved: number; edgesChanged: number };
}

const NODE_FIELDS = ['type', 'name', 'assignee', 'multi', 'timeout', 'joinKey'] as const;
const EDGE_FIELDS = ['condition', 'priority', 'isDefault'] as const;

function edgeKey(e: any) {
  return `${e.from}->${e.to}`;
}

function pick(obj: Record<string, unknown>, fields: readonly string[]) {
  const out: Record<string, unknown> = {};
  for (const f of fields) out[f] = obj?.[f];
  return out;
}

export function diffFlowSchemas(
  before: { nodes: Array<Record<string, any>>; edges: Array<Record<string, any>> },
  after: { nodes: Array<Record<string, any>>; edges: Array<Record<string, any>> },
): FlowDiff {
  const beforeNodes = new Map<string, Record<string, any>>((before.nodes ?? []).map((n) => [String(n.key ?? n.id), n]));
  const afterNodes = new Map<string, Record<string, any>>((after.nodes ?? []).map((n) => [String(n.key ?? n.id), n]));
  const beforeEdges = new Map<string, Record<string, any>>((before.edges ?? []).map((e) => [edgeKey(e), e]));
  const afterEdges = new Map<string, Record<string, any>>((after.edges ?? []).map((e) => [edgeKey(e), e]));

  const addedNodes: DiffNode[] = [];
  const removedNodes: DiffNode[] = [];
  const changedNodes: DiffNode[] = [];

  for (const [key, n] of afterNodes) {
    if (!beforeNodes.has(key)) {
      addedNodes.push({ key, type: n.type, name: n.name, after: pick(n, NODE_FIELDS) });
      continue;
    }
    const b = beforeNodes.get(key)!;
    const changedFields = NODE_FIELDS.filter((f) => JSON.stringify(b[f] ?? null) !== JSON.stringify(n[f] ?? null));
    if (changedFields.length) {
      changedNodes.push({ key, type: n.type, name: n.name, before: pick(b, NODE_FIELDS), after: pick(n, NODE_FIELDS), changedFields });
    }
  }
  for (const [key, n] of beforeNodes) {
    if (!afterNodes.has(key)) removedNodes.push({ key, type: n.type, name: n.name, before: pick(n, NODE_FIELDS) });
  }

  const addedEdges: DiffEdge[] = [];
  const removedEdges: DiffEdge[] = [];
  const changedEdges: DiffEdge[] = [];
  for (const [key, e] of afterEdges) {
    if (!beforeEdges.has(key)) {
      addedEdges.push({ key, after: pick(e, EDGE_FIELDS) });
      continue;
    }
    const b = beforeEdges.get(key)!;
    const changedFields = EDGE_FIELDS.filter((f) => JSON.stringify(b[f] ?? null) !== JSON.stringify(e[f] ?? null));
    if (changedFields.length) changedEdges.push({ key, before: pick(b, EDGE_FIELDS), after: pick(e, EDGE_FIELDS), changedFields });
  }
  for (const [key, e] of beforeEdges) {
    if (!afterEdges.has(key)) removedEdges.push({ key, before: pick(e, EDGE_FIELDS) });
  }

  return {
    addedNodes, removedNodes, changedNodes, addedEdges, removedEdges, changedEdges,
    summary: {
      nodesAdded: addedNodes.length, nodesRemoved: removedNodes.length, nodesChanged: changedNodes.length,
      edgesAdded: addedEdges.length, edgesRemoved: removedEdges.length, edgesChanged: changedEdges.length,
    },
  };
}
