/**
 * BUILD-04 进退场验收证据包规则（纯函数）。
 * 进场/退场必填项、不合格项整改闭环判定前后端共用；服务端硬阻断，前端仅做提前提示。
 */

export interface AcceptancePayload {
  result?: string | null;
  hourMeter?: unknown;
  fuelLevel?: unknown;
  photoIds?: unknown;
  signatureFileId?: unknown;
  checkItems?: unknown;
  issueDesc?: unknown;
}

export interface AcceptanceIssue {
  label: string;
  result?: string | null;
  owner?: string | null;
  deadline?: string | null;
  evidenceId?: string | null;
  reviewResult?: string | null;
  remark?: string | null;
}

function hasValue(v: unknown): boolean {
  if (v === null || v === undefined || v === '') return false;
  if (Array.isArray(v)) return v.length > 0;
  return true;
}

/** 验收通过（PASS）时的必填证据；缺失不得通过验收 */
export function missingRequiredFields(type: 'IN' | 'OUT', payload: AcceptancePayload): string[] {
  const missing: string[] = [];
  if (!hasValue(payload.hourMeter)) missing.push(type === 'IN' ? '进场仪表读数' : '退场最终读数');
  if (!hasValue(payload.fuelLevel)) missing.push('油量/油位');
  if (!hasValue(payload.photoIds)) missing.push('现场照片');
  if (!hasValue(payload.signatureFileId)) missing.push('客户/内部复核签名');
  if (type === 'OUT' && !hasValue(payload.issueDesc) && hasUnresolvedIssues(payload.checkItems)) {
    missing.push('损坏/缺件等问题项结论');
  }
  return missing;
}

/** 检查项列表归一化 */
export function normalizeIssues(checkItems: unknown): AcceptanceIssue[] {
  if (!checkItems) return [];
  const list: unknown[] = Array.isArray(checkItems) ? checkItems : Object.values(checkItems as Record<string, unknown>);
  return list
    .filter((x): x is AcceptanceIssue => !!x && typeof x === 'object')
    .map((x) => x as AcceptanceIssue);
}

/**
 * 未闭环的不合格项：结果为 FAIL/OPEN/NEGATIVE，但缺责任人、整改期限、整改证据或复核结论之一。
 * 未闭环项存在时不得通过验收。
 */
export function hasUnresolvedIssues(checkItems: unknown): boolean {
  return normalizeIssues(checkItems).some((item) => {
    const result = String(item.result ?? '').toUpperCase();
    if (!['FAIL', 'OPEN', 'NEGATIVE', 'NG'].includes(result)) return false;
    return !item.owner || !item.deadline || !item.evidenceId || !item.reviewResult;
  });
}

/** 未闭环问题项明细（用于错误提示与审计） */
export function unresolvedIssues(checkItems: unknown): AcceptanceIssue[] {
  return normalizeIssues(checkItems).filter((item) => {
    const result = String(item.result ?? '').toUpperCase();
    if (!['FAIL', 'OPEN', 'NEGATIVE', 'NG'].includes(result)) return false;
    return !item.owner || !item.deadline || !item.evidenceId || !item.reviewResult;
  });
}
