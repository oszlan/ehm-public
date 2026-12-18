import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.module';
import { BizException } from '../errors/biz.exception';
import { ErrorCode } from '../errors/error-codes';
import type { UserContext } from '../auth/user-context';

/** 字段权限资源定义（docs/00 5.3）：未授权角色看到该字段为 null，且不出现在列表导出中 */
export const SENSITIVE_FIELDS: Record<string, string[]> = {
  equipment: ['lease_in_price', 'lease_in_unit', 'supplier_id', 'upstream_contract_id', 'purchase_price'],
  supplier: ['contact_phone', 'bank_account', 'tax_no'],
  order: ['cost_amount'],
  addon: ['cost_amount'],
  settlement: ['system_amount_detail'],
  payable: ['amount'],
  upstream_contract: ['unit_price', 'total_amount'],
  file: ['download'],
};

/**
 * 第三层控制：字段裁剪。
 * 规则：角色在 sys_role_field 中显式配置 can_view=1 才可见；is_super 全可见。
 * 未配置即默认不可见——敏感字段采用"白名单可见"策略，避免漏配导致越权。
 */
@Injectable()
export class FieldPermissionService {
  constructor(private readonly prisma: PrismaService) {}

  private async loadVisible(user: UserContext, resource: string): Promise<Set<string> | 'ALL'> {
    if (user.isSuper) return 'ALL';
    const roles = await this.prisma.sys_role.findMany({
      where: { code: { in: user.roleCodes }, is_deleted: 0 },
    });
    if (!roles.length) return new Set();
    const rows = await this.prisma.sys_role_field.findMany({
      where: { role_id: { in: roles.map((r) => r.id) }, resource, can_view: 1 },
    });
    return new Set(rows.map((r) => r.field_code));
  }

  /** 对单行/多行做敏感字段裁剪；返回新对象，不修改入参 */
  async mask<T extends Record<string, unknown>>(user: UserContext, resource: string, rows: T[]): Promise<T[]> {
    const fields = SENSITIVE_FIELDS[resource];
    if (!fields?.length || !rows.length) return rows;
    const visible = await this.loadVisible(user, resource);
    if (visible === 'ALL') return rows;
    return rows.map((row) => {
      const copy = { ...row };
      for (const f of fields) if (!visible.has(f)) copy[f as keyof T] = null as T[keyof T];
      return copy;
    });
  }

  /** 写操作校验：敏感字段不可编辑时拒绝 */
  async assertEditable(user: UserContext, resource: string, patch: Record<string, unknown>) {
    const fields = SENSITIVE_FIELDS[resource];
    if (!fields?.length) return;
    const touched = fields.filter((f) => patch[f] !== undefined);
    if (!touched.length || user.isSuper) return;
    const roles = await this.prisma.sys_role.findMany({ where: { code: { in: user.roleCodes }, is_deleted: 0 } });
    const rows = roles.length
      ? await this.prisma.sys_role_field.findMany({
          where: { role_id: { in: roles.map((r) => r.id) }, resource, can_edit: 1 },
        })
      : [];
    const editable = new Set(rows.map((r) => r.field_code));
    const denied = touched.filter((f) => !editable.has(f));
    if (denied.length) {
      throw new BizException(ErrorCode.NO_PERMISSION, `无权限修改字段：${denied.join('、')}`, 403);
    }
  }

  /**
   * 导出/下载校验：敏感字段未授予 can_download 时拒绝进入导出集（第三层控制）。
   * 返回允许下载的字段子集；无权限字段直接剔除，不进入导出文件。
   */
  /**
   * 下载门禁：角色在 sys_role_field 中对 resource.field_code 显式授予 can_download=1 才允许下载。
   * 超级管理员放行；未授权抛 403，响应体不携带文件名/路径/大小等元数据。
   */
  async assertDownloadAllowed(user: UserContext, resource: string, field: string): Promise<void> {
    if (user.isSuper) return;
    const roles = await this.prisma.sys_role.findMany({ where: { code: { in: user.roleCodes }, is_deleted: 0 } });
    const rows = roles.length
      ? await this.prisma.sys_role_field.findMany({
          where: { role_id: { in: roles.map((r) => r.id) }, resource, field_code: field, can_download: 1 },
        })
      : [];
    if (!rows.length) throw new BizException(ErrorCode.NO_PERMISSION, '无附件下载权限', 403);
  }

  async filterDownloadable<T extends Record<string, unknown>>(
    user: UserContext,
    resource: string,
    rows: T[],
  ): Promise<T[]> {
    const fields = SENSITIVE_FIELDS[resource];
    if (!fields?.length || !rows.length) return rows;
    if (user.isSuper) return rows;
    const roles = await this.prisma.sys_role.findMany({ where: { code: { in: user.roleCodes }, is_deleted: 0 } });
    const rows2 = roles.length
      ? await this.prisma.sys_role_field.findMany({
          where: { role_id: { in: roles.map((r) => r.id) }, resource, can_download: 1 },
        })
      : [];
    const downloadable = new Set(rows2.map((r) => r.field_code));
    return rows.map((row) => {
      const copy = { ...row };
      for (const f of fields) if (!downloadable.has(f)) delete copy[f as keyof T];
      return copy;
    });
  }
}
