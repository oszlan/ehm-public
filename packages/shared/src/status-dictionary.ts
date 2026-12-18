/**
 * BUILD-14 / RT-WP02 状态字典与流转基线（前后端共用）。
 *
 * 原则：
 * 1. 状态字面值只能从本字典发放；接口/前端不得自由写入未定义状态。
 * 2. 每个对象登记：标准状态码、中文名、分组、历史别名映射、合法流转。
 * 3. 历史文档（docs/03）中的旧码先经别名映射到唯一标准码；映射关系不明确的旧码
 *    不并入字典，登记在 `docs/guardian/2026-12-kb-aligned/status-drift-register.md`，待业务确认。
 * 4. `transitions` 为该对象的合法迁移表：守卫命中白名单才放行；未登记的状态只做已知码校验。
 *
 * 证据口径：本字典的标准码以当前代码/数据库运行值（E3）为准；文档旧码仅作别名追溯。
 * RT-WP02：CONTRACT / SETTLEMENT / RECEIVABLE / RECEIPT / DEPOSIT / WORKLOG /
 * SERVICE_REQUEST / ACCEPTANCE / BILL / WF_INSTANCE 均登记合法流转矩阵。
 */

import { ORDER_TRANSITIONS, OrderStatus } from './enums';

export type StatusGroup = 'INITIAL' | 'PENDING' | 'ACTIVE' | 'DONE' | 'BLOCKED' | 'CANCELLED';

export interface StatusDef {
  code: string;
  label: string;
  group: StatusGroup;
  /** 历史别名（旧文档/旧版本码），归一化时映射到本标准码 */
  aliases?: string[];
}

export interface ObjectStatusDef {
  /** 对象键，与 Prisma 表/业务对象一一对应 */
  object: string;
  label: string;
  statuses: Record<string, StatusDef>;
  /** 合法迁移表；undefined = 流转暂未纳入中心守卫 */
  transitions?: Record<string, string[]>;
}

/** 业务对象键（字典发放，禁止新增字面值） */
export const StatusObject = {
  ORDER: 'ORDER',
  ORDER_EQUIPMENT: 'ORDER_EQUIPMENT',
  EQUIPMENT: 'EQUIPMENT',
  WORKLOG: 'WORKLOG',
  SETTLEMENT: 'SETTLEMENT',
  RECEIVABLE: 'RECEIVABLE',
  RECEIPT: 'RECEIPT',
  DEPOSIT: 'DEPOSIT',
  INVOICE: 'INVOICE',
  BILL: 'BILL',
  CONTRACT: 'CONTRACT',
  WF_INSTANCE: 'WF_INSTANCE',
  WF_TASK: 'WF_TASK',
  SERVICE_REQUEST: 'SERVICE_REQUEST',
  REPAIR_ORDER: 'REPAIR_ORDER',
  CUSTOMER: 'CUSTOMER',
  LEAD: 'LEAD',
  ACCEPTANCE: 'ACCEPTANCE',
} as const;

export type StatusObjectKey = (typeof StatusObject)[keyof typeof StatusObject];

const orderStatuses: Record<string, StatusDef> = {
  DRAFT: { code: 'DRAFT', label: '草稿', group: 'INITIAL' },
  SUBMITTED: { code: 'SUBMITTED', label: '已提交', group: 'PENDING' },
  APPROVING: { code: 'APPROVING', label: '审批中', group: 'PENDING' },
  APPROVED: { code: 'APPROVED', label: '审批通过', group: 'PENDING', aliases: ['TO_SIGN'] },
  SIGNED: { code: 'SIGNED', label: '已签约', group: 'ACTIVE', aliases: ['TO_PAY'] },
  RENTING: { code: 'RENTING', label: '执行中', group: 'ACTIVE', aliases: ['EXECUTING'] },
  RETURNING: { code: 'RETURNING', label: '退场中', group: 'ACTIVE', aliases: ['TO_RETURN'] },
  SETTLING: { code: 'SETTLING', label: '结算中', group: 'ACTIVE', aliases: ['TO_SETTLE'] },
  CLOSED: { code: 'CLOSED', label: '已关闭', group: 'DONE', aliases: ['SETTLED', 'ARCHIVED'] },
  REJECTED: { code: 'REJECTED', label: '已驳回', group: 'BLOCKED' },
  CANCELLED: { code: 'CANCELLED', label: '已取消', group: 'CANCELLED', aliases: ['TERMINATED'] },
};

