/**
 * 设备经营指标统一状态归类（P2-1 / 保管权口径）。
 * 全系统出租率/在租设备口径必须复用同一套归类，避免看板、组织报表、自定义数据集相互矛盾。
 *
 * 口径依据（产品拍板）：只要设备已经分配到客户、且尚未在系统上完成退场，就计入“在租”分子；
 * 判定以订单设备行的有效占用（active_flag=1，行状态未退场/未取消）为准，设备档案状态码仅作展示兜底。
 */

/** 有效占用行状态：预占、在租、退场中（退场中设备保管权仍在客户处，未完成退场） */
export const CUSTODY_OCCUPY_ROW_STATUS = ['RESERVED', 'RENTING', 'RETURNING'] as const;

/** 设备档案状态码中属于保管权在租的状态（预占 / 在租 / 在途 / 退场中） */
export const CUSTODY_OCCUPIED_STATUS = ['RESERVED', 'RENTED', 'IN_TRANSIT', 'RETURNING'] as const;

/** 兼容旧引用名：出租率分子状态集（等同保管权在租状态集） */
export const RENTAL_OCCUPIED_STATUS = CUSTODY_OCCUPIED_STATUS;

/** 出租率分母排除：报废、停用（OFFLINE）设备；未建档/未入账的临时设备仍计入分母 */
export const DENOMINATOR_EXCLUDED_STATUS = ['SCRAPPED', 'OFFLINE'] as const;

/** 是否计入出租率分母 */
export function eligibleForUtilization(status: string | null | undefined): boolean {
  return !!status && !DENOMINATOR_EXCLUDED_STATUS.includes(status as (typeof DENOMINATOR_EXCLUDED_STATUS)[number]);
}

/** 设备档案状态是否属于保管权在租（状态码兜底判定，权威判定以有效占用行为准） */
export function isRentalOccupied(status: string | null | undefined): boolean {
  return !!status && CUSTODY_OCCUPIED_STATUS.includes(status as (typeof CUSTODY_OCCUPIED_STATUS)[number]);
}

/**
 * 订单设备行是否构成有效保管占用。
 * @param rowStatus 订单设备行状态
 * @param activeFlag 占用标记，1=有效占用，NULL/0=已释放
 */
export function isCustodyOccupiedRow(rowStatus: string | null | undefined, activeFlag: number | null | undefined): boolean {
  return activeFlag === 1 && !!rowStatus && CUSTODY_OCCUPY_ROW_STATUS.includes(rowStatus as (typeof CUSTODY_OCCUPY_ROW_STATUS)[number]);
}

/** 出租率计算口径说明，随卡片返回，前端悬停展示 */
export const UTILIZATION_CALIBER =
  '分子：已分配给客户且未完成退场的设备（预占、在租、在途、退场中，按有效占用行判定保管权）；分母：排除报废、停用设备后的在册设备（未建档/未入账临时设备计入）；按统计期内状态归集。';
