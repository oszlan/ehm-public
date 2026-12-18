/**
 * 对外错误消息中的状态枚举中文映射。
 * 后端拦截文案不得直接向用户暴露英文状态码；未收录的编码回退原值，避免映射遗漏导致显示空白。
 */
const ORDER_STATUS_LABEL: Record<string, string> = {
  DRAFT: '待确认',
  SIGNED: '已签约',
  RENTING: '在租',
  RETURNING: '退场中',
  SETTLING: '结算中',
  SETTLED: '已结清',
  CLOSED: '已关闭',
  CANCELLED: '已取消',
  REJECTED: '已驳回',
};

const SETTLEMENT_STATUS_LABEL: Record<string, string> = {
  DRAFT: '草稿',
  CALCULATED: '已测算',
  REVIEWING: '复核中',
  PENDING_CONFIRM: '待客户确认',
  CONFIRMED: '已确认',
  VOID: '已作废',
  APPROVED: '已通过',
  REJECTED: '已驳回',
  ADJUST_REJECTED: '调整已驳回',
};

const RECEIPT_STATUS_LABEL: Record<string, string> = {
  PENDING: '待复核',
  CONFIRMED: '已确认',
  REJECTED: '已驳回',
  WRITTEN_OFF: '已核销',
  PARTIAL: '部分核销',
};

/** 证照类型中文映射；LICENSE/OPERATION 为历史数据别名，仅用于展示兜底 */
const CERT_TYPE_LABEL: Record<string, string> = {
  PLATE: '行驶证',
  INSPECT: '年检报告',
  INSURANCE: '保险单',
  SPECIAL: '特种设备检验证',
  OPERATOR: '操作证',
  LICENSE: '行驶证',
  OPERATION: '操作证',
  OTHER: '其他',
};

/** 将证照类型码转为中文；未收录时原样返回。 */
export function certTypeLabel(code?: string | null): string {
  if (!code) return '';
  return CERT_TYPE_LABEL[code] ?? code;
}

const MERGED: Record<string, string> = {
  ...ORDER_STATUS_LABEL,
  ...SETTLEMENT_STATUS_LABEL,
  ...RECEIPT_STATUS_LABEL,
};

/** 将英文状态码转为中文；未收录时原样返回，保证消息可读。 */
export function statusLabel(code?: string | null): string {
  if (!code) return '';
  return MERGED[code] ?? code;
}