const equipmentStatuses: Record<string, StatusDef> = {
  IDLE: { code: 'IDLE', label: '闲置可调度', group: 'INITIAL' },
  RESERVED: { code: 'RESERVED', label: '已预定', group: 'ACTIVE', aliases: ['DISPATCHING'] },
  RENTED: { code: 'RENTED', label: '在租', group: 'ACTIVE', aliases: ['IN_USE'] },
  IN_TRANSIT: { code: 'IN_TRANSIT', label: '运输中', group: 'ACTIVE' },
  RETURNING: { code: 'RETURNING', label: '退场中', group: 'ACTIVE' },
  REPAIRING: { code: 'REPAIRING', label: '维修中', group: 'BLOCKED' },
  MAINTENANCE: { code: 'MAINTENANCE', label: '保养中', group: 'BLOCKED' },
  OFFLINE: { code: 'OFFLINE', label: '停用', group: 'CANCELLED' },
  SCRAPPED: { code: 'SCRAPPED', label: '报废', group: 'CANCELLED' },
};

const orderEquipmentStatuses: Record<string, StatusDef> = {
  DRAFT: { code: 'DRAFT', label: '待派', group: 'INITIAL' },
  RESERVED: { code: 'RESERVED', label: '已预定', group: 'ACTIVE', aliases: ['DISPATCHING'] },
  RENTING: { code: 'RENTING', label: '在租', group: 'ACTIVE', aliases: ['IN_USE'] },
  RETURNING: { code: 'RETURNING', label: '退场中', group: 'ACTIVE' },
  RETURNED: { code: 'RETURNED', label: '已退场', group: 'DONE' },
  CANCELLED: { code: 'CANCELLED', label: '已取消', group: 'CANCELLED' },
};

const worklogStatuses: Record<string, StatusDef> = {
  DRAFT: { code: 'DRAFT', label: '草稿', group: 'INITIAL' },
  PENDING: { code: 'PENDING', label: '待确认', group: 'PENDING' },
  SUBMITTED: { code: 'SUBMITTED', label: '已提交', group: 'PENDING' },
  APPROVING: { code: 'APPROVING', label: '审批中', group: 'PENDING' },
  CONFIRMED: { code: 'CONFIRMED', label: '已确认', group: 'DONE' },
  DISPUTED: { code: 'DISPUTED', label: '争议中', group: 'BLOCKED' },
  REJECTED: { code: 'REJECTED', label: '已驳回', group: 'BLOCKED' },
  VOID: { code: 'VOID', label: '已作废', group: 'CANCELLED' },
};

const settlementStatuses: Record<string, StatusDef> = {
  DRAFT: { code: 'DRAFT', label: '草稿', group: 'INITIAL' },
  ADJUST_REJECTED: { code: 'ADJUST_REJECTED', label: '调整被驳回', group: 'BLOCKED', aliases: ['REVIEWING', 'PENDING_CONFIRM'] },
  CALCULATED: { code: 'CALCULATED', label: '已演算', group: 'PENDING' },
  CONFIRMED: { code: 'CONFIRMED', label: '已确认', group: 'DONE' },
  VOID: { code: 'VOID', label: '已作废', group: 'CANCELLED' },
};

const receivableStatuses: Record<string, StatusDef> = {
  UNRECEIVED: { code: 'UNRECEIVED', label: '未收', group: 'ACTIVE', aliases: ['UNPAID'] },
  PARTIAL: { code: 'PARTIAL', label: '部分收款', group: 'ACTIVE' },
  WRITTEN_OFF: { code: 'WRITTEN_OFF', label: '已核销/坏账转出', group: 'DONE', aliases: ['PAID'] },
  OVERDUE: { code: 'OVERDUE', label: '已逾期', group: 'BLOCKED' },
  VOID: { code: 'VOID', label: '已作废', group: 'CANCELLED' },
};

