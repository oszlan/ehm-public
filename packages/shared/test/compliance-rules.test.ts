import { describe, expect, it } from 'vitest';
import {
  blockingIssues,
  certLabel,
  certValid,
  customerAdmissionAllowed,
  evaluateEquipmentCerts,
  hasSafetyDutyClause,
  operatorValid,
} from '../src/compliance-rules.js';

const today = new Date('2026-12-16T00:00:00+08:00');

describe('D-005 证照合规（fail-close 七类映射）', () => {
  it('汽车吊缺特种设备登记证 → 阻断，提示具体证照', () => {
    const issues = evaluateEquipmentCerts('CRANE', 'SB0003', [], today);
    const blocked = blockingIssues(issues);
    expect(blocked.some((i) => i.certType === 'SPECIAL')).toBe(true);
    expect(blocked.some((i) => i.certType === 'INSPECT')).toBe(true);
  });

  it('矿卡交强险过期 1 天 → 阻断，提示到期日', () => {
    const issues = evaluateEquipmentCerts('TRUCK', 'SB0004', [
      { certType: 'INSURANCE', status: 'VALID', expireDate: '2026-12-15' },
      { certType: 'INSPECT', status: 'VALID', expireDate: '2027-12-16' },
      { certType: 'ENTRY', status: 'VALID', expireDate: '2027-12-16' },
    ], today, { projectType: 'MINE' });
    expect(blockingIssues(issues).some((i) => i.certType === 'INSURANCE')).toBe(true);
  });

  it('挖掘机：土建项目缺环保登记仅警告；矿山项目阻断', () => {
    const civil = evaluateEquipmentCerts('EXCAVATOR', 'SB0002', [], today, { projectType: 'CIVIL' });
    expect(blockingIssues(civil)).toHaveLength(0);

    const mine = evaluateEquipmentCerts('EXCAVATOR', 'SB0002', [], today, { projectType: 'MINE' });
    expect(blockingIssues(mine).some((i) => i.certType === 'ENV')).toBe(true);
  });

  it('井下铲运机缺 MA → 阻断，入井环节再校验', () => {
    const issues = evaluateEquipmentCerts('UNDERGROUND', 'SB0009', [], today);
    const blocked = blockingIssues(issues).map((i) => i.certType);
    expect(blocked).toContain('MA');
    expect(blocked).toContain('EXPLOSION');
    expect(blocked).toContain('ENTRY');
  });

  it('未登记类型（如高空作业车）→ fail-close 阻断', () => {
    const issues = evaluateEquipmentCerts('AERIAL_WORK_PLATFORM', 'SB0099', [], today);
    expect(issues).toHaveLength(1);
    expect(issues[0].blocking).toBe(true);
    expect(issues[0].certType).toBe('CATEGORY_UNMAPPED');
  });

  it('证照在有效期内且状态 VALID → 无阻断项', () => {
    const issues = evaluateEquipmentCerts('TRUCK', 'SB0004', [
      { certType: 'INSURANCE', status: 'VALID', expireDate: '2027-12-16', certNo: 'BX001' },
      { certType: 'INSPECT', status: 'VALID', expireDate: '2027-12-16' },
      { certType: 'ENTRY', status: 'VALID', expireDate: '2027-12-16' },
    ], today, { projectType: 'MINE' });
    expect(blockingIssues(issues)).toHaveLength(0);
  });

  it('到期当日仍视为有效', () => {
    expect(certValid({ certType: 'INSURANCE', status: 'VALID', expireDate: '2026-12-16' }, today)).toBe(true);
  });

  it('操作手资格：未绑定/离岗/过期均无效', () => {
    expect(operatorValid(null, today)).toBe(false);
    expect(operatorValid({ status: 'DISABLED', certExpire: '2027-01-01' }, today)).toBe(false);
    expect(operatorValid({ status: 'ENABLED', certExpire: '2026-01-01' }, today)).toBe(false);
    expect(operatorValid({ status: 'ENABLED', certExpire: '2027-01-01', certNo: 'OP01' }, today)).toBe(true);
  });

  it('证照标签回取', () => {
    expect(certLabel('SPECIAL')).toBe('特种设备使用登记证');
    expect(certLabel('MA')).toBe('矿用产品安全标志（MA/KA）');
  });
});

describe('BUILD-02 客户准入', () => {
  it('仅准入通过状态可下单', () => {
    expect(customerAdmissionAllowed('ADMITTED')).toBe(true);
    expect(customerAdmissionAllowed('DISABLED')).toBe(false);
    expect(customerAdmissionAllowed('FROZEN')).toBe(false);
    expect(customerAdmissionAllowed('REJECTED')).toBe(false);
    expect(customerAdmissionAllowed('APPROVING')).toBe(false);
  });
});

describe('BUILD-03 安全职责条款', () => {
  it('包含有效安全职责条款 → 通过', () => {
    expect(hasSafetyDutyClause([{ code: 'SAFETY_DUTY', value: '双方按安全生产法第四十九条履行职责' }])).toBe(true);
    expect(hasSafetyDutyClause({ SAFETY_AGREEMENT: '已签署安全协议' })).toBe(true);
  });

  it('缺条款、空值或显式无约定 → 不通过', () => {
    expect(hasSafetyDutyClause([])).toBe(false);
    expect(hasSafetyDutyClause([{ code: 'SAFETY_DUTY', value: '' }])).toBe(false);
    expect(hasSafetyDutyClause([{ code: 'SAFETY_DUTY', value: 'NONE' }])).toBe(false);
    expect(hasSafetyDutyClause([{ code: 'RENT_MONTH', value: '45000' }])).toBe(false);
  });
});
