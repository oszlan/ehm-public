import { describe, expect, it } from 'vitest';
import { diffFlowSchemas } from '../src/modules/engine/flow-diff';

describe('RT-05-04 流程版本差异比对', () => {
  const base = {
    nodes: [
      { key: 'n1', type: 'START', name: '发起' },
      { key: 'n2', type: 'APPROVE', name: '主管审核', assignee: { type: 'ROLE', code: 'PM' } },
      { key: 'n3', type: 'END', name: '归档' },
    ],
    edges: [
      { from: 'n1', to: 'n2', priority: 1 },
      { from: 'n2', to: 'n3', priority: 1 },
    ],
  };

  it('识别新增/删除/变更节点与连线', () => {
    const next = {
      nodes: [
        { key: 'n1', type: 'START', name: '发起' },
        { key: 'n2', type: 'APPROVE', name: '经理审核', assignee: { type: 'ROLE', code: 'GM' } },
        { key: 'n4', type: 'APPROVE', name: '财务会签' },
      ],
      edges: [
        { from: 'n1', to: 'n2', priority: 1 },
        { from: 'n2', to: 'n4', priority: 1 },
        { from: 'n4', to: 'n3', priority: 1 },
      ],
    };
    const d = diffFlowSchemas(base, next);
    expect(d.removedNodes.map((x) => x.key)).toEqual(['n3']);
    expect(d.addedNodes.map((x) => x.key)).toEqual(['n4']);
    expect(d.changedNodes[0].key).toBe('n2');
    expect(d.changedNodes[0].changedFields).toContain('name');
    expect(d.changedNodes[0].changedFields).toContain('assignee');
    expect(d.removedEdges.map((x) => x.key)).toEqual(['n2->n3']);
    expect(d.addedEdges.map((x) => x.key).sort()).toEqual(['n2->n4', 'n4->n3'].sort());
    expect(d.summary.nodesChanged).toBe(1);
  });

  it('相同 schema 无差异', () => {
    const d = diffFlowSchemas(base, base);
    expect(d.summary).toEqual({ nodesAdded: 0, nodesRemoved: 0, nodesChanged: 0, edgesAdded: 0, edgesRemoved: 0, edgesChanged: 0 });
  });
});