const receiptStatuses: Record<string, StatusDef> = {
  PENDING: { code: 'PENDING', label: '待确认', group: 'PENDING' },
  CONFIRMED: { code: 'CONFIRMED', label: '已确认', group: 'DONE' },
  REJECTED: { code: 'REJECTED', label: '已驳回', group: 'BLOCKED' },
  CANCELLED: { code: 'CANCELLED', label: '已作废', group: 'CANCELLED' },
};

const depositStatuses: Record<string, StatusDef> = {
  PENDING: { code: 'PENDING', label: '待确认', group: 'PENDING' },
  APPROVING: { code: 'APPROVING', label: '审批中', group: 'PENDING' },
  RECEIVED: { code: 'RECEIVED', label: '已收妥', group: 'ACTIVE' },
  CONFIRMED: { code: 'CONFIRMED', label: '已确认', group: 'DONE' },
  REJECTED: { code: 'REJECTED', label: '已驳回', group: 'BLOCKED' },
  CANCELLED: { code: 'CANCELLED', label: '已取消', group: 'CANCELLED' },
  REFUNDED: { code: 'REFUNDED', label: '已退还', group: 'DONE' },
  OFFSET: { code: 'OFFSET', label: '已抵扣', group: 'DONE' },
};

const invoiceStatuses: Record<string, StatusDef> = {
  NONE: { code: 'NONE', label: '未开票', group: 'INITIAL' },
  APPLIED: { code: 'APPLIED', label: '已申请', group: 'PENDING' },
  ISSUED: { code: 'ISSUED', label: '已开具', group: 'DONE' },
  PARTIAL: { code: 'PARTIAL', label: '部分开票', group: 'ACTIVE' },
  RED: { code: 'RED', label: '红冲票', group: 'CANCELLED' },
  REVERSED: { code: 'REVERSED', label: '已红冲', group: 'CANCELLED' },
};

const billStatuses: Record<string, StatusDef> = {
  DRAFT: { code: 'DRAFT', label: '草稿', group: 'INITIAL' },
  SUBMITTED: { code: 'SUBMITTED', label: '已提交', group: 'PENDING' },
  APPROVING: { code: 'APPROVING', label: '审批中', group: 'PENDING' },
  APPROVED: { code: 'APPROVED', label: '审批通过', group: 'PENDING' },
  EXECUTING: { code: 'EXECUTING', label: '办理中', group: 'ACTIVE' },
  COMPLETED: { code: 'COMPLETED', label: '已办结', group: 'DONE' },
  REJECTED: { code: 'REJECTED', label: '已驳回', group: 'BLOCKED' },
  WITHDRAWN: { code: 'WITHDRAWN', label: '已撤回', group: 'CANCELLED' },
  CLOSED: { code: 'CLOSED', label: '已关闭', group: 'DONE' },
};

const contractStatuses: Record<string, StatusDef> = {
  DRAFT: { code: 'DRAFT', label: '草稿', group: 'INITIAL' },
  SIGNED: { code: 'SIGNED', label: '已签署', group: 'ACTIVE' },
  ACTIVE: { code: 'ACTIVE', label: '履约中', group: 'ACTIVE', aliases: ['PERFORMING'] },
  TERMINATED: { code: 'TERMINATED', label: '已终止', group: 'CANCELLED', aliases: ['CLOSED'] },
};

const wfInstanceStatuses: Record<string, StatusDef> = {
  RUNNING: { code: 'RUNNING', label: '运行中', group: 'ACTIVE' },
  FINISHED: { code: 'FINISHED', label: '已办结', group: 'DONE' },
  TERMINATED: { code: 'TERMINATED', label: '已终止', group: 'CANCELLED' },
};

const wfTaskStatuses: Record<string, StatusDef> = {
  PENDING: { code: 'PENDING', label: '待处理', group: 'PENDING' },
  FINISHED: { code: 'FINISHED', label: '已处理', group: 'DONE' },
  CANCELLED: { code: 'CANCELLED', label: '已取消', group: 'CANCELLED' },
};

const serviceRequestStatuses: Record<string, StatusDef> = {
  SUBMITTED: { code: 'SUBMITTED', label: '已提交', group: 'PENDING' },
  ACCEPTED: { code: 'ACCEPTED', label: '已受理', group: 'ACTIVE', aliases: ['ACCEPTING', 'HANDLING'] },
  FINISHED: { code: 'FINISHED', label: '已完成', group: 'DONE', aliases: ['DONE'] },
  REJECTED: { code: 'REJECTED', label: '已驳回', group: 'BLOCKED' },
  CANCELLED: { code: 'CANCELLED', label: '已取消', group: 'CANCELLED' },
};

