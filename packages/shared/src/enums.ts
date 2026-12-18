/** 全局枚举：与数据库、接口约定保持一致，前后端共用。 */

export const OrderStatus = {
  DRAFT: 'DRAFT',
  SUBMITTED: 'SUBMITTED',
  APPROVING: 'APPROVING',
  APPROVED: 'APPROVED',
  SIGNED: 'SIGNED',
  RENTING: 'RENTING',
  RETURNING: 'RETURNING',
  SETTLING: 'SETTLING',
  CLOSED: 'CLOSED',
  REJECTED: 'REJECTED',
  CANCELLED: 'CANCELLED',
} as const
export type OrderStatus = (typeof OrderStatus)[keyof typeof OrderStatus]

export const EquipmentStatus = {
  IDLE: 'IDLE',
  RESERVED: 'RESERVED',
  RENTED: 'RENTED',
  IN_TRANSIT: 'IN_TRANSIT',
  REPAIRING: 'REPAIRING',
  MAINTENANCE: 'MAINTENANCE',
  OFFLINE: 'OFFLINE',
  SCRAPPED: 'SCRAPPED',
} as const
export type EquipmentStatus = (typeof EquipmentStatus)[keyof typeof EquipmentStatus]

export const OrderEquipmentStatus = {
  DRAFT: 'DRAFT',
  RESERVED: 'RESERVED',
  RENTING: 'RENTING',
  RETURNING: 'RETURNING',
  RETURNED: 'RETURNED',
} as const
export type OrderEquipmentStatus = (typeof OrderEquipmentStatus)[keyof typeof OrderEquipmentStatus]

export const WorklogStatus = {
  DRAFT: 'DRAFT',
  PENDING: 'PENDING',
  SUBMITTED: 'SUBMITTED',
  APPROVING: 'APPROVING',
  CONFIRMED: 'CONFIRMED',
  DISPUTED: 'DISPUTED',
  REJECTED: 'REJECTED',
  VOID: 'VOID',
} as const
export type WorklogStatus = (typeof WorklogStatus)[keyof typeof WorklogStatus]

/** 业务单据九态：只允许组合，不允许新增字面值。 */
export const BillState = {
  DRAFT: 'DRAFT',
  SUBMITTED: 'SUBMITTED',
  APPROVING: 'APPROVING',
  APPROVED: 'APPROVED',
  EXECUTING: 'EXECUTING',
  COMPLETED: 'COMPLETED',
  REJECTED: 'REJECTED',
  WITHDRAWN: 'WITHDRAWN',
  CLOSED: 'CLOSED'
} as const
export type BillState = (typeof BillState)[keyof typeof BillState]

export const RentType = {
  YEAR: 'YEAR',
  MONTH: 'MONTH',
  DAY: 'DAY',
  SHIFT: 'SHIFT',
  HOUR: 'HOUR',
  VOLUME: 'VOLUME',
  TON_KM: 'TON_KM'
} as const
export type RentType = (typeof RentType)[keyof typeof RentType]

export const SettlementStatus = {
  DRAFT: 'DRAFT',
  CALCULATED: 'CALCULATED',
  REVIEWING: 'REVIEWING',
  PENDING_CONFIRM: 'PENDING_CONFIRM',
  CONFIRMED: 'CONFIRMED',
  VOID: 'VOID'
} as const
export type SettlementStatus = (typeof SettlementStatus)[keyof typeof SettlementStatus]

export const DepositDirection = {
  IN: 'IN',
  OUT: 'OUT',
  OFFSET: 'OFFSET'
} as const
export type DepositDirection = (typeof DepositDirection)[keyof typeof DepositDirection]

export const BillInitiatorType = {
  INTERNAL: 'INTERNAL',
  STAFF: 'STAFF',
  CUSTOMER: 'CUSTOMER'
} as const
export type BillInitiatorType = (typeof BillInitiatorType)[keyof typeof BillInitiatorType]

/** 结算明细行类型 */
export const SettlementItemType = {
  RENT: 'RENT',
  BOTTOM_ADJ: 'BOTTOM_ADJ',
  OVER: 'OVER',
  ADDON: 'ADDON',
  CHARGE: 'CHARGE',
  STOP: 'STOP',
  DEDUCT: 'DEDUCT',
  TAX: 'TAX',
  ADJUST: 'ADJUST'
} as const
export type SettlementItemType = (typeof SettlementItemType)[keyof typeof SettlementItemType]

/** 订单状态机：允许的迁移，非法迁移一律拒绝。 */
export const ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  DRAFT: ['SUBMITTED', 'CANCELLED'],
  SUBMITTED: ['APPROVING', 'REJECTED', 'CANCELLED'],
  APPROVING: ['APPROVED', 'REJECTED', 'CANCELLED'],
  APPROVED: ['SIGNED', 'CANCELLED'],
  SIGNED: ['RENTING', 'CANCELLED'],
  RENTING: ['RETURNING', 'SETTLING'],
  RETURNING: ['RENTING', 'SETTLING'],
  SETTLING: ['RENTING', 'CLOSED'],
  CLOSED: [],
  REJECTED: ['DRAFT', 'SUBMITTED', 'CANCELLED'],
  CANCELLED: [],
}

export function canTransitionOrder(from: OrderStatus, to: OrderStatus): boolean {
  return (ORDER_TRANSITIONS[from] ?? []).includes(to)
}
