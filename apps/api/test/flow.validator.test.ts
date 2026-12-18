import { describe, expect, it } from 'vitest';
import { validateFlow } from '../src/modules/engine/flow.validator';
import type { FlowSchema } from '../src/modules/engine/engine.types';

const base = (nodes: FlowSchema['nodes'], edges: FlowSchema['edges']): FlowSchema => ({
  code: 'FLOW_TEST',
  name: '测试流程',
  version: 1,
  nodes,
  edges,
});

describe('流程发布校验（docs/04 8.3）', () => {
  it('合法的线性流程零错误', () => {
    const schema = base(
      [
        { key: 'start', type: 'START', name: '开始' },
        { key: 'pm', type: 'APPROVE', name: '项目经理', assignee: { type: 'ROLE', code: 'PROJECT_MANAGER' } },
        { key: 'end', type: 'END', name: '结束' },
      ],
      [
        { from: 'start', to: 'pm' },
        { from: 'pm', to: 'end' },
      ],
    );
    expect(validateFlow(schema).filter((i) => i.level === 'ERROR')).toHaveLength(0);
  });

  it('缺少审批人、无入边、无出边均报错', () => {
    const schema = base(
      [
        { key: 'start', type: 'START', name: '开始' },
        { key: 'pm', type: 'APPROVE', name: '项目经理' },
        { key: 'end', type: 'END', name: '结束' },
      ],
      [
        { from: 'start', to: 'pm' },
        { from: 'pm', to: 'end' },
      ],
    );
    const msgs = validateFlow(schema).map((i) => i.message).join('|');
    expect(msgs).toContain('未配置审批人');
  });

  it('并行分支数与汇聚入边数不一致时报错', () => {
    const schema = base(
      [
        { key: 'start', type: 'START', name: '开始' },
        { key: 'split', type: 'PARALLEL_SPLIT', name: '并行', joinKey: 'join' },
        { key: 'a', type: 'APPROVE', name: 'A', assignee: { type: 'ROLE', code: 'FINANCE' } },
        { key: 'b', type: 'APPROVE', name: 'B', assignee: { type: 'ROLE', code: 'GM' } },
        { key: 'join', type: 'PARALLEL_JOIN', name: '汇聚' },
        { key: 'end', type: 'END', name: '结束' },
      ],
      [
        { from: 'start', to: 'split' },
        { from: 'split', to: 'a' },
        { from: 'split', to: 'b' },
        { from: 'a', to: 'join' },
        { from: 'join', to: 'end' },
      ],
    );
    const msgs = validateFlow(schema).map((i) => i.message).join('|');
    expect(msgs).toContain('并行分支数(2)与汇聚入边数(1)不一致');
  });

  it('子流程必须已发布且不能引用自身', () => {
    const schema = base(
      [
        { key: 'start', type: 'START', name: '开始' },
        { key: 'sub', type: 'SUBPROCESS', name: '子流程', flowCode: 'FLOW_CHILD' },
        { key: 'end', type: 'END', name: '结束' },
      ],
      [
        { from: 'start', to: 'sub' },
        { from: 'sub', to: 'end' },
      ],
    );
    const msgs = validateFlow(schema, new Set()).map((i) => i.message).join('|');
    expect(msgs).toContain('子流程 FLOW_CHILD 未发布');

    const self = base(
      [
        { key: 'start', type: 'START', name: '开始' },
        { key: 'sub', type: 'SUBPROCESS', name: '子流程', flowCode: 'FLOW_TEST' },
        { key: 'end', type: 'END', name: '结束' },
      ],
      [
        { from: 'start', to: 'sub' },
        { from: 'sub', to: 'end' },
      ],
    );
    expect(validateFlow(self, new Set(['FLOW_TEST'])).map((i) => i.message).join('|')).toContain('不能引用自身');
  });

  it('条件网关必须有且仅有一条默认出边', () => {
    const schema = base(
      [
        { key: 'start', type: 'START', name: '开始' },
        { key: 'cond', type: 'CONDITION', name: '金额判断' },
        { key: 'end', type: 'END', name: '结束' },
      ],
      [
        { from: 'start', to: 'cond' },
        { from: 'cond', to: 'end', condition: 'amount > 1000' },
      ],
    );
    expect(validateFlow(schema).map((i) => i.message).join('|')).toContain('必须有且仅有一条默认出边');
  });

  it('检测环路', () => {
    const schema = base(
      [
        { key: 'start', type: 'START', name: '开始' },
        { key: 'a', type: 'APPROVE', name: 'A', assignee: { type: 'ROLE', code: 'FINANCE' } },
        { key: 'b', type: 'APPROVE', name: 'B', assignee: { type: 'ROLE', code: 'GM' } },
        { key: 'end', type: 'END', name: '结束' },
      ],
      [
        { from: 'start', to: 'a' },
        { from: 'a', to: 'b' },
        { from: 'b', to: 'a' },
        { from: 'b', to: 'end' },
      ],
    );
    expect(validateFlow(schema).map((i) => i.message).join('|')).toContain('存在环路');
  });

  it('并行分支绕过汇聚直接结束必须报错，避免主体流程提前通过', () => {
    const schema = base(
      [
        { key: 'start', type: 'START', name: '开始' },
        { key: 'split', type: 'PARALLEL_SPLIT', name: '并行', joinKey: 'join' },
        { key: 'a', type: 'APPROVE', name: 'A', assignee: { type: 'ROLE', code: 'FINANCE' } },
        { key: 'b', type: 'APPROVE', name: 'B', assignee: { type: 'ROLE', code: 'GM' } },
        { key: 'join', type: 'PARALLEL_JOIN', name: '汇聚' },
        { key: 'end', type: 'END', name: '结束' },
      ],
      [
        { from: 'start', to: 'split' },
        { from: 'split', to: 'a' },
        { from: 'split', to: 'b' },
        { from: 'a', to: 'join' },
        { from: 'b', to: 'end' },
        { from: 'join', to: 'end' },
      ],
    );
    const msgs = validateFlow(schema).map((i) => i.message).join('|');
    expect(msgs).toContain('必须在 END 之前汇入');
  });

  it('孤立节点、END 出边与 START 多出边均报错', () => {
    const schema = base(
      [
        { key: 'start', type: 'START', name: '开始' },
        { key: 'a', type: 'APPROVE', name: 'A', assignee: { type: 'ROLE', code: 'FINANCE' } },
        { key: 'orphan', type: 'APPROVE', name: '孤立', assignee: { type: 'ROLE', code: 'GM' } },
        { key: 'end', type: 'END', name: '结束' },
      ],
      [
        { from: 'start', to: 'a' },
        { from: 'start', to: 'end' },
        { from: 'a', to: 'end' },
        { from: 'end', to: 'a' },
      ],
    );
    const msgs = validateFlow(schema).map((i) => i.message).join('|');
    expect(msgs).toContain('START 必须有且仅有一条出边');
    expect(msgs).toContain('不允许有出边');
    expect(msgs).toContain('从 START 不可达');
  });
});