const repairOrderStatuses: Record<string, StatusDef> = {
  REPORTED: { code: 'REPORTED', label: '已报修', group: 'PENDING' },
  JUDGING: { code: 'JUDGING', label: '定损中', group: 'PENDING' },
  REPAIRING: { code: 'REPAIRING', label: '维修中', group: 'ACTIVE' },
  DONE: { code: 'DONE', label: '已修复', group: 'DONE', aliases: ['FINISHED'] },
  CLOSED: { code: 'CLOSED', label: '已关闭', group: 'DONE' },
  CANCELLED: { code: 'CANCELLED', label: '已取消', group: 'CANCELLED' },
};

const customerStatuses: Record<string, StatusDef> = {
  DRAFT: { code: 'DRAFT', label: '待提交', group: 'INITIAL' },
  APPROVING: { code: 'APPROVING', label: '审批中', group: 'PENDING' },
  ADMITTED: { code: 'ADMITTED', label: '准入通过', group: 'ACTIVE' },
  SUSPENDED: { code: 'SUSPENDED', label: '暂停', group: 'BLOCKED' },
  FROZEN: { code: 'FROZEN', label: '冻结', group: 'BLOCKED' },
  REJECTED: { code: 'REJECTED', label: '已拒绝', group: 'BLOCKED' },
  CANCELLED: { code: 'CANCELLED', label: '注销', group: 'CANCELLED' },
};

const leadStatuses: Record<string, StatusDef> = {
  DRAFT: { code: 'DRAFT', label: '草稿', group: 'INITIAL' },
  SUBMITTED: { code: 'SUBMITTED', label: '已提交', group: 'PENDING' },
  APPROVING: { code: 'APPROVING', label: '审批中', group: 'PENDING' },
  APPROVED: { code: 'APPROVED', label: '审批通过', group: 'PENDING' },
  REJECTED: { code: 'REJECTED', label: '已拒绝', group: 'BLOCKED' },
  ADMITTED: { code: 'ADMITTED', label: '已转客户', group: 'DONE' },
};

const acceptanceResultStatuses: Record<string, StatusDef> = {
  PENDING: { code: 'PENDING', label: '待复核', group: 'PENDING' },
  PASS: { code: 'PASS', label: '合格通过', group: 'DONE' },
  FAIL: { code: 'FAIL', label: '不合格', group: 'BLOCKED' },
};

/** 订单流转复用既有 ORDER_TRANSITIONS（enums.ts），保持单一来源 */
const orderTransitions = Object.fromEntries(
  Object.entries(ORDER_TRANSITIONS) as [OrderStatus, OrderStatus[]][],
) as Record<string, string[]>;

const settlementTransitions: Record<string, string[]> = {
  DRAFT: ['ADJUST_REJECTED', 'CONFIRMED', 'VOID'],
  ADJUST_REJECTED: ['DRAFT', 'CONFIRMED', 'VOID'],
  CALCULATED: ['DRAFT', 'VOID'],
  CONFIRMED: [],
  VOID: [],
};

const receivableTransitions: Record<string, string[]> = {
  UNRECEIVED: ['PARTIAL', 'WRITTEN_OFF', 'VOID'],
  PARTIAL: ['WRITTEN_OFF', 'UNRECEIVED', 'VOID'],
  WRITTEN_OFF: ['PARTIAL', 'UNRECEIVED'],
  OVERDUE: ['UNRECEIVED', 'PARTIAL', 'WRITTEN_OFF', 'VOID'],
  VOID: [],
};

const receiptTransitions: Record<string, string[]> = {
  PENDING: ['CONFIRMED', 'REJECTED', 'CANCELLED'],
  CONFIRMED: [],
  REJECTED: ['PENDING'],
  CANCELLED: [],
};

