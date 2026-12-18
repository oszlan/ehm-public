/**
 * BUILD-09 动态字段、附件类别与字段权限底座。
 *
 * - 附件类别按业务域（设备/客户/合同/订单/通用）登记，前后端共用同一目录；
 * - 设备类型专属字段 Schema 的规范模型，兼容旧版 { code, label, required } 简式；
 * - 敏感成本字段清单与查看/编辑/下载三层权限裁剪助手。
 *
 * 注意：各类型法定证照清单、客户准入必备附件清单属 D 级待决事项（见 final-02），
 * 本目录只做受控分类登记，不把演示样本写成强制准入规则。
 */

export const ATTACHMENT_DOMAINS = ['EQUIPMENT', 'CUSTOMER', 'CONTRACT', 'ORDER', 'COMMON'] as const;
export type AttachmentDomain = (typeof ATTACHMENT_DOMAINS)[number];

/** 业务类型（后端 bizType 小写）→ 附件域映射 */
export const BIZ_TYPE_TO_DOMAIN: Record<string, AttachmentDomain> = {
  equipment: 'EQUIPMENT',
  customer: 'CUSTOMER',
  /** 报备线索：准入前的客户资质先挂在 lead 上，通过后转入 customer */
  lead: 'CUSTOMER',
  contract: 'CONTRACT',
  order: 'ORDER',
  common: 'COMMON',
};

export interface AttachmentCategoryDef {
  code: string;
  label: string;
  domain: AttachmentDomain;
  /** 是否为证照类附件（需要证照编号、发证机关、生效/到期日期等元数据） */
  cert: boolean;
}

/** 设备域附件类别（规格 BUILD-09 第 3 条） */
export const EQUIPMENT_ATTACHMENT_CATEGORIES: AttachmentCategoryDef[] = [
  { code: 'PHOTO', label: '设备照片', domain: 'EQUIPMENT', cert: false },
  { code: 'LICENSE_PLATE', label: '行驶证/号牌', domain: 'EQUIPMENT', cert: true },
  { code: 'INSURANCE', label: '保险单', domain: 'EQUIPMENT', cert: true },
  { code: 'INSPECTION', label: '检验/年检报告', domain: 'EQUIPMENT', cert: true },
  { code: 'SPECIAL_CERT', label: '特种设备证', domain: 'EQUIPMENT', cert: true },
  { code: 'OPERATOR_CERT', label: '操作手资格证', domain: 'EQUIPMENT', cert: true },
  { code: 'ENV_CERT', label: '环保登记/非道路机械编码', domain: 'EQUIPMENT', cert: true },
  { code: 'MA_CERT', label: '矿用产品安全标志（MA/KA）', domain: 'EQUIPMENT', cert: true },
  { code: 'EXPLOSION_CERT', label: '防爆合格证', domain: 'EQUIPMENT', cert: true },
  { code: 'ENTRY_PERMIT', label: '入井/通行许可', domain: 'EQUIPMENT', cert: true },
  { code: 'DAMAGE', label: '损坏/维修记录', domain: 'EQUIPMENT', cert: false },
  { code: 'CONTRACT', label: '合同协议', domain: 'EQUIPMENT', cert: false },
  { code: 'OTHER', label: '其他', domain: 'EQUIPMENT', cert: false },
];

/** 订单/合同域附件类别 */
export const ORDER_ATTACHMENT_CATEGORIES: AttachmentCategoryDef[] = [
  { code: 'CONTRACT', label: '合同协议', domain: 'CONTRACT', cert: false },
  { code: 'SAFETY_AGREEMENT', label: '安全生产管理协议', domain: 'CONTRACT', cert: false },
  { code: 'OTHER', label: '其他', domain: 'ORDER', cert: false },
];

/**
 * 客户域附件类别（规格 BUILD-09 第 3 条）
 * 客户资质按"一个类型一个附件"登记：报备/建档时先勾选类型，再逐类型上传，
 * 审批通过后 lead 上的附件随客户档案转入 customer。
 */
export const CUSTOMER_ATTACHMENT_CATEGORIES: AttachmentCategoryDef[] = [
  { code: 'BUSINESS_LICENSE', label: '营业执照', domain: 'CUSTOMER', cert: true },
  { code: 'MINING_LICENSE', label: '采矿许可证', domain: 'CUSTOMER', cert: true },
  { code: 'SAFETY_LICENSE', label: '安全生产许可证', domain: 'CUSTOMER', cert: true },
  { code: 'EXPLOSION_LICENSE', label: '爆破作业单位许可证', domain: 'CUSTOMER', cert: true },
  { code: 'TRANSPORT_LICENSE', label: '道路运输经营许可证', domain: 'CUSTOMER', cert: true },
  { code: 'LEGAL_ID', label: '法人身份证', domain: 'CUSTOMER', cert: false },
  { code: 'QUALIFICATION', label: '其他资质证照', domain: 'CUSTOMER', cert: true },
  { code: 'BILLING', label: '开票资料', domain: 'CUSTOMER', cert: false },
  { code: 'CONTACT_AUTH', label: '联系人授权', domain: 'CUSTOMER', cert: false },
  { code: 'CONTRACT', label: '合同协议', domain: 'CUSTOMER', cert: false },
  { code: 'OTHER', label: '其他', domain: 'CUSTOMER', cert: false },
];

