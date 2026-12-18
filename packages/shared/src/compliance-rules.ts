/**
 * BUILD-01/02/03 合规与准入规则（纯函数，前后端共用同一判定口径）。
 *
 * D-005 证照口径（裁定书 EHM-CAL-2026-12-16-01，已由业主授权代表裁定）：
 * - 默认 fail-close：未登记映射的设备类型一律阻断，不再默认放行。
 * - 7 大类必备/建议证照表；阻断强度按项目类型（MINE/CIVIL/ROAD）变化。
 * - 证照类型码统一：PLATE / INSURANCE / SPECIAL / INSPECT / ENV / MA / EXPLOSION / ENTRY / OPERATOR。
 */

export type ProjectType = 'MINE' | 'CIVIL' | 'ROAD'

export type CertCode =
  | 'PLATE'
  | 'INSURANCE'
  | 'SPECIAL'
  | 'INSPECT'
  | 'ENV'
  | 'MA'
  | 'EXPLOSION'
  | 'ENTRY'
  | 'OPERATOR'

export interface CertLike {
  certType: string
  status?: string | null
  expireDate?: Date | string | null
  certNo?: string | null
}

export interface OperatorLike {
  status?: string | null
  certExpire?: Date | string | null
  certNo?: string | null
}

export interface ComplianceIssue {
  subject: string
  certType: string
  label: string
  blocking: boolean
  reason: string
}

export interface CategoryRule {
  label: string
  required: CertCode[]
  recommended: CertCode[]
  /** 阻断强度：布尔或按项目类型区分；true=硬阻断，false=仅警告 */
  blocking: boolean | Partial<Record<ProjectType, boolean>>
  operatorCerts: string[]
}

/** 设备大类 → 法定证照规则（D-005 裁定表） */
export const CATEGORY_CERT_RULES: Record<string, CategoryRule> = {
  CRANE: {
    label: '汽车吊/履带吊',
    required: ['SPECIAL', 'INSPECT', 'PLATE', 'INSURANCE'],
    recommended: ['INSURANCE'],
    blocking: true,
    operatorCerts: ['Q2', 'Q1'],
  },
  EXCAVATOR: {
    label: '挖掘机',
    required: ['ENV'],
    recommended: ['INSURANCE'],
    blocking: { MINE: true, CIVIL: false, ROAD: false },
    operatorCerts: ['INTERNAL'],
  },
  TRUCK: {
    label: '宽体矿卡',
    required: ['INSPECT', 'ENTRY', 'INSURANCE'],
    recommended: ['ENV'],
    blocking: { MINE: true, CIVIL: false, ROAD: true },
    operatorCerts: ['N1'],
  },
  UNDERGROUND: {
    label: '井下铲运机',
    required: ['MA', 'EXPLOSION', 'ENTRY'],
    recommended: ['ENV'],
    blocking: true,
    operatorCerts: ['UNDERGROUND'],
  },
  LOADER: {
    label: '装载机',
    required: ['ENV'],
    recommended: ['INSURANCE'],
    blocking: false,
    operatorCerts: ['INTERNAL'],
  },
  AUX: {
    label: '辅助设备（发电机/空压机）',
    required: [],
    recommended: ['INSPECT'],
    blocking: false,
    operatorCerts: [],
  },
}

/**
 * 未在强制映射内的大类：fail-close 一律阻断（D-005 安全红线）。
 * 仅在超级管理员 24 小时临时授权下可放行，且必须留审计。
 */
export const DEFAULT_CATEGORY_BLOCKING = true

const CERT_LABELS: Record<CertCode, string> = {
  PLATE: '行驶证/号牌',
  INSURANCE: '交强险/保险单',
  SPECIAL: '特种设备使用登记证',
  INSPECT: '定期检验报告',
  ENV: '环保登记/非道路移动机械编码',
  MA: '矿用产品安全标志（MA/KA）',
  EXPLOSION: '防爆合格证',
  ENTRY: '入井/通行许可',
  OPERATOR: '操作手资格证',
}