const depositTransitions: Record<string, string[]> = {
  PENDING: ['APPROVING', 'REJECTED', 'CANCELLED'],
  APPROVING: ['RECEIVED', 'REJECTED', 'CANCELLED'],
  RECEIVED: ['CONFIRMED', 'OFFSET', 'REFUNDED'],
  CONFIRMED: ['OFFSET', 'REFUNDED'],
  REJECTED: ['PENDING'],
  CANCELLED: [],
  REFUNDED: [],
  OFFSET: [],
};

const worklogTransitions: Record<string, string[]> = {
  DRAFT: ['SUBMITTED', 'VOID'],
  PENDING: ['SUBMITTED', 'CONFIRMED', 'VOID'],
  SUBMITTED: ['CONFIRMED', 'DISPUTED', 'REJECTED', 'VOID'],
  APPROVING: ['CONFIRMED', 'REJECTED'],
  CONFIRMED: [],
  DISPUTED: ['CONFIRMED', 'SUBMITTED'],
  REJECTED: ['SUBMITTED'],
  VOID: [],
};

const serviceRequestTransitions: Record<string, string[]> = {
  SUBMITTED: ['ACCEPTED', 'FINISHED', 'REJECTED', 'CANCELLED'],
  ACCEPTED: ['FINISHED', 'CANCELLED'],
  FINISHED: [],
  REJECTED: ['SUBMITTED'],
  CANCELLED: [],
};

const acceptanceTransitions: Record<string, string[]> = {
  PENDING: ['PASS', 'FAIL'],
  PASS: [],
  FAIL: [],
};

const contractTransitions: Record<string, string[]> = {
  DRAFT: ['SIGNED', 'TERMINATED'],
  SIGNED: ['ACTIVE', 'TERMINATED'],
  ACTIVE: ['TERMINATED'],
  TERMINATED: [],
};

const billTransitions: Record<string, string[]> = {
  DRAFT: ['SUBMITTED', 'WITHDRAWN'],
  SUBMITTED: ['APPROVING', 'REJECTED', 'WITHDRAWN'],
  APPROVING: ['APPROVED', 'REJECTED', 'WITHDRAWN'],
  APPROVED: ['EXECUTING', 'CLOSED'],
  EXECUTING: ['COMPLETED', 'CLOSED'],
  COMPLETED: ['CLOSED'],
  REJECTED: ['DRAFT'],
  WITHDRAWN: [],
  CLOSED: [],
};

const wfInstanceTransitions: Record<string, string[]> = {
  RUNNING: ['FINISHED', 'TERMINATED'],
  FINISHED: [],
  TERMINATED: [],
};

export const STATUS_REGISTRY: Record<StatusObjectKey, ObjectStatusDef> = {
  [StatusObject.ORDER]: {
    object: StatusObject.ORDER,
    label: '租赁订单',
    statuses: orderStatuses,
    transitions: orderTransitions,
  },
  [StatusObject.ORDER_EQUIPMENT]: {
    object: StatusObject.ORDER_EQUIPMENT,
    label: '订单设备行',
    statuses: orderEquipmentStatuses,
  },
  [StatusObject.EQUIPMENT]: {
    object: StatusObject.EQUIPMENT,
    label: '设备档案',
    statuses: equipmentStatuses,
  },
  [StatusObject.WORKLOG]: {
    object: StatusObject.WORKLOG,
    label: '工时/方量计量',
    statuses: worklogStatuses,
    transitions: worklogTransitions,
  },
  [StatusObject.SETTLEMENT]: {
    object: StatusObject.SETTLEMENT,
    label: '结算单',
    statuses: settlementStatuses,
    transitions: settlementTransitions,
  },
  [StatusObject.RECEIVABLE]: {
    object: StatusObject.RECEIVABLE,
    label: '应收单',
    statuses: receivableStatuses,
    transitions: receivableTransitions,
  },
  [StatusObject.RECEIPT]: {
    object: StatusObject.RECEIPT,
    label: '收款单',
    statuses: receiptStatuses,
    transitions: receiptTransitions,
  },
  [StatusObject.DEPOSIT]: {
    object: StatusObject.DEPOSIT,
    label: '押金单',
    statuses: depositStatuses,
    transitions: depositTransitions,
  },
  [StatusObject.INVOICE]: {
    object: StatusObject.INVOICE,
    label: '发票',
    statuses: invoiceStatuses,
  },
  [StatusObject.BILL]: {
    object: StatusObject.BILL,
    label: '流程业务单据',
    statuses: billStatuses,
    transitions: billTransitions,
  },
  [StatusObject.CONTRACT]: {
    object: StatusObject.CONTRACT,
    label: '合同',
    statuses: contractStatuses,
    transitions: contractTransitions,
  },
  [StatusObject.WF_INSTANCE]: {
    object: StatusObject.WF_INSTANCE,
    label: '流程实例',
    statuses: wfInstanceStatuses,
    transitions: wfInstanceTransitions,
  },
  [StatusObject.WF_TASK]: {
    object: StatusObject.WF_TASK,
    label: '流程待办任务',
    statuses: wfTaskStatuses,
  },
  [StatusObject.SERVICE_REQUEST]: {
    object: StatusObject.SERVICE_REQUEST,
    label: '服务请求单',
    statuses: serviceRequestStatuses,
    transitions: serviceRequestTransitions,
  },
  [StatusObject.REPAIR_ORDER]: {
    object: StatusObject.REPAIR_ORDER,
    label: '维修工单',
    statuses: repairOrderStatuses,
  },
  [StatusObject.CUSTOMER]: {
    object: StatusObject.CUSTOMER,
    label: '客户档案',
    statuses: customerStatuses,
  },
  [StatusObject.LEAD]: {
    object: StatusObject.LEAD,
    label: '客户报备线索',
    statuses: leadStatuses,
  },
  [StatusObject.ACCEPTANCE]: {
    object: StatusObject.ACCEPTANCE,
    label: '进退场验收结论',
    statuses: acceptanceResultStatuses,
    transitions: acceptanceTransitions,
  },
};

