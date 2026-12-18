import type { RentType, SettlementItemType } from '../enums'

/** 单台设备单月的业务事实（来自已确认工时） */
export interface MonthFact {
  /** YYYY-MM */
  month: string
  hours?: string
  volume?: string
  tonKm?: string
  trips?: string
  /** 当期确认的停机免责天数（仅计入我方责任） */
  freeDays?: number
  /** 当期确认的停机小时数，用于小时/台班保底扣减 */
  freeHours?: number
}

export interface BottomClause {
  basis: 'HOUR' | 'VOLUME'
  /** 保底工时或保底方量 */
  qty: string
  /** 超出部分单价 */
  overPrice: string
}

export interface StopFreeClause {
  /** PROPORTION 按日折算扣减；NO_CHARGE 达到阈值后当期不计租 */
  mode: 'PROPORTION' | 'NO_CHARGE'
  /** NO_CHARGE 生效所需的累计免责天数；缺省要求达到整个计租周期天数 */
  thresholdDays?: number
}

export interface EquipmentRentInput {
  orderEquipmentId: string
  equipmentId: string
  equipmentName?: string
  startDate: string
  endDate: string
  rentType: RentType
  unitPrice: string
  /** 自然月折算基数，默认 30 */
  dayBase?: number
  /** 台班标准时长，默认 8 */
  hoursPerShift?: number
  /** 小时/台班租的保底工时（条款 MIN_HOURS_PER_DAY）：每小时/台班租在无已确认工时时的最低计费工时 */
  minHoursPerDay?: string
  bottom?: BottomClause
  stopFree?: StopFreeClause
  facts?: MonthFact[]
}

export type AddonPriceType =
  | 'FIXED'
  | 'PER_MONTH'
  | 'PER_DAY'
  | 'PER_HOUR'
  | 'PER_SHIFT'
  | 'PER_LITER'
  | 'PER_KM'
  | 'PER_QTY'

export interface AddonInput {
  code: string
  name: string
  /** 为空表示整单级附加服务 */
  orderEquipmentId?: string
  priceType: AddonPriceType
  unitPrice: string
  quantity?: string
  unit?: string
}

export interface DeductionInput {
  code?: string
  name: string
  /** 正数；DEDUCT 转为负向明细，CHARGE 作为客户承担费用正向加计 */
  amount: string
  direction?: 'DEDUCT' | 'CHARGE'
  itemType?: 'DEDUCT' | 'CHARGE' | 'ADDON'
  sourceBizType?: string
  sourceBizId?: string
  reason?: string
}

export interface TaxConfig {
  rate: string
  /** true：合同价为含税价，税额从价内分离 */
  inclusive: boolean
}

export interface SettlementInput {
  orderId: string
  periodStart: string
  periodEnd: string
  equipments: EquipmentRentInput[]
  addons?: AddonInput[]
  deductions?: DeductionInput[]
  tax: TaxConfig
}

export interface SettlementLine {
  seq: number
  orderEquipmentId: string | null
  equipmentId: string | null
  clauseCode: string
  itemType: SettlementItemType
  itemName: string
  calcDesc: string
  inputQty: string | null
  unit: string | null
  unitPrice: string | null
  systemAmount: string
  adjustAmount: string
  finalAmount: string
  sourceBizType: string | null
  sourceBizId: string | null
}

export interface SettlementResult {
  orderId: string
  periodStart: string
  periodEnd: string
  lines: SettlementLine[]
  /** 价税合计前的小计 */
  subtotal: string
  /** 税额（只写表头，不生成明细行） */
  taxAmount: string
  /** 不含税金额 */
  netAmount: string
  /** 含税总额 */
  totalAmount: string
  calcDurationMs: number
}
