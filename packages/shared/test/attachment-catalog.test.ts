import { describe, expect, it } from 'vitest';
import {
  findCategory,
  CUSTOMER_ATTACHMENT_CATEGORIES,
  EQUIPMENT_ATTACHMENT_CATEGORIES,
  isCategoryForDomain,
  isCertCategory,
  isSensitiveCostField,
  listCategoriesByDomain,
  maskSensitiveFields,
  normalizeAttachmentCategory,
  normalizeTypeField,
  normalizeTypeSchema,
} from '../src/attachment-catalog.js';

describe('BUILD-09 附件类别目录', () => {
  it('设备与客户域类别编码在同域内不冲突，证照标记完整', () => {
    for (const list of [EQUIPMENT_ATTACHMENT_CATEGORIES, CUSTOMER_ATTACHMENT_CATEGORIES]) {
      const codes = list.map((c) => c.code);
      expect(new Set(codes).size).toBe(codes.length);
    }
    for (const cert of ['LICENSE_PLATE', 'INSURANCE', 'INSPECTION', 'SPECIAL_CERT', 'OPERATOR_CERT']) {
      expect(findCategory(cert)?.cert).toBe(true);
    }
  });

  it('归一化类别码，未知类别返回 null', () => {
    expect(normalizeAttachmentCategory(' insurance ')).toBe('INSURANCE');
    expect(normalizeAttachmentCategory('FAKE_CATEGORY')).toBeNull();
    expect(normalizeAttachmentCategory('')).toBeNull();
  });

  it('跨域类别判定为不匹配，从严归属', () => {
    expect(isCategoryForDomain('INSURANCE', 'EQUIPMENT')).toBe(true);
    expect(isCategoryForDomain('INSURANCE', 'CUSTOMER')).toBe(false);
    expect(isCategoryForDomain('BUSINESS_LICENSE', 'CUSTOMER')).toBe(true);
    expect(isCategoryForDomain('CONTRACT', 'EQUIPMENT')).toBe(true);
    expect(isCategoryForDomain('CONTRACT', 'CUSTOMER')).toBe(true);
  });

  it('按域列出类别；证照类别可识别', () => {
    expect(listCategoriesByDomain('EQUIPMENT').length).toBeGreaterThanOrEqual(8);
    expect(listCategoriesByDomain('CUSTOMER').length).toBeGreaterThanOrEqual(5);
    expect(isCertCategory('INSURANCE')).toBe(true);
    expect(isCertCategory('PHOTO')).toBe(false);
  });
});

describe('BUILD-09 类型字段 Schema 模型', () => {
  it('规范字段定义完整保留', () => {
    const def = normalizeTypeField({
      code: 'bucket',
      label: '斗容',
      type: 'number',
      required: true,
      visibleRoles: ['SALES', 'OPS'],
      validation: { min: 0 },
    });
    expect(def).toMatchObject({ code: 'bucket', label: '斗容', type: 'number', required: true, visibleRoles: ['SALES', 'OPS'] });
  });

  it('旧简式 Schema 兼容补齐默认值', () => {
    const def = normalizeTypeField({ code: 'sn', label: '序列号', required: true });
    expect(def.type).toBe('text');
    expect(def.visibleRoles).toEqual([]);
    expect(def.required).toBe(true);
  });

  it('非数组输入返回空 Schema', () => {
    expect(normalizeTypeSchema(null)).toEqual([]);
    expect(normalizeTypeSchema('x')).toEqual([]);
    expect(normalizeTypeSchema([{ code: 'a', label: 'A', required: false }])).toHaveLength(1);
  });
});

describe('BUILD-09 敏感成本字段裁剪', () => {
  it('有权限时原样保留成本字段', () => {
    const row = { name: '挖机', cost: '100000.00', lease_in_price: '30000.00' };
    expect(maskSensitiveFields(row, true)).toEqual(row);
  });

  it('无权限时剔除敏感成本字段，保留普通字段', () => {
    const row = { name: '挖机', cost: '100000.00', lease_in_price: '30000.00', supplier_id: 5 };
    const masked = maskSensitiveFields(row, false);
    expect(masked).toEqual({ name: '挖机' });
  });

  it('敏感字段清单可识别', () => {
    expect(isSensitiveCostField('cost')).toBe(true);
    expect(isSensitiveCostField('name')).toBe(false);
  });
});
