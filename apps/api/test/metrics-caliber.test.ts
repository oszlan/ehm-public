import { describe, expect, it } from 'vitest';
import {
  RENTAL_OCCUPIED_STATUS,
  CUSTODY_OCCUPY_ROW_STATUS,
  DENOMINATOR_EXCLUDED_STATUS,
  eligibleForUtilization,
  isRentalOccupied,
  isCustodyOccupiedRow,
  UTILIZATION_CALIBER,
} from '../src/common/dict/equipment-metrics';

describe('出租率统一口径（P2-1 · 保管权口径）', () => {
  it('分子含预占/在租/在途/退场中等保管权在租状态', () => {
    expect([...RENTAL_OCCUPIED_STATUS]).toEqual(['RESERVED', 'RENTED', 'IN_TRANSIT', 'RETURNING']);
    for (const s of ['RESERVED', 'RENTED', 'IN_TRANSIT', 'RETURNING']) {
      expect(isRentalOccupied(s)).toBe(true);
    }
    // 闲置、维修、保养、停用、报废不计入在租分子
    for (const s of ['IDLE', 'REPAIRING', 'MAINTENANCE', 'OFFLINE', 'SCRAPPED']) {
      expect(isRentalOccupied(s)).toBe(false);
    }
  });

  it('有效占用行判定：active_flag=1 且行状态未退场/未取消才计入保管占用', () => {
    expect([...CUSTODY_OCCUPY_ROW_STATUS]).toEqual(['RESERVED', 'RENTING', 'RETURNING']);
    expect(isCustodyOccupiedRow('RENTING', 1)).toBe(true);
    expect(isCustodyOccupiedRow('RESERVED', 1)).toBe(true);
    expect(isCustodyOccupiedRow('RETURNING', 1)).toBe(true);
    // 已释放（active_flag 非 1）、已退场、已取消、草稿不计入
    expect(isCustodyOccupiedRow('RENTING', null)).toBe(false);
    expect(isCustodyOccupiedRow('RENTING', 0)).toBe(false);
    expect(isCustodyOccupiedRow('RETURNED', 1)).toBe(false);
    expect(isCustodyOccupiedRow('CANCELLED', 1)).toBe(false);
    expect(isCustodyOccupiedRow('DRAFT', 1)).toBe(false);
  });

  it('分母排除报废 SCRAPPED 与停用 OFFLINE，其余状态计入', () => {
    expect(DENOMINATOR_EXCLUDED_STATUS).toEqual(['SCRAPPED', 'OFFLINE']);
    expect(eligibleForUtilization('SCRAPPED')).toBe(false);
    expect(eligibleForUtilization('OFFLINE')).toBe(false);
    for (const s of ['IDLE', 'RESERVED', 'RENTED', 'RETURNING', 'IN_TRANSIT', 'REPAIRING', 'MAINTENANCE']) {
      expect(eligibleForUtilization(s)).toBe(true);
    }
  });

  it('口径说明文案完整覆盖保管权分子/分母/临时设备', () => {
    expect(UTILIZATION_CALIBER).toContain('保管权');
    expect(UTILIZATION_CALIBER).toContain('未完成退场');
    expect(UTILIZATION_CALIBER).toContain('报废');
    expect(UTILIZATION_CALIBER).toContain('停用');
    expect(UTILIZATION_CALIBER).toContain('临时设备');
  });

  it('反例：报废/停用设备不计入分子也不计入分母', () => {
    for (const s of ['SCRAPPED', 'OFFLINE']) {
      expect(eligibleForUtilization(s)).toBe(false);
      expect(isRentalOccupied(s)).toBe(false);
    }
  });
});