const ALL_CATEGORIES: AttachmentCategoryDef[] = [
  ...EQUIPMENT_ATTACHMENT_CATEGORIES,
  ...CUSTOMER_ATTACHMENT_CATEGORIES,
  ...ORDER_ATTACHMENT_CATEGORIES,
];

/** 按类别码（可选业务域）查找定义；CONTRACT 等跨域类别在两域均可用 */
export function findCategory(code?: string | null, domain?: AttachmentDomain): AttachmentCategoryDef | undefined {
  if (!code) return undefined;
  const upper = code.trim().toUpperCase();
  return (
    ALL_CATEGORIES.find((c) => c.code === upper && c.domain === domain) ??
    ALL_CATEGORIES.find((c) => c.code === upper)
  );
}

export function domainOfBizType(bizType?: string): AttachmentDomain {
  if (!bizType) return 'COMMON';
  return BIZ_TYPE_TO_DOMAIN[bizType.toLowerCase()] ?? 'COMMON';
}

/** 归一化附件类别码；未登记返回 null（不静默放行到未知类别） */
export function normalizeAttachmentCategory(code?: string | null): string | null {
  if (!code) return null;
  return findCategory(code)?.code ?? null;
}

/** 类别是否属于指定业务域；跨域类别在归属域内匹配 */
export function isCategoryForDomain(category: string, domain: AttachmentDomain): boolean {
  return ALL_CATEGORIES.some((c) => c.code === category.toUpperCase() && c.domain === domain);
}

export function listCategoriesByDomain(domain: AttachmentDomain): AttachmentCategoryDef[] {
  return ALL_CATEGORIES.filter((c) => c.domain === domain);
}

export function categoryLabel(code?: string | null): string | null {
  const def = findCategory(code);
  return def ? def.label : code ? code : null;
}

export function isCertCategory(code?: string | null): boolean {
  return !!findCategory(code)?.cert;
}

/** ------------------------------------------------------------------ */

export const FIELD_TYPES = ['text', 'textarea', 'number', 'date', 'select', 'boolean'] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

export interface FieldValidation {
  min?: number;
  max?: number;
  options?: string[];
  pattern?: string;
  message?: string;
}

/** 设备类型专属字段定义（规范模型；旧简式仅 code/label/required，读取时兼容） */
export interface TypeFieldDef {
  code: string;
  label: string;
  /** 字段单位（如 日 / 元 / 吨），随 Schema 配置 */
  unit?: string;
  type: FieldType;
  required: boolean;
  /** 可见角色编码；空数组表示不按角色裁剪 */
  visibleRoles: string[];
  defaultValue?: unknown;
  validation?: FieldValidation;
  /** 该字段关联的附件类别 */
  attachmentCategories?: string[];
  /** 该字段关联的证照类别 */
  certCategories?: string[];
  /** 到期日期对应的字段码 */
  expiryField?: string;
}

/** 兼容旧版简式 Schema：补默认值后转为规范模型 */
export function normalizeTypeField(raw: Record<string, unknown>): TypeFieldDef {
  const code = String(raw.code ?? '');
  const label = String(raw.label ?? code);
  const type = (FIELD_TYPES as readonly string[]).includes(String(raw.type))
    ? (raw.type as FieldType)
    : 'text';
  return {
    code,
    label,
    unit: raw.unit ? String(raw.unit) : undefined,
    type,
    required: raw.required === true,
    visibleRoles: Array.isArray(raw.visibleRoles) ? raw.visibleRoles.map(String) : [],
    defaultValue: raw.defaultValue,
    validation: (raw.validation as FieldValidation) ?? undefined,
    attachmentCategories: Array.isArray(raw.attachmentCategories) ? raw.attachmentCategories.map(String) : undefined,
    certCategories: Array.isArray(raw.certCategories) ? raw.certCategories.map(String) : undefined,
    expiryField: raw.expiryField ? String(raw.expiryField) : undefined,
  };
}

export function normalizeTypeSchema(raw: unknown): TypeFieldDef[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((r) => r && typeof r === 'object').map((r) => normalizeTypeField(r as Record<string, unknown>));
}

/** ------------------------------------------------------------------ */

/** 字段权限三层：查看 / 编辑 / 下载 */
export const FIELD_PERMISSION_LEVELS = ['VIEW', 'EDIT', 'DOWNLOAD'] as const;
export type FieldPermissionLevel = (typeof FIELD_PERMISSION_LEVELS)[number];

/** 敏感成本字段：成本、租入价、底价、上游合同等，无成本权限时按角色与数据范围裁剪 */
export const SENSITIVE_COST_FIELDS = [
  'cost',
  'lease_in_price',
  'purchase_price',
  'base_price',
  'rent_cost',
  'buy_cost',
  'upstream_contract',
  'supplier_id',
] as const;

export interface FieldPermission {
  view: boolean;
  edit: boolean;
  download: boolean;
}

/**
 * 敏感字段裁剪助手：无成本查看权限时，从记录中剔除敏感成本字段（后端返回前调用，
 * 前端隐藏不能替代后端裁剪）。返回浅拷贝，不改动原对象。
 */
export function maskSensitiveFields<T extends Record<string, unknown>>(record: T, canViewCost: boolean): T {
  if (canViewCost) return { ...record };
  const next: Record<string, unknown> = { ...record };
  for (const field of SENSITIVE_COST_FIELDS) delete next[field];
  return next as T;
}

/** 判断字段是否属于敏感成本字段 */
export function isSensitiveCostField(field: string): boolean {
  return (SENSITIVE_COST_FIELDS as readonly string[]).includes(field);
}
