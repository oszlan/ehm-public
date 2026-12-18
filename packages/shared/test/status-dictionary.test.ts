import { describe, expect, it } from 'vitest';
import {
  STATUS_REGISTRY,
  StatusObject,
  canTransition,
  isKnownStatus,
  listStatuses,
  normalizeStatus,
  statusLabel,
} from '../src/status-dictionary.js';

describe('BUILD-14 状态字典：归一化与别名', () => {
  it('已知标准状态原样归一化（去空白、转大写）', () => {
    expect(normalizeStatus(StatusObject.ORDER, ' renting ')).toBe('RENTING');
    expect(normalizeStatus(StatusObject.EQUIPMENT, 'rented')).toBe('RENTED');
  });

  it('历史文档别名映射到唯一标准码', () => {
    expect(normalizeStatus(StatusObject.ORDER, 'EXECUTING')).toBe('RENTING');
    expect(normalizeStatus(StatusObject.ORDER, 'TO_SIGN')).toBe('APPROVED');
    expect(normalizeStatus(StatusObject.ORDER, 'SETTLED')).toBe('CLOSED');
    expect(normalizeStatus(StatusObject.EQUIPMENT, 'IN_USE')).toBe('RENTED');
    expect(normalizeStatus(StatusObject.EQUIPMENT, 'DISPATCHING')).toBe('RESERVED');
  });

  it('未登记的未知状态返回 null，不静默放行', () => {
    expect(normalizeStatus(StatusObject.ORDER, 'MYSTERY')).toBeNull();
    expect(normalizeStatus(StatusObject.ORDER, '')).toBeNull();
    expect(normalizeStatus(StatusObject.ORDER, null)).toBeNull();
  });

  it('isKnownStatus 只认标准码，不认别名', () => {
    expect(isKnownStatus(StatusObject.ORDER, 'RENTING')).toBe(true);
    expect(isKnownStatus(StatusObject.ORDER, 'EXECUTING')).toBe(false);
  });

  it('每个对象的别名不与其他标准码冲突，且别名指向的标准码存在', () => {
    for (const def of Object.values(STATUS_REGISTRY)) {
      const seen = new Map<string, string>();
      for (const status of Object.values(def.statuses)) {
        for (const alias of status.aliases ?? []) {
          const upper = alias.toUpperCase();
          expect(seen.has(upper), `${def.object} 别名 ${alias} 冲突`).toBe(false);
          seen.set(upper, status.code);
          expect(def.statuses[status.code], `${def.object} 标准码 ${status.code} 缺失`).toBeTruthy();
        }
      }
    }
  });

  it('状态中文标签可回取，未知码兜底原值', () => {
    expect(statusLabel(StatusObject.ORDER, 'REJECTED')).toBe('已驳回');
    expect(statusLabel(StatusObject.WORKLOG, 'CONFIRMED')).toBe('已确认');
    expect(statusLabel(StatusObject.ORDER, '???')).toBe('???');
  });
});

describe('BUILD-14 状态字典：流转守卫', () => {
  it('订单合法流转通过：草稿提交、审批通过签约、执行退场、结算关闭', () => {
    expect(canTransition(StatusObject.ORDER, 'DRAFT', 'SUBMITTED')).toBe(true);
    expect(canTransition(StatusObject.ORDER, 'APPROVED', 'SIGNED')).toBe(true);
    expect(canTransition(StatusObject.ORDER, 'RENTING', 'RETURNING')).toBe(true);
    expect(canTransition(StatusObject.ORDER, 'SETTLING', 'CLOSED')).toBe(true);
  });

  it('订单非法跳跃流转被拒绝：草稿不可直接签约、已关闭不可回流', () => {
    expect(canTransition(StatusObject.ORDER, 'DRAFT', 'SIGNED')).toBe(false);
    expect(canTransition(StatusObject.ORDER, 'CLOSED', 'RENTING')).toBe(false);
    expect(canTransition(StatusObject.ORDER, 'CANCELLED', 'RENTING')).toBe(false);
  });

  it('驳回订单可修改后重提', () => {
    expect(canTransition(StatusObject.ORDER, 'REJECTED', 'SUBMITTED')).toBe(true);
    expect(canTransition(StatusObject.ORDER, 'REJECTED', 'DRAFT')).toBe(true);
  });

  it('未登记流转表的对象不做流转拦截（仅由业务服务既有守卫控制）', () => {
    expect(canTransition(StatusObject.EQUIPMENT, 'IDLE', 'RENTED')).toBe(true);
    expect(canTransition(StatusObject.WORKLOG, 'PENDING', 'CONFIRMED')).toBe(true);
  });

  it('流转源或目标为未知码时拒绝', () => {
    expect(canTransition(StatusObject.ORDER, 'GHOST', 'SUBMITTED')).toBe(false);
    expect(canTransition(StatusObject.ORDER, 'DRAFT', 'GHOST')).toBe(false);
  });
});

describe('BUILD-14 状态字典：覆盖完整性', () => {
  it('订单字典覆盖九态业务单据与订单生命周期全部标准码', () => {
    const codes = listStatuses(StatusObject.ORDER).map((s) => s.code);
    for (const expected of ['DRAFT', 'SUBMITTED', 'APPROVING', 'APPROVED', 'SIGNED', 'RENTING', 'RETURNING', 'SETTLING', 'CLOSED', 'REJECTED', 'CANCELLED']) {
      expect(codes).toContain(expected);
    }
  });

  it('各对象状态分组均为受控枚举', () => {
    const groups = new Set(['INITIAL', 'PENDING', 'ACTIVE', 'DONE', 'BLOCKED', 'CANCELLED']);
    for (const def of Object.values(STATUS_REGISTRY)) {
      for (const status of Object.values(def.statuses)) {
        expect(groups.has(status.group), `${def.object}.${status.code} 分组 ${status.group} 未受控`).toBe(true);
      }
    }
  });
});
