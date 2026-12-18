import { describe, expect, it } from 'vitest';
import { hasUnresolvedIssues, missingRequiredFields, normalizeIssues, unresolvedIssues } from '../src/acceptance-rules.js';

const base = { hourMeter: '1234', fuelLevel: '满', photoIds: ['f1'], signatureFileId: 'sig1' };

describe('BUILD-04 验收必填证据', () => {
  it('进场/退场缺照片、读数、油量、签名分别识别', () => {
    expect(missingRequiredFields('IN', { hourMeter: null })).toContain('进场仪表读数');
    expect(missingRequiredFields('IN', { ...base, photoIds: [] })).toContain('现场照片');
    expect(missingRequiredFields('IN', { ...base, signatureFileId: null })).toContain('客户/内部复核签名');
  });

  it('证据齐全时无缺失项', () => {
    expect(missingRequiredFields('IN', base)).toHaveLength(0);
    expect(missingRequiredFields('OUT', { ...base, issueDesc: '外观完好' })).toHaveLength(0);
  });
});

describe('BUILD-04 问题项整改闭环', () => {
  const open = [
    { label: '外观凹陷', result: 'FAIL', owner: null, deadline: null, evidenceId: null, reviewResult: null },
  ];
  it('不合格项缺责任人/期限/证据/复核 → 未闭环', () => {
    expect(hasUnresolvedIssues(open)).toBe(true);
    expect(unresolvedIssues(open)).toHaveLength(1);
  });

  it('补齐闭环要素 → 已闭环', () => {
    const closed = [{ label: '外观凹陷', result: 'FAIL', owner: '张三', deadline: '2026-12-20', evidenceId: 'f9', reviewResult: 'CONFIRMED' }];
    expect(hasUnresolvedIssues(closed)).toBe(false);
  });

  it('合格项不计入未闭环', () => {
    expect(hasUnresolvedIssues([{ label: '轮胎', result: 'PASS' }])).toBe(false);
  });

  it('检查项可从对象形式归一', () => {
    const list = normalizeIssues({ a: { label: 'x', result: 'PASS' } });
    expect(list).toHaveLength(1);
  });
});