export function certLabel(code?: string | null): string {
  if (!code) return '证照'
  return CERT_LABELS[code.toUpperCase() as CertCode] ?? code
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

/** 证照是否有效：状态非 VALID 视为失效；到期日早于今天视为过期（到期当日仍有效） */
export function certValid(cert: CertLike, today: Date = new Date()): boolean {
  if (cert.status && cert.status !== 'VALID') return false
  if (cert.expireDate) {
    const d = new Date(cert.expireDate)
    if (Number.isNaN(d.getTime())) return false
    if (d.getTime() < today.getTime() && !sameDay(d, today)) return false
  }
  return true
}

/** 操作手资格是否有效：在岗且资格证未过期 */
export function operatorValid(op: OperatorLike | null | undefined, today: Date = new Date()): boolean {
  if (!op) return false
  if (op.status && op.status !== 'ENABLED' && op.status !== 'ACTIVE') return false
  if (op.certExpire) {
    const d = new Date(op.certExpire)
    if (Number.isNaN(d.getTime())) return false
    if (d.getTime() < today.getTime() && !sameDay(d, today)) return false
  }
  return true
}

function findCert(certs: CertLike[], type: string): CertLike | undefined {
  const upper = type.toUpperCase()
  return certs.find((c) => c.certType?.toUpperCase() === upper)
}

function resolveBlocking(rule: CategoryRule, projectType?: ProjectType): boolean {
  if (typeof rule.blocking === 'boolean') return rule.blocking
  return rule.blocking[projectType ?? 'MINE'] ?? false
}

export interface EvaluateOptions {
  projectType?: ProjectType
  today?: Date
}

/**
 * 评估单台设备的证照合规情况。返回阻断项与警告项；调用方按 blocking 决定是否硬阻断。
 * @param category 设备大类（EXCAVATOR/TRUCK/CRANE/UNDERGROUND/LOADER/AUX/...）
 * @param code 设备编号，用于问题清单展示
 * @param certs 该设备名下全部证照
 * @param opts 项目类型与基准日期（兼容旧版第 4 位传 Date）
 */
export function evaluateEquipmentCerts(
  category: string | undefined,
  code: string,
  certs: CertLike[],
  optsOrToday: Date | EvaluateOptions = {},
  opts?: EvaluateOptions,
): ComplianceIssue[] {
  const today = optsOrToday instanceof Date ? optsOrToday : (optsOrToday.today ?? opts?.today ?? new Date())
  const projectType = (optsOrToday instanceof Date ? opts?.projectType : optsOrToday.projectType) ?? 'MINE'
  const issues: ComplianceIssue[] = []
  const key = category?.toUpperCase()
  const rule = key ? CATEGORY_CERT_RULES[key] : undefined

  if (!rule) {
    // 未登记类型：fail-close 阻断（D-005 红线）；确需放行由超级管理员临时授权 24h 并留审计
    issues.push({
      subject: code,
      certType: 'CATEGORY_UNMAPPED',
      label: '设备类型证照映射',
      blocking: DEFAULT_CATEGORY_BLOCKING,
      reason: `设备类型「${category ?? '未知'}」未登记证照映射，请联系管理员补充；确需放行由超级管理员临时授权 24 小时并留审计`,
    })
    return issues
  }

  const blocking = resolveBlocking(rule, projectType)
  const require = (type: CertCode, required: boolean) => {
    if (!required) return
    const cert = findCert(certs, type)
    if (!cert) {
      issues.push({ subject: code, certType: type, label: certLabel(type), blocking, reason: `缺少${certLabel(type)}` })
      return
    }
    if (!certValid(cert, today)) {
      const reason = cert.status && cert.status !== 'VALID' ? `${certLabel(type)}状态为 ${cert.status}` : `${certLabel(type)}已过期`
      issues.push({ subject: code, certType: type, label: certLabel(type), blocking, reason })
    }
  }

  for (const type of rule.required) require(type, true)
  for (const type of rule.recommended) require(type, false)

  // 已持有的证照若过期/失效，即便属于建议项也记一条警告
  for (const cert of certs) {
    if (!certValid(cert, today)) {
      const dup = issues.some((i) => i.certType === cert.certType?.toUpperCase())
      if (!dup) {
        issues.push({ subject: code, certType: cert.certType, label: certLabel(cert.certType), blocking: false, reason: `${certLabel(cert.certType)}已过期或失效` })
      }
    }
  }
  return issues
}

/** 阻断项列表（blocking=true） */
export function blockingIssues(issues: ComplianceIssue[]): ComplianceIssue[] {
  return issues.filter((i) => i.blocking)
}

/** 安全生产管理职责条款编码（BUILD-03 签署前置）；兼容历史写法 */
export const SAFETY_DUTY_CLAUSE_CODES = ['SAFETY_DUTY', 'SAFETY_AGREEMENT', 'SAFETY_RESPONSIBILITY']

/** 条款快照中是否包含有效的安全职责条款或安全协议约定 */
export function hasSafetyDutyClause(clauses: unknown): boolean {
  const list = Array.isArray(clauses) ? clauses : clauses && typeof clauses === 'object' ? Object.entries(clauses as Record<string, unknown>).map(([code, value]) => ({ code, value })) : []
  for (const item of list as Array<{ code?: unknown; value?: unknown; params?: unknown }>) {
    const code = String(item.code ?? '').toUpperCase()
    if (!SAFETY_DUTY_CLAUSE_CODES.includes(code)) continue
    const value = item.value ?? item.params
    if (value === undefined || value === null || value === '') continue
    if (typeof value === 'string' && ['NONE', 'NO', 'FALSE', '0'].includes(value.toUpperCase())) continue
    return true
  }
  return false
}

/** 客户准入状态：仅 ADMITTED（准入通过）可新建订单/下单 */
export function customerAdmissionAllowed(status: string | null | undefined): boolean {
  return status === 'ADMITTED'
}

/** 客户状态中文兜底展示 */
export function customerStatusLabel(status?: string | null): string {
  switch (status) {
    case 'DRAFT': return '待提交'
    case 'SUBMITTED': return '审批中'
    case 'APPROVING': return '审批中'
    case 'ADMITTED': return '准入通过'
    case 'FROZEN': return '冻结/暂停'
    case 'DISABLED': return '冻结/暂停'
    case 'REJECTED': return '已拒绝'
    case 'CANCELLED': return '已注销'
    default: return status ?? '未知'
  }
}