function registryOf(object: StatusObjectKey): ObjectStatusDef {
  const def = STATUS_REGISTRY[object];
  if (!def) throw new Error(`未注册的状态对象：${object}`);
  return def;
}

/** 构建 旧码 → 标准码 别名反查表 */
function aliasIndex(def: ObjectStatusDef): Record<string, string> {
  const index: Record<string, string> = {};
  for (const status of Object.values(def.statuses)) {
    index[status.code] = status.code;
    for (const alias of status.aliases ?? []) index[alias] = status.code;
  }
  return index;
}

/**
 * 归一化状态码：去除空白、转大写；命中已知码或已确认别名时返回标准码，否则返回 null。
 * 返回 null 表示该状态不在字典内，调用方应按非法状态处理（不得静默放行）。
 */
export function normalizeStatus(object: StatusObjectKey, raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const code = String(raw).trim().toUpperCase();
  if (!code) return null;
  const def = registryOf(object);
  return aliasIndex(def)[code] ?? null;
}

/** 状态是否为字典内已知标准码（不含别名） */
export function isKnownStatus(object: StatusObjectKey, code: string | null | undefined): boolean {
  if (code === null || code === undefined) return false;
  return !!registryOf(object).statuses[String(code).trim().toUpperCase()];
}

/** 状态中文标签；未知码返回原值兜底 */
export function statusLabel(object: StatusObjectKey, code: string | null | undefined): string {
  const normalized = normalizeStatus(object, code);
  if (!normalized) return code ?? '';
  return registryOf(object).statuses[normalized]?.label ?? normalized;
}

/** 状态分组 */
export function statusGroup(object: StatusObjectKey, code: string | null | undefined): StatusGroup | null {
  const normalized = normalizeStatus(object, code);
  if (!normalized) return null;
  return registryOf(object).statuses[normalized]?.group ?? null;
}

/**
 * 是否允许从 from 迁移到 to。
 * 未登记流转表的对象返回 true（流转仍由业务服务内既有守卫控制）；
 * 已登记流转表的对象，必须在迁移表内才允许。
 */
export function canTransition(object: StatusObjectKey, from: string | null | undefined, to: string | null | undefined): boolean {
  const def = registryOf(object);
  if (!def.transitions) return true;
  const fromCode = normalizeStatus(object, from);
  const toCode = normalizeStatus(object, to);
  if (!fromCode || !toCode) return false;
  return (def.transitions[fromCode] ?? []).includes(toCode);
}

/** 列出对象全部标准状态（按字典顺序） */
export function listStatuses(object: StatusObjectKey): StatusDef[] {
  return Object.values(registryOf(object).statuses);
}
