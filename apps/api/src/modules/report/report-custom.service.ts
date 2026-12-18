import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.module';
import { ScopeService } from '../../common/security/scope.service';
import { FieldPermissionService } from '../../common/security/field-permission.service';
import { AuditService } from '../../common/audit/audit.service';
import { BizException } from '../../common/errors/biz.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { UserContext } from '../../common/auth/user-context';
import type { ReportService } from './report.module';
import { eligibleForUtilization, UTILIZATION_CALIBER, CUSTODY_OCCUPY_ROW_STATUS } from '../../common/dict/equipment-metrics';
import { computeSubleaseProfit } from '@equiphare/shared';
import { buildXlsx } from '../../common/xlsx/xlsx-writer';
import { ymdCst } from '../../common/utils/id';

type WidgetRender = 'kpi' | 'line' | 'bar' | 'pie' | 'table' | 'alerts';
/**
 * 报表组件目录：文案由后端随接口下发（title / category / description），
 * 前端只做展示，不再维护文案表，新增组件时无需前端改代码。
 */
type WidgetDef = {
  key: string;
  title: string;
  category: string;
  render: WidgetRender;
  perm: string;
  span?: number;
  description?: string;
};

const WIDGETS: WidgetDef[] = [
  { key: 'kpi_order_amount', title: '本期订单额', category: '经营总览', render: 'kpi', perm: 'report:dashboard', description: '按订单创建日期统计' },
  { key: 'kpi_receivable', title: '未收应收', category: '财务与回款', render: 'kpi', perm: 'report:finance', description: '未收余额与逾期' },
  { key: 'kpi_utilization', title: '设备出租率', category: '设备与运营', render: 'kpi', perm: 'report:rental', description: UTILIZATION_CALIBER },
  { key: 'kpi_collection_rate', title: '回款率', category: '财务与回款', render: 'kpi', perm: 'report:finance', description: '按应收总额口径' },
  { key: 'kpi_settlement', title: '本期结算额', category: '财务与回款', render: 'kpi', perm: 'report:finance', description: '已确认结算单' },
  { key: 'kpi_customer', title: '客户总数', category: '客户与合同', render: 'kpi', perm: 'report:dashboard', description: '当前可见客户范围' },
  { key: 'kpi_equipment', title: '设备总数', category: '设备与运营', render: 'kpi', perm: 'report:dashboard', description: '在租、闲置设备' },
  { key: 'kpi_hours', title: '确认工时', category: '设备与运营', render: 'kpi', perm: 'report:ops', description: '已确认工时与方量' },
  { key: 'trend', title: '经营趋势', category: '经营总览', render: 'line', perm: 'report:dashboard', span: 2, description: '近 12 个月订单、结算、回款与工时' },
  { key: 'equipment_status', title: '设备状态结构', category: '设备与运营', render: 'pie', perm: 'report:dashboard', description: '按设备状态分布' },
  { key: 'order_status', title: '订单状态结构', category: '经营总览', render: 'pie', perm: 'report:dashboard', description: '按订单状态分布' },
  { key: 'ownership', title: '自有 / 转租结构', category: '设备与运营', render: 'pie', perm: 'report:dashboard', description: '设备来源结构' },
  { key: 'category', title: '设备大类分布', category: '设备与运营', render: 'bar', perm: 'report:dashboard', description: '按设备大类统计' },
  { key: 'top_customers', title: 'TOP 客户贡献', category: '客户与合同', render: 'table', perm: 'report:customer', description: '按订单金额排序' },
  { key: 'org_performance', title: '组织经营表现', category: '客户与合同', render: 'table', perm: 'report:dashboard', description: '按订单金额排序' },
  { key: 'aging', title: '应收账龄', category: '财务与回款', render: 'bar', perm: 'report:finance', description: '按未收余额分段' },
  { key: 'addons', title: '附加服务毛利', category: '财务与回款', render: 'table', perm: 'report:profit', description: '收入、成本与毛利' },
  { key: 'alerts', title: '风险预警', category: '风险与提醒', render: 'alerts', perm: 'report:dashboard', description: '证照、应收、合同、保养与空档' },
];

type DimDef = { key: string; label: string };
type MeasureDef = { key: string; label: string; format: 'money' | 'int' | 'hours' | 'number' | 'percent'; dimensions: string[] };
type DatasetDef = { key: string; label: string; perm: string; dimensions: DimDef[]; measures: MeasureDef[] };

const DATASETS: DatasetDef[] = [
  {
    key: 'order', label: '订单经营', perm: 'report:order',
    dimensions: [
      { key: 'month', label: '月份' }, { key: 'customer', label: '客户' }, { key: 'org', label: '组织' },
      { key: 'site', label: '项目/矿区' }, { key: 'status', label: '订单状态' }, { key: 'owner', label: '业务员' },
    ],
    measures: [
      { key: 'order_count', label: '订单数', format: 'int', dimensions: ['month', 'customer', 'org', 'site', 'status', 'owner'] },
      { key: 'order_amount', label: '订单额', format: 'money', dimensions: ['month', 'customer', 'org', 'site', 'status', 'owner'] },
    ],
  },
  {
    key: 'equipment', label: '设备资产', perm: 'report:equipment',
    dimensions: [
      { key: 'category', label: '设备大类' }, { key: 'ownership', label: '设备来源' },
      { key: 'status', label: '设备状态' }, { key: 'brand', label: '品牌' }, { key: 'org', label: '组织' },
    ],
    measures: [
      { key: 'equipment_count', label: '设备数', format: 'int', dimensions: ['category', 'ownership', 'status', 'brand', 'org'] },
      { key: 'rented_count', label: '在租设备数', format: 'int', dimensions: ['category', 'ownership', 'status', 'brand', 'org'] },
      { key: 'utilization', label: '出租率', format: 'percent', dimensions: ['category', 'ownership', 'org'] },
    ],
  },
  {
    key: 'worklog', label: '工时与方量', perm: 'report:ops',
    dimensions: [
      { key: 'month', label: '月份' }, { key: 'customer', label: '客户' }, { key: 'equipment', label: '设备' },
      { key: 'category', label: '设备大类' }, { key: 'org', label: '组织' },
    ],
    measures: [
      { key: 'hours', label: '确认工时', format: 'hours', dimensions: ['month', 'customer', 'equipment', 'category', 'org'] },
      { key: 'volume', label: '方量', format: 'number', dimensions: ['month', 'customer', 'equipment', 'category', 'org'] },
    ],
  },
  {
    key: 'finance', label: '财务回款', perm: 'report:finance',
    dimensions: [
      { key: 'month', label: '月份' }, { key: 'customer', label: '客户' }, { key: 'org', label: '组织' }, { key: 'aging', label: '账龄区间' },
    ],
    measures: [
      { key: 'settle_amount', label: '结算额', format: 'money', dimensions: ['month', 'customer', 'org'] },
      { key: 'receipt_amount', label: '回款额', format: 'money', dimensions: ['month', 'customer', 'org'] },
      { key: 'open_receivable', label: '未收应收', format: 'money', dimensions: ['month', 'customer', 'org', 'aging'] },
    ],
  },
  {
    key: 'customer', label: '客户档案', perm: 'report:customer',
    dimensions: [
      { key: 'org', label: '组织' }, { key: 'status', label: '客户状态' },
    ],
    measures: [
      { key: 'customer_count', label: '客户数', format: 'int', dimensions: ['org', 'status'] },
    ],
  },
  {
    key: 'supplier', label: '供应商档案', perm: 'report:dashboard',
    dimensions: [
      { key: 'name', label: '供应商' }, { key: 'category', label: '供应商类别' },
    ],
    measures: [
      { key: 'supplier_count', label: '供应商数', format: 'int', dimensions: ['name', 'category'] },
    ],
  },
  {
    key: 'sublease', label: '转租与成本', perm: 'report:profit',
    dimensions: [
      { key: 'month', label: '月份' }, { key: 'equipment', label: '设备' }, { key: 'customer', label: '客户' },
    ],
    measures: [
      { key: 'cost_amount', label: '上游成本', format: 'money', dimensions: ['month', 'equipment', 'customer'] },
      { key: 'gross_profit', label: '毛利', format: 'money', dimensions: ['month', 'equipment', 'customer'] },
    ],
  },
];

const DEFAULT_WIDGETS = ['kpi_order_amount', 'kpi_receivable', 'kpi_utilization', 'kpi_collection_rate', 'trend', 'equipment_status', 'top_customers', 'alerts'];

function can(user: UserContext, perm: string) {
  return user.isSuper || user.perms.includes('*') || user.perms.includes(perm);
}
function isCustomer(user: UserContext) { return user.type === 'CUSTOMER'; }
function money(v: unknown) { return Number(v ?? 0).toFixed(2); }
function pct(v: unknown) { return `${(Number(v ?? 0) * 100).toFixed(1)}%`; }
function dateRange(q: { startDate?: string; endDate?: string }) {
  const end = q.endDate ? new Date(`${q.endDate}T23:59:59+08:00`) : new Date();
  const start = q.startDate ? new Date(`${q.startDate}T00:00:00+08:00`) : new Date(end.getTime() - 90 * 86400000);
  if (start > end) throw BizException.param('开始日期不能晚于结束日期');
  return { start, end };
}

@Injectable()
export class ReportCustomService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly audit: AuditService,
    private readonly fieldPerm: FieldPermissionService,
    @Inject('REPORT_SERVICE') private readonly report: ReportService,
  ) {}

  private async scoped(user: UserContext, orgId: string | undefined, opts: { ownerField?: string | null; selfAsOrg?: boolean } = {}) {
    const base = await this.scope.where(user, opts);
    if (!orgId) return base;
    if (isCustomer(user)) throw new BizException(ErrorCode.DATA_SCOPE_DENIED, '客户账号不支持组织筛选', 403);
    await this.scope.assertOrg(user, orgId);
    return { AND: [base, { org_id: BigInt(orgId) }] } as Record<string, unknown>;
  }

  private async orgOptions(user: UserContext) {
    if (isCustomer(user)) return [];
    let ids: string[] = [];
    if (user.isSuper || user.dataScopes.includes('ALL')) {
      const rows = await this.prisma.sys_org.findMany({ where: { is_deleted: 0, status: 'ENABLED' }, select: { id: true }, take: 500 });
      ids = rows.map((r) => r.id.toString());
    } else {
      ids = await this.scope.orgAndChildIds(user.orgIds);
      if (user.dataScopes.includes('CUSTOM')) ids = [...new Set([...ids, ...(await this.scope.customOrgIds(user))])];
    }
    if (!ids.length) return [];
    return this.prisma.sys_org.findMany({
      where: { id: { in: ids.map((x) => BigInt(x)) }, is_deleted: 0 },
      select: { id: true, name: true, level: true },
      orderBy: [{ level: 'asc' }, { sort: 'asc' }],
    }).then((rows) => rows.map((r) => ({ id: r.id.toString(), name: r.name, level: r.level })));
  }

  private async visibleOrgIds(user: UserContext): Promise<bigint[]> {
    const orgs = await this.orgOptions(user);
    return orgs.map((o) => BigInt(o.id));
  }

  private async chartRows(user: UserContext) {
    const own = { owner_user_id: BigInt(user.userId) };
    const orgIds = await this.visibleOrgIds(user);
    const where: Prisma.rpt_chartWhereInput = user.isSuper
      ? { is_deleted: 0 }
      : {
          is_deleted: 0,
          OR: [
            own,
            ...(orgIds.length ? [{ visibility: 'ORG' as const, org_id: { in: orgIds } }] : []),
            { visibility: 'GLOBAL' as const },
          ],
        };
    return this.prisma.rpt_chart.findMany({ where, orderBy: { id: 'desc' }, take: 100 });
  }

  async catalog(user: UserContext) {
    if (isCustomer(user)) {
      return { widgets: [], datasets: [], charts: [], defaultWidgets: [], orgs: [], canManageCharts: false, canManageDashboards: false };
    }
    const widgets = WIDGETS.filter((w) => can(user, w.perm)).map((w) => ({
      key: w.key, title: w.title, category: w.category, render: w.render, span: w.span ?? 1, description: w.description ?? '',
    }));
    const allowed = new Set(widgets.map((w) => w.key));
    const datasets = DATASETS.filter((d) => can(user, d.perm)).map((d) => ({
      key: d.key, label: d.label,
      dimensions: d.dimensions,
      measures: d.measures.filter((m) => m.dimensions.some((x) => d.dimensions.some((dd) => dd.key === x))),
    }));
    const charts = (await this.chartRows(user))
      .filter((c) => {
        const d = DATASETS.find((x) => x.key === c.dataset);
        return !!d && can(user, d.perm);
      })
      .map((c) => this.chartMeta(c));
    return {
      widgets,
      datasets,
      charts,
      defaultWidgets: DEFAULT_WIDGETS.filter((k) => allowed.has(k)),
      orgs: await this.orgOptions(user),
      canManageCharts: can(user, 'report:chart:manage'),
      canManageDashboards: can(user, 'report:dashboard:manage'),
    };
  }

  async data(user: UserContext, q: { widgets?: string; startDate?: string; endDate?: string; orgId?: string }) {
    const catalog = await this.catalog(user);
    if (!catalog.widgets.length) throw new BizException(ErrorCode.NO_PERMISSION, '无权查看经营报表', 403);
    const allowed = new Set(catalog.widgets.map((w) => w.key));
    const requested = (q.widgets ? q.widgets.split(',') : catalog.defaultWidgets).map((x) => x.trim()).filter(Boolean);
    if (!requested.length) throw BizException.param('至少选择一个报表组件');
    const denied = requested.filter((k) => !allowed.has(k));
    if (denied.length) throw new BizException(ErrorCode.NO_PERMISSION, `无权限查看报表组件：${denied.join(', ')}`, 403);
    const ov = await this.report.overview({ startDate: q.startDate, endDate: q.endDate, orgId: q.orgId }, user);
    const alerts = requested.includes('alerts') ? await this.report.alerts(user, q.orgId) : null;
    return {
      period: ov.period,
      orgId: q.orgId ?? null,
      widgets: requested.map((key) => this.render(key, ov, alerts, user)).filter(Boolean),
    };
  }

  /**
   * 报表导出（BUILD-11 第 9 条）：复用同一套权限白名单与字段级裁剪，
   * 导出动作记录权限、范围、筛选条件与时间；敏感字段在查询阶段已按权限裁剪。
   */
  /** 表格组件 → 字段权限资源（RT-WP03：导出产物同样受第三层字段裁剪约束） */
  private static readonly WIDGET_RESOURCE: Record<string, string> = {
    addons: 'addon',
    org_performance: 'order',
    top_customers: 'customer',
  };

  private async applyExportFieldPolicy(user: UserContext, widgets: Array<Record<string, any>>) {
    for (const widget of widgets) {
      const resource = ReportCustomService.WIDGET_RESOURCE[widget.key];
      const rows = widget.payload?.rows;
      if (resource && Array.isArray(rows) && rows.length) {
        widget.payload.rows = await this.fieldPerm.filterDownloadable(user, resource, rows);
      }
    }
  }

  async exportData(user: UserContext, q: { widgets?: string; startDate?: string; endDate?: string; orgId?: string }) {
    const payload = await this.data(user, q);
    await this.applyExportFieldPolicy(user, payload.widgets ?? []);
    await this.audit.log({
      module: 'report',
      action: 'report.export',
      targetType: 'report_dataset',
      after: {
        widgets: payload.widgets.map((w: any) => w.key),
        startDate: q.startDate ?? null,
        endDate: q.endDate ?? null,
        orgId: q.orgId ?? null,
      },
      operator: user,
    });
    return { ...payload, exportedAt: new Date().toISOString(), format: 'json' };
  }

  private render(key: string, ov: any, alerts: any, user: UserContext): any {
    const def = WIDGETS.find((w) => w.key === key);
    if (!def) return null;
    const base = { key, title: def.title, category: def.category, render: def.render, span: def.span ?? 1, caliber: def.description ?? '' };
    const k = ov.kpi ?? {};
    if (key === 'kpi_order_amount') return { ...base, payload: { value: money(k.periodOrderAmount), unit: '元', delta: `${k.periodOrderCount ?? 0} 单 · 执行中 ${k.executingOrders ?? 0} 单` } };
    if (key === 'kpi_receivable') return { ...base, payload: { value: money(k.openReceivable), unit: '元', delta: `逾期 ${money(k.overdueAmount)} · ${k.overdueCount ?? 0} 单`, tone: 'danger' } };
    if (key === 'kpi_utilization') return { ...base, payload: { value: pct(k.equipmentUtilization), unit: '', delta: `在租 ${k.rentingEquipment ?? 0} · 闲置 ${k.idleEquipment ?? 0}` } };
    if (key === 'kpi_collection_rate') return { ...base, payload: { value: pct(k.collectionRate), unit: '', delta: `回款 ${money(k.periodReceiptAmount)} 元` } };
    if (key === 'kpi_settlement') return { ...base, payload: { value: money(k.periodSettlementAmount), unit: '元', delta: `本期结算完成` } };
    if (key === 'kpi_customer') return { ...base, payload: { value: String(k.customerTotal ?? 0), unit: '家', delta: `本期新增 ${k.newCustomers ?? 0} 家` } };
    if (key === 'kpi_equipment') return { ...base, payload: { value: String(k.equipmentTotal ?? 0), unit: '台', delta: `在租 ${k.rentingEquipment ?? 0} · 闲置 ${k.idleEquipment ?? 0}` } };
    if (key === 'kpi_hours') return { ...base, payload: { value: String(k.totalHours ?? 0), unit: 'h', delta: `方量 ${k.totalVolume ?? 0}` } };
    if (key === 'trend') {
      const series: any[] = [{ name: '订单额', type: 'bar', data: (ov.monthly ?? []).map((x: any) => Number(x.orderAmount)) }];
      if (can(user, 'report:finance')) {
        series.push({ name: '结算额', type: 'bar', data: (ov.monthly ?? []).map((x: any) => Number(x.settleAmount)) });
        series.push({ name: '回款额', type: 'line', data: (ov.monthly ?? []).map((x: any) => Number(x.receiptAmount)) });
      }
      if (can(user, 'report:ops')) series.push({ name: '工时', type: 'line', yAxisIndex: 1, data: (ov.monthly ?? []).map((x: any) => Number(x.hours)) });
      return { ...base, payload: { x: (ov.monthly ?? []).map((x: any) => x.month.slice(2)), series } };
    }
    if (key === 'equipment_status') return { ...base, payload: { items: (ov.equipmentStatus ?? []).map((x: any) => ({ name: x.status, value: x.count })), unit: '台设备' } };
    if (key === 'order_status') return { ...base, payload: { items: (ov.orderStatus ?? []).map((x: any) => ({ name: x.status, value: x.count })), unit: '单' } };
    if (key === 'ownership') return { ...base, payload: { items: (ov.ownership ?? []).map((x: any) => ({ name: x.name, value: x.value })), unit: '台' } };
    if (key === 'category') return { ...base, payload: { items: (ov.category ?? []).map((x: any) => ({ name: x.name, value: x.value })) } };
    if (key === 'top_customers') return { ...base, payload: { columns: [{ key: 'name', label: '客户' }, { key: 'amount', label: '订单额', format: 'money' }], rows: ov.topCustomers ?? [] } };
    if (key === 'org_performance') return { ...base, payload: { columns: [{ key: 'name', label: '组织' }, { key: 'orderAmount', label: '订单额', format: 'money' }, { key: 'customerCount', label: '客户', format: 'int' }, { key: 'equipmentCount', label: '设备', format: 'int' }, { key: 'utilization', label: '出租率', format: 'percent' }], rows: ov.orgPerformance ?? [] } };
    if (key === 'aging') return { ...base, payload: { items: (ov.aging ?? []).map((x: any) => ({ name: x.bucket, value: Number(x.amount) })) } };
    if (key === 'addons') return { ...base, payload: { columns: [{ key: 'type', label: '服务项' }, { key: 'amount', label: '收入', format: 'money' }, { key: 'cost', label: '成本', format: 'money' }, { key: 'gross', label: '毛利', format: 'money' }], rows: ov.addons ?? [] } };
    if (key === 'alerts') {
      const groups = alerts ? [
        { key: 'certs', label: '证照到期', items: alerts.certs ?? [] },
        ...(can(user, 'report:finance') ? [{ key: 'receivables', label: '应收逾期', items: alerts.receivables ?? [] }] : []),
        { key: 'contracts', label: '合同到期', items: alerts.contracts ?? [] },
        { key: 'maintenance', label: '保养到期', items: alerts.maintenance ?? [] },
        { key: 'idle', label: '设备空档', items: alerts.idle ?? [] },
      ] : [];
      return { ...base, payload: { groups } };
    }
    return null;
  }

  async dashboards(user: UserContext) {
    const orgIds = await this.visibleOrgIds(user);
    const where: Prisma.rpt_dashboardWhereInput = user.isSuper
      ? { is_deleted: 0 }
      : {
          is_deleted: 0,
          OR: [
            { owner_user_id: BigInt(user.userId) },
            ...(orgIds.length ? [{ visibility: 'ORG' as const, org_id: { in: orgIds } }] : []),
            { visibility: 'GLOBAL' as const },
          ],
        };
    const rows = await this.prisma.rpt_dashboard.findMany({ where, orderBy: [{ is_default: 'desc' }, { id: 'desc' }], take: 50 });
    return rows.map((r) => this.dashboardMeta(r));
  }

  async saveDashboard(user: UserContext, body: Record<string, any>, id?: string) {
    const name = String(body.name ?? '').trim();
    if (!name || name.length > 100) throw BizException.param('看板名称不能为空且不超过 100 字');
    const layout = Array.isArray(body.layout) ? body.layout : [];
    if (!layout.length || layout.length > 24) throw BizException.param('看板组件数量需在 1-24 之间');
    const catalog = await this.catalog(user);
    const allowed = new Set(catalog.widgets.map((w) => w.key));
    const clean = layout.map((x: any) => {
      const key = String(x?.key ?? '');
      if (!allowed.has(key) && !key.startsWith('custom:')) throw new BizException(ErrorCode.NO_PERMISSION, `无权限使用组件：${key}`, 403);
      if (key.startsWith('custom:')) {
        const cid = key.slice(7);
        if (!catalog.charts.some((c) => c.id === cid)) throw new BizException(ErrorCode.NO_PERMISSION, '自定义图表不存在或无权访问', 403);
      }
      return { key, span: Math.min(2, Math.max(1, Number(x?.span ?? 1))) };
    });
    const visibility = ['PRIVATE', 'ORG', 'GLOBAL'].includes(body.visibility) ? body.visibility : 'PRIVATE';
    if (visibility !== 'PRIVATE' && !can(user, 'report:dashboard:manage')) throw new BizException(ErrorCode.NO_PERMISSION, '无看板共享权限', 403);
    if (visibility === 'GLOBAL' && !user.isSuper) throw new BizException(ErrorCode.NO_PERMISSION, '仅超级管理员可发布全局看板', 403);
    const isDefault = body.isDefault ? 1 : 0;
    const payload = { name, layout: clean as Prisma.InputJsonValue, visibility, is_default: isDefault, org_id: user.primaryOrgId ? BigInt(user.primaryOrgId) : null };
    let row: any;
    if (id) {
      const before = await this.prisma.rpt_dashboard.findFirst({ where: { id: BigInt(id), is_deleted: 0 } });
      if (!before) throw BizException.notFound('看板不存在');
      await this.assertDashboard(user, before);
      row = await this.prisma.rpt_dashboard.update({ where: { id: before.id }, data: { ...payload, updated_at: new Date() } });
      await this.audit.log({ module: 'report', action: 'dashboard.update', targetType: 'rpt_dashboard', targetId: id, before, after: row, operator: user });
    } else {
      row = await this.prisma.rpt_dashboard.create({ data: { ...payload, owner_user_id: BigInt(user.userId), created_by: BigInt(user.userId) } });
      await this.audit.log({ module: 'report', action: 'dashboard.create', targetType: 'rpt_dashboard', targetId: row.id, after: row, operator: user });
    }
    if (isDefault) {
      await this.prisma.rpt_dashboard.updateMany({
        where: { id: { not: row.id }, owner_user_id: row.owner_user_id, is_deleted: 0 },
        data: { is_default: 0 },
      });
    }
    return this.dashboardMeta(row);
  }

  async removeDashboard(user: UserContext, id: string) {
    const row = await this.prisma.rpt_dashboard.findFirst({ where: { id: BigInt(id), is_deleted: 0 } });
    if (!row) throw BizException.notFound('看板不存在');
    await this.assertDashboard(user, row);
    await this.prisma.rpt_dashboard.update({ where: { id: row.id }, data: { is_deleted: 1 } });
    await this.audit.log({ module: 'report', action: 'dashboard.delete', targetType: 'rpt_dashboard', targetId: id, before: row, operator: user });
    return { id, deleted: true };
  }

  private async assertDashboard(user: UserContext, row: any) {
    if (user.isSuper || row.owner_user_id?.toString() === user.userId) return;
    if (row.visibility === 'GLOBAL' && can(user, 'report:dashboard:manage')) return;
    if (row.visibility === 'ORG' && can(user, 'report:dashboard:manage')) {
      const ids = await this.visibleOrgIds(user);
      if (ids.some((id) => id.toString() === row.org_id?.toString())) return;
    }
    throw new BizException(ErrorCode.NO_PERMISSION, '无权修改该看板', 403);
  }

  private dashboardMeta(r: any) {
    return { id: r.id.toString(), name: r.name, layout: r.layout, visibility: r.visibility, isDefault: r.is_default === 1, ownerUserId: r.owner_user_id?.toString() ?? null, orgId: r.org_id?.toString() ?? null, updatedAt: r.updated_at };
  }

  async saveChart(user: UserContext, body: Record<string, any>, id?: string) {
    if (!can(user, 'report:chart:manage')) throw new BizException(ErrorCode.NO_PERMISSION, '无自定义图表权限', 403);
    const name = String(body.name ?? '').trim();
    if (!name || name.length > 100) throw BizException.param('图表名称不能为空且不超过 100 字');
    const dataset = DATASETS.find((d) => d.key === body.dataset);
    if (!dataset || !can(user, dataset.perm)) throw new BizException(ErrorCode.NO_PERMISSION, '无该数据集权限', 403);
    const measure = dataset.measures.find((m) => m.key === body.measure);
    const dimension = dataset.dimensions.find((d) => d.key === body.dimension);
    if (!measure || !dimension || !measure.dimensions.includes(dimension.key)) throw BizException.param('维度与度量不匹配');
    const chartType = ['bar', 'line', 'pie', 'table'].includes(body.chartType) ? body.chartType : 'bar';
    const topN = Math.min(50, Math.max(3, Number(body.topN ?? 10)));
    const visibility = ['PRIVATE', 'ORG', 'GLOBAL'].includes(body.visibility) ? body.visibility : 'PRIVATE';
    if (visibility !== 'PRIVATE' && !can(user, 'report:dashboard:manage')) throw new BizException(ErrorCode.NO_PERMISSION, '无图表共享权限', 403);
    if (visibility === 'GLOBAL' && !user.isSuper) throw new BizException(ErrorCode.NO_PERMISSION, '仅超级管理员可发布全局图表', 403);
    const payload = {
      name, description: String(body.description ?? '').slice(0, 500), dataset: dataset.key, chart_type: chartType,
      dimension: dimension.key, measure: measure.key, filters: (body.filters ?? {}) as Prisma.InputJsonValue,
      top_n: topN, visibility, org_id: user.primaryOrgId ? BigInt(user.primaryOrgId) : null,
    };
    let row: any;
    if (id) {
      const before = await this.prisma.rpt_chart.findFirst({ where: { id: BigInt(id), is_deleted: 0 } });
      if (!before) throw BizException.notFound('图表不存在');
      await this.assertChart(user, before);
      row = await this.prisma.rpt_chart.update({ where: { id: before.id }, data: { ...payload, updated_at: new Date() } });
      await this.audit.log({ module: 'report', action: 'chart.update', targetType: 'rpt_chart', targetId: id, before, after: row, operator: user });
    } else {
      row = await this.prisma.rpt_chart.create({ data: { ...payload, owner_user_id: BigInt(user.userId), created_by: BigInt(user.userId) } });
      await this.audit.log({ module: 'report', action: 'chart.create', targetType: 'rpt_chart', targetId: row.id, after: row, operator: user });
    }
    return this.chartMeta(row);
  }

  async removeChart(user: UserContext, id: string) {
    const row = await this.prisma.rpt_chart.findFirst({ where: { id: BigInt(id), is_deleted: 0 } });
    if (!row) throw BizException.notFound('图表不存在');
    await this.assertChart(user, row);
    await this.prisma.rpt_chart.update({ where: { id: row.id }, data: { is_deleted: 1 } });
    await this.audit.log({ module: 'report', action: 'chart.delete', targetType: 'rpt_chart', targetId: id, before: row, operator: user });
    return { id, deleted: true };
  }

  private async assertChart(user: UserContext, row: any) {
    if (user.isSuper || row.owner_user_id?.toString() === user.userId) return;
    if (row.visibility === 'GLOBAL' && can(user, 'report:dashboard:manage')) return;
    if (row.visibility === 'ORG' && can(user, 'report:dashboard:manage')) {
      const ids = await this.visibleOrgIds(user);
      if (ids.some((id) => id.toString() === row.org_id?.toString())) return;
    }
    throw new BizException(ErrorCode.NO_PERMISSION, '无权修改该图表', 403);
  }

  private chartMeta(c: any) {
    return { id: c.id.toString(), name: c.name, description: c.description, dataset: c.dataset, chartType: c.chart_type, dimension: c.dimension, measure: c.measure, filters: c.filters, topN: c.top_n, visibility: c.visibility, ownerUserId: c.owner_user_id?.toString() ?? null, orgId: c.org_id?.toString() ?? null };
  }

  async chartData(user: UserContext, id: string, q: { startDate?: string; endDate?: string; orgId?: string }) {
    if (isCustomer(user)) throw new BizException(ErrorCode.NO_PERMISSION, '客户账号不支持自定义图表', 403);
    const c = await this.prisma.rpt_chart.findFirst({ where: { id: BigInt(id), is_deleted: 0 } });
    if (!c) throw BizException.notFound('图表不存在');
    let visible = user.isSuper || c.owner_user_id?.toString() === user.userId || c.visibility === 'GLOBAL';
    if (!visible && c.visibility === 'ORG') {
      const ids = await this.visibleOrgIds(user);
      visible = ids.some((id) => id.toString() === c.org_id?.toString());
    }
    if (!visible) throw new BizException(ErrorCode.NO_PERMISSION, '无权查看该图表', 403);
    return this.queryChart(user, { dataset: c.dataset, dimension: c.dimension, measure: c.measure, chartType: c.chart_type, filters: c.filters, topN: c.top_n }, q);
  }

  async queryChart(user: UserContext, spec: Record<string, any>, q: { startDate?: string; endDate?: string; orgId?: string }) {
    if (isCustomer(user)) throw new BizException(ErrorCode.NO_PERMISSION, '客户账号不支持自定义图表', 403);
    const dataset = DATASETS.find((d) => d.key === spec.dataset);
    if (!dataset || !can(user, dataset.perm)) throw new BizException(ErrorCode.NO_PERMISSION, '无该数据集权限', 403);
    const measure = dataset.measures.find((m) => m.key === spec.measure);
    const dimension = dataset.dimensions.find((d) => d.key === spec.dimension);
    if (!measure || !dimension || !measure.dimensions.includes(dimension.key)) throw BizException.param('维度与度量不匹配');
    const { start, end } = dateRange(q);
    const filters = (spec.filters ?? {}) as Record<string, any>;
    const grouped = await this.groupDataset(user, dataset.key, dimension.key, measure.key, start, end, q.orgId, filters);
    const topN = Math.min(50, Math.max(3, Number(spec.topN ?? 10)));
    const items = [...grouped.entries()]
      .map(([name, value]) => ({ name, value: Number(value.toFixed(4)) }))
      .sort((a, b) => b.value - a.value)
      .slice(0, topN);
    const chartType = ['bar', 'line', 'pie', 'table'].includes(spec.chartType) ? spec.chartType : 'bar';
    return {
      name: spec.name ?? `${dimension.label} · ${measure.label}`,
      dataset: dataset.key, chartType, dimension: dimension.key, measure: measure.key,
      dimensionLabel: dimension.label, measureLabel: measure.label, format: measure.format,
      items: chartType === 'line' ? [...items].sort((a, b) => a.name.localeCompare(b.name)) : items,
      x: chartType === 'line' ? [...items].sort((a, b) => a.name.localeCompare(b.name)).map((x) => x.name) : undefined,
      series: chartType === 'line' ? [{ name: measure.label, data: [...items].sort((a, b) => a.name.localeCompare(b.name)).map((x) => x.value) }] : undefined,
      period: { startDate: ymdCst(start), endDate: ymdCst(end) },
    };
  }

  private async groupDataset(user: UserContext, dataset: string, dimension: string, measure: string, start: Date, end: Date, orgId: string | undefined, filters: Record<string, any>) {
    const out = new Map<string, number>();
    const add = (k: string, v: number) => out.set(k, (out.get(k) ?? 0) + v);
    if (dataset === 'order') {
      const scope = await this.scoped(user, orgId, {});
      const where: any = { is_deleted: 0, created_at: { gte: start, lte: end }, ...scope };
      if (filters.status) where.status = String(filters.status);
      const rows = await this.prisma.so_order.findMany({ where, select: { id: true, code: true, customer_id: true, org_id: true, site_id: true, status: true, total_amount: true, created_at: true, owner_user_id: true } });
      const [customers, orgs, sites, users] = await Promise.all([
        this.prisma.crm_customer.findMany({ where: { id: { in: rows.map((r) => r.customer_id) } }, select: { id: true, name: true } }),
        this.prisma.sys_org.findMany({ where: { id: { in: rows.map((r) => r.org_id) } }, select: { id: true, name: true } }),
        this.prisma.biz_site.findMany({ where: { id: { in: rows.map((r) => r.site_id).filter((x): x is bigint => !!x) } }, select: { id: true, name: true } }),
        this.prisma.sys_user.findMany({ where: { id: { in: rows.map((r) => r.owner_user_id).filter((x): x is bigint => !!x) } }, select: { id: true, name: true } }),
      ]);
      const label = (r: any) => {
        if (dimension === 'month') return r.created_at.toISOString().slice(0, 7);
        if (dimension === 'customer') return customers.find((x) => x.id === r.customer_id)?.name ?? '未命名客户';
        if (dimension === 'org') return orgs.find((x) => x.id === r.org_id)?.name ?? '未命名组织';
        if (dimension === 'site') return sites.find((x) => x.id === r.site_id)?.name ?? '未指定项目';
        if (dimension === 'owner') return users.find((x) => x.id === r.owner_user_id)?.name ?? '未分配';
        return r.status;
      };
      for (const r of rows) add(label(r), measure === 'order_count' ? 1 : Number(r.total_amount));
      return out;
    }
    if (dataset === 'equipment') {
      const scope = await this.scoped(user, orgId, { ownerField: null, selfAsOrg: true });
      const where: any = { is_deleted: 0, ...scope };
      if (filters.category) where.category = String(filters.category);
      if (filters.ownership) where.ownership_type = String(filters.ownership);
      const rows = await this.prisma.eq_equipment.findMany({ where, select: { id: true, category: true, ownership_type: true, status: true, brand: true, org_id: true } });
      const orgs = await this.prisma.sys_org.findMany({ where: { id: { in: rows.map((r) => r.org_id) } }, select: { id: true, name: true } });
      // 保管权口径：以有效占用行归集在租设备，不以设备档案状态码单独判定
      const occupationRows = await this.prisma.so_order_equipment.findMany({
        where: { is_deleted: 0, active_flag: 1, status: { in: [...CUSTODY_OCCUPY_ROW_STATUS] } },
        select: { equipment_id: true },
      });
      const occupiedEquipIds = new Set(occupationRows.map((x) => x.equipment_id.toString()));
      const totals = new Map<string, { total: number; rented: number }>();
      for (const r of rows) {
        const k = dimension === 'category' ? r.category : dimension === 'ownership' ? r.ownership_type : dimension === 'status' ? r.status : dimension === 'brand' ? (r.brand ?? '未填品牌') : (orgs.find((x) => x.id === r.org_id)?.name ?? '未命名组织');
        const t = totals.get(k) ?? { total: 0, rented: 0 };
        if (eligibleForUtilization(r.status)) t.total += 1;
        if (occupiedEquipIds.has(r.id.toString())) t.rented += 1;
        totals.set(k, t);
      }
      for (const [k, t] of totals) add(k, measure === 'equipment_count' ? t.total : measure === 'rented_count' ? t.rented : (t.total ? (t.rented / t.total) * 100 : 0));
      return out;
    }
    if (dataset === 'worklog') {
      const scope = await this.scoped(user, orgId, { ownerField: null, selfAsOrg: true });
      const rows = await this.prisma.ex_worklog.findMany({ where: { is_deleted: 0, status: 'CONFIRMED', biz_date: { gte: start, lte: end }, ...scope }, select: { order_id: true, order_equipment_id: true, biz_date: true, hours: true, volume: true, org_id: true } });
      const links = await this.prisma.so_order_equipment.findMany({ where: { id: { in: rows.map((r) => r.order_equipment_id) } }, select: { id: true, equipment_id: true } });
      const equipmentIds = [...new Set(links.map((l) => l.equipment_id))];
      const equipments = equipmentIds.length ? await this.prisma.eq_equipment.findMany({ where: { id: { in: equipmentIds } }, select: { id: true, name: true, code: true, category: true } }) : [];
      const orders = await this.prisma.so_order.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.order_id))] } }, select: { id: true, customer_id: true } });
      const customers = await this.prisma.crm_customer.findMany({ where: { id: { in: orders.map((o) => o.customer_id) } }, select: { id: true, name: true } });
      const orgs = await this.prisma.sys_org.findMany({ where: { id: { in: rows.map((r) => r.org_id) } }, select: { id: true, name: true } });
      for (const r of rows) {
        const link = links.find((l) => l.id === r.order_equipment_id);
        const eq = equipments.find((e) => e.id === link?.equipment_id);
        const order = orders.find((o) => o.id === r.order_id);
        const k = dimension === 'month' ? r.biz_date.toISOString().slice(0, 7)
          : dimension === 'customer' ? (customers.find((c) => c.id === order?.customer_id)?.name ?? '未命名客户')
          : dimension === 'equipment' ? (eq ? `${eq.name} ${eq.code}` : '未关联设备')
          : dimension === 'category' ? (eq?.category ?? '未分类')
          : (orgs.find((o) => o.id === r.org_id)?.name ?? '未命名组织');
        add(k, measure === 'hours' ? Number(r.hours) : Number(r.volume));
      }
      return out;
    }
    if (dataset === 'customer') {
      const scope = await this.scoped(user, orgId, {});
      const rows = await this.prisma.crm_customer.findMany({ where: { is_deleted: 0, ...scope }, select: { id: true, status: true, org_id: true } });
      const orgs = await this.prisma.sys_org.findMany({ where: { id: { in: rows.map((r) => r.org_id) } }, select: { id: true, name: true } });
      for (const r of rows) {
        const k = dimension === 'org' ? (orgs.find((o) => o.id === r.org_id)?.name ?? '未命名组织') : r.status;
        add(k, 1);
      }
      return out;
    }
    if (dataset === 'supplier') {
      const rows = await this.prisma.biz_supplier.findMany({ where: { is_deleted: 0 }, select: { id: true, name: true, type: true } });
      for (const r of rows) add(dimension === 'category' ? r.type : r.name, 1);
      return out;
    }
    if (dataset === 'sublease') {
      // D-012 双口径：默认净额法（NET）算毛利，全额法（GROSS）只用于营业额列报；
      // 上游合同缺供应商/设备/应付任一项 → costComplete=false，只出收入不出毛利（成本不完整）。
      const method = (process.env.SUBLEASE_METHOD ?? 'NET').trim().toUpperCase();
      const scopeUp = await this.scoped(user, orgId, { ownerField: null, selfAsOrg: true });
      const ups = await this.prisma.ct_upstream_contract.findMany({
        where: { is_deleted: 0, ...scopeUp },
        select: { id: true, equipment_id: true, supplier_id: true, payable_amount: true, org_id: true, start_date: true },
      });
      const equipmentIds = [...new Set(ups.map((u) => u.equipment_id).filter((x): x is bigint => !!x))];
      const activeLinks = equipmentIds.length
        ? await this.prisma.so_order_equipment.findMany({
            where: { equipment_id: { in: equipmentIds }, is_deleted: 0, active_flag: 1 },
            select: { equipment_id: true, order_id: true },
          })
        : [];
      const orderIds = [...new Set(activeLinks.map((l) => l.order_id))];
      const orders = orderIds.length
        ? await this.prisma.so_order.findMany({ where: { id: { in: orderIds } }, select: { id: true, total_amount: true, customer_id: true } })
        : [];
      const customers = await this.prisma.crm_customer.findMany({
        where: { id: { in: [...new Set(orders.map((o) => o.customer_id).filter((x): x is bigint => !!x))] } },
        select: { id: true, name: true },
      });
      const orgs = await this.prisma.sys_org.findMany({ where: { id: { in: ups.map((u) => u.org_id) } }, select: { id: true, name: true } });
      const eqMap = new Map(activeLinks.map((l) => [l.equipment_id.toString(), l]));
      for (const u of ups) {
        const costComplete = !!u.supplier_id && !!u.equipment_id && Number(u.payable_amount) > 0;
        const link = u.equipment_id ? eqMap.get(u.equipment_id.toString()) : undefined;
        const order = link ? orders.find((o) => o.id === link.order_id) : undefined;
        const revenue = order ? Number(order.total_amount) : 0;
        const profit = computeSubleaseProfit({ revenue, upstreamCost: u.payable_amount, costComplete, method });
        const k = dimension === 'month' ? (u.start_date ? u.start_date.toISOString().slice(0, 7) : '未建档')
          : dimension === 'customer' ? (order ? (customers.find((c) => c.id === order.customer_id)?.name ?? '未关联客户') : '未关联客户')
          : dimension === 'equipment' ? `上游合同 ${u.id.toString()}`
          : (orgs.find((o) => o.id === u.org_id)?.name ?? '未命名组织');
        if (measure === 'cost_amount') add(k, Number(u.payable_amount));
        if (measure === 'gross_profit') add(k, profit.grossProfit ? Number(profit.grossProfit) : 0);
      }
      return out;
    }
    // finance
    if (measure === 'settle_amount') {
      const scope = await this.scoped(user, orgId, { ownerField: null, selfAsOrg: true });
      const rows = await this.prisma.st_settlement.findMany({ where: { is_deleted: 0, status: 'CONFIRMED', period_end: { gte: start, lte: end }, ...scope }, select: { order_id: true, period_end: true, total_amount: true, org_id: true } });
      const orders = await this.prisma.so_order.findMany({ where: { id: { in: rows.map((r) => r.order_id) } }, select: { id: true, customer_id: true } });
      const customers = await this.prisma.crm_customer.findMany({ where: { id: { in: orders.map((o) => o.customer_id) } }, select: { id: true, name: true } });
      const orgs = await this.prisma.sys_org.findMany({ where: { id: { in: rows.map((r) => r.org_id) } }, select: { id: true, name: true } });
      for (const r of rows) {
        const k = dimension === 'month' ? r.period_end.toISOString().slice(0, 7)
          : dimension === 'customer' ? (customers.find((c) => c.id === orders.find((o) => o.id === r.order_id)?.customer_id)?.name ?? '未命名客户')
          : (orgs.find((o) => o.id === r.org_id)?.name ?? '未命名组织');
        add(k, Number(r.total_amount));
      }
      return out;
    }
    if (measure === 'receipt_amount') {
      const scope = await this.scoped(user, orgId, { ownerField: null, selfAsOrg: true });
      const rows = await this.prisma.st_receipt.findMany({ where: { is_deleted: 0, pay_at: { gte: start, lte: end }, ...scope }, select: { customer_id: true, pay_at: true, amount: true, org_id: true } });
      const customers = await this.prisma.crm_customer.findMany({ where: { id: { in: rows.map((r) => r.customer_id) } }, select: { id: true, name: true } });
      const orgs = await this.prisma.sys_org.findMany({ where: { id: { in: rows.map((r) => r.org_id) } }, select: { id: true, name: true } });
      for (const r of rows) {
        const k = dimension === 'month' ? r.pay_at.toISOString().slice(0, 7)
          : dimension === 'customer' ? (customers.find((c) => c.id === r.customer_id)?.name ?? '未命名客户')
          : (orgs.find((o) => o.id === r.org_id)?.name ?? '未命名组织');
        add(k, Number(r.amount));
      }
      return out;
    }
    const scope = await this.scoped(user, orgId, { ownerField: null, selfAsOrg: true });
    const rows = await this.prisma.st_receivable.findMany({ where: { is_deleted: 0, status: { notIn: ['WRITTEN_OFF', 'VOID', 'PAID'] }, ...scope }, select: { customer_id: true, due_date: true, amount: true, received_amount: true, org_id: true } });
    const customers = await this.prisma.crm_customer.findMany({ where: { id: { in: rows.map((r) => r.customer_id) } }, select: { id: true, name: true } });
    const orgs = await this.prisma.sys_org.findMany({ where: { id: { in: rows.map((r) => r.org_id) } }, select: { id: true, name: true } });
    for (const r of rows) {
      const k = dimension === 'aging' ? this.agingBucket(r.due_date)
        : dimension === 'month' ? (r.due_date ? r.due_date.toISOString().slice(0, 7) : '未设账期')
        : dimension === 'customer' ? (customers.find((c) => c.id === r.customer_id)?.name ?? '未命名客户')
        : (orgs.find((o) => o.id === r.org_id)?.name ?? '未命名组织');
      add(k, Math.max(0, Number(r.amount) - Number(r.received_amount)));
    }
    return out;
  }

  private agingBucket(due: Date | null) {
    if (!due) return '未设账期';
    const days = Math.floor((Date.now() - due.getTime()) / 86400000);
    if (days <= 0) return '未到期';
    if (days <= 30) return '逾期0-30天';
    if (days <= 60) return '逾期31-60天';
    if (days <= 90) return '逾期61-90天';
    return '逾期90天以上';
  }

  // ---------------- RT-WP07 交叉表 / 下钻 / XLSX 导出 ----------------

  private datasetResource(dataset: string): string | null {
    switch (dataset) {
      case 'order': return 'order';
      case 'equipment': return 'equipment';
      case 'supplier': return 'supplier';
      case 'sublease': return 'upstream_contract';
      case 'finance': return 'settlement';
      default: return null;
    }
  }

  private validateSpec(user: UserContext, spec: Record<string, any>) {
    const dataset = DATASETS.find((d) => d.key === spec.dataset);
    if (!dataset || !can(user, dataset.perm)) throw new BizException(ErrorCode.NO_PERMISSION, '无该数据集权限', 403);
    const measure = dataset.measures.find((m) => m.key === spec.measure);
    if (!measure) throw BizException.param('度量不存在');
    const rowDim = dataset.dimensions.find((d) => d.key === spec.rowDim);
    const colDim = dataset.dimensions.find((d) => d.key === spec.colDim);
    if (!rowDim || !colDim || rowDim.key === colDim.key) throw BizException.param('行/列维度必须存在且不相同');
    if (!measure.dimensions.includes(rowDim.key) || !measure.dimensions.includes(colDim.key)) throw BizException.param('维度与度量不匹配');
    return { dataset, measure, rowDim, colDim };
  }

  /** 记录级采集：返回每条记录的维度标签、度量值与下钻明细（继承同一数据范围与字段裁剪）。 */
  private async collectRecords(
    user: UserContext, dataset: string, measure: string,
    start: Date, end: Date, orgId: string | undefined, filters: Record<string, any>,
  ): Promise<Array<{ dims: Record<string, string>; value: number; detail: Record<string, unknown> }>> {
    const records: Array<{ dims: Record<string, string>; value: number; detail: Record<string, unknown> }> = [];

    if (dataset === 'order') {
      const scope = await this.scoped(user, orgId, {});
      const where: any = { is_deleted: 0, created_at: { gte: start, lte: end }, ...scope };
      if (filters.status) where.status = String(filters.status);
      const rows = await this.prisma.so_order.findMany({ where, select: { id: true, code: true, customer_id: true, org_id: true, site_id: true, status: true, total_amount: true, created_at: true, owner_user_id: true } });
      const [customers, orgs, sites, users] = await Promise.all([
        this.prisma.crm_customer.findMany({ where: { id: { in: rows.map((r) => r.customer_id) } }, select: { id: true, name: true } }),
        this.prisma.sys_org.findMany({ where: { id: { in: rows.map((r) => r.org_id) } }, select: { id: true, name: true } }),
        this.prisma.biz_site.findMany({ where: { id: { in: rows.map((r) => r.site_id).filter((x): x is bigint => !!x) } }, select: { id: true, name: true } }),
        this.prisma.sys_user.findMany({ where: { id: { in: rows.map((r) => r.owner_user_id).filter((x): x is bigint => !!x) } }, select: { id: true, name: true } }),
      ]);
      for (const r of rows) {
        const dims = {
          month: r.created_at.toISOString().slice(0, 7),
          customer: customers.find((x) => x.id === r.customer_id)?.name ?? '未命名客户',
          org: orgs.find((x) => x.id === r.org_id)?.name ?? '未命名组织',
          site: sites.find((x) => x.id === r.site_id)?.name ?? '未指定项目',
          status: r.status,
          owner: users.find((x) => x.id === r.owner_user_id)?.name ?? '未分配',
        };
        records.push({ dims, value: measure === 'order_count' ? 1 : Number(r.total_amount), detail: { 订单号: r.code, 客户: dims.customer, 组织: dims.org, 项目: dims.site, 状态: dims.status, 业务员: dims.owner, 订单额: Number(r.total_amount).toFixed(2) } });
      }
      return records;
    }

    if (dataset === 'equipment') {
      const scope = await this.scoped(user, orgId, { ownerField: null, selfAsOrg: true });
      const where: any = { is_deleted: 0, ...scope };
      if (filters.category) where.category = String(filters.category);
      if (filters.ownership) where.ownership_type = String(filters.ownership);
      const rows = await this.prisma.eq_equipment.findMany({ where, select: { id: true, code: true, category: true, ownership_type: true, status: true, brand: true, org_id: true } });
      const orgs = await this.prisma.sys_org.findMany({ where: { id: { in: rows.map((r) => r.org_id) } }, select: { id: true, name: true } });
      const occupationRows = await this.prisma.so_order_equipment.findMany({ where: { is_deleted: 0, active_flag: 1, status: { in: [...CUSTODY_OCCUPY_ROW_STATUS] } }, select: { equipment_id: true } });
      const occupied = new Set(occupationRows.map((x) => x.equipment_id.toString()));
      for (const r of rows) {
        const dims = {
          category: r.category, ownership: r.ownership_type, status: r.status,
          brand: r.brand ?? '未填品牌', org: orgs.find((x) => x.id === r.org_id)?.name ?? '未命名组织',
        };
        const rented = occupied.has(r.id.toString()) ? 1 : 0;
        const eligible = eligibleForUtilization(r.status) ? 1 : 0;
        records.push({ dims, value: measure === 'rented_count' ? rented : eligible, detail: { 设备编号: r.code, 大类: dims.category, 来源: dims.ownership, 状态: dims.status, 品牌: dims.brand, 组织: dims.org, 在租: rented ? '是' : '否' } });
      }
      return records;
    }

    if (dataset === 'worklog') {
      const scope = await this.scoped(user, orgId, { ownerField: null, selfAsOrg: true });
      const rows = await this.prisma.ex_worklog.findMany({ where: { is_deleted: 0, status: 'CONFIRMED', biz_date: { gte: start, lte: end }, ...scope }, select: { order_id: true, order_equipment_id: true, biz_date: true, hours: true, volume: true, org_id: true } });
      const links = await this.prisma.so_order_equipment.findMany({ where: { id: { in: rows.map((r) => r.order_equipment_id) } }, select: { id: true, equipment_id: true } });
      const equipmentIds = [...new Set(links.map((l) => l.equipment_id))];
      const equipments = equipmentIds.length ? await this.prisma.eq_equipment.findMany({ where: { id: { in: equipmentIds } }, select: { id: true, name: true, code: true, category: true } }) : [];
      const orders = await this.prisma.so_order.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.order_id))] } }, select: { id: true, customer_id: true } });
      const customers = await this.prisma.crm_customer.findMany({ where: { id: { in: orders.map((o) => o.customer_id) } }, select: { id: true, name: true } });
      const orgs = await this.prisma.sys_org.findMany({ where: { id: { in: rows.map((r) => r.org_id) } }, select: { id: true, name: true } });
      for (const r of rows) {
        const link = links.find((l) => l.id === r.order_equipment_id);
        const eq = equipments.find((e) => e.id === link?.equipment_id);
        const order = orders.find((o) => o.id === r.order_id);
        const dims = {
          month: r.biz_date.toISOString().slice(0, 7),
          customer: customers.find((c) => c.id === order?.customer_id)?.name ?? '未命名客户',
          equipment: eq ? `${eq.name} ${eq.code}` : '未关联设备',
          category: eq?.category ?? '未分类',
          org: orgs.find((o) => o.id === r.org_id)?.name ?? '未命名组织',
        };
        records.push({ dims, value: measure === 'hours' ? Number(r.hours) : Number(r.volume), detail: { 月份: dims.month, 客户: dims.customer, 设备: dims.equipment, 大类: dims.category, 组织: dims.org, 工时: Number(r.hours), 方量: Number(r.volume) } });
      }
      return records;
    }

    if (dataset === 'finance') {
      const scope = await this.scoped(user, orgId, { ownerField: null, selfAsOrg: true });
      let rows: Array<Record<string, any>> = [];
      if (measure === 'settle_amount') {
        rows = await this.prisma.st_settlement.findMany({ where: { is_deleted: 0, status: 'CONFIRMED', period_end: { gte: start, lte: end }, ...scope }, select: { order_id: true, period_end: true, total_amount: true, org_id: true } });
        const settleOrders = await this.prisma.so_order.findMany({ where: { id: { in: rows.map((r) => r.order_id) } }, select: { id: true, customer_id: true } });
        const customers = await this.prisma.crm_customer.findMany({ where: { id: { in: settleOrders.map((o) => o.customer_id) } }, select: { id: true, name: true } });
        const orgs = await this.prisma.sys_org.findMany({ where: { id: { in: rows.map((r) => r.org_id) } }, select: { id: true, name: true } });
        for (const r of rows) {
          const customerId = settleOrders.find((o) => o.id === r.order_id)?.customer_id;
          const dims = { month: r.period_end.toISOString().slice(0, 7), customer: customers.find((c) => c.id === customerId)?.name ?? '未命名客户', org: orgs.find((o) => o.id === r.org_id)?.name ?? '未命名组织', aging: '-' };
          records.push({ dims, value: Number(r.total_amount), detail: { 月份: dims.month, 客户: dims.customer, 组织: dims.org, 结算额: Number(r.total_amount).toFixed(2) } });
        }
      } else if (measure === 'receipt_amount') {
        rows = await this.prisma.st_receipt.findMany({ where: { is_deleted: 0, pay_at: { gte: start, lte: end }, ...scope }, select: { customer_id: true, pay_at: true, amount: true, org_id: true } });
        const customers = await this.prisma.crm_customer.findMany({ where: { id: { in: rows.map((r) => r.customer_id) } }, select: { id: true, name: true } });
        const orgs = await this.prisma.sys_org.findMany({ where: { id: { in: rows.map((r) => r.org_id) } }, select: { id: true, name: true } });
        for (const r of rows) {
          const dims = { month: r.pay_at.toISOString().slice(0, 7), customer: customers.find((c) => c.id === r.customer_id)?.name ?? '未命名客户', org: orgs.find((o) => o.id === r.org_id)?.name ?? '未命名组织', aging: '-' };
          records.push({ dims, value: Number(r.amount), detail: { 月份: dims.month, 客户: dims.customer, 组织: dims.org, 回款额: Number(r.amount).toFixed(2) } });
        }
      } else {
        rows = await this.prisma.st_receivable.findMany({ where: { is_deleted: 0, status: { notIn: ['WRITTEN_OFF', 'VOID', 'PAID'] }, ...scope }, select: { customer_id: true, due_date: true, amount: true, received_amount: true, org_id: true } });
        const customers = await this.prisma.crm_customer.findMany({ where: { id: { in: rows.map((r) => r.customer_id) } }, select: { id: true, name: true } });
        const orgs = await this.prisma.sys_org.findMany({ where: { id: { in: rows.map((r) => r.org_id) } }, select: { id: true, name: true } });
        for (const r of rows) {
          const dims = { aging: this.agingBucket(r.due_date), month: r.due_date ? r.due_date.toISOString().slice(0, 7) : '未设账期', customer: customers.find((c) => c.id === r.customer_id)?.name ?? '未命名客户', org: orgs.find((o) => o.id === r.org_id)?.name ?? '未命名组织' };
          records.push({ dims, value: Math.max(0, Number(r.amount) - Number(r.received_amount)), detail: { 账龄: dims.aging, 月份: dims.month, 客户: dims.customer, 组织: dims.org, 未收余额: Math.max(0, Number(r.amount) - Number(r.received_amount)).toFixed(2) } });
        }
      }
      return records;
    }

    if (dataset === 'customer') {
      const scope = await this.scoped(user, orgId, {});
      const rows = await this.prisma.crm_customer.findMany({ where: { is_deleted: 0, ...scope }, select: { id: true, status: true, org_id: true, name: true } });
      const orgs = await this.prisma.sys_org.findMany({ where: { id: { in: rows.map((r) => r.org_id) } }, select: { id: true, name: true } });
      for (const r of rows) {
        const dims = { org: orgs.find((o) => o.id === r.org_id)?.name ?? '未命名组织', status: r.status };
        records.push({ dims, value: 1, detail: { 客户: r.name, 组织: dims.org, 状态: dims.status } });
      }
      return records;
    }

    if (dataset === 'supplier') {
      const rows = await this.prisma.biz_supplier.findMany({ where: { is_deleted: 0 }, select: { id: true, name: true, type: true } });
      for (const r of rows) {
        records.push({ dims: { name: r.name, category: r.type }, value: 1, detail: { 供应商: r.name, 类别: r.type } });
      }
      return records;
    }

    // sublease（D-012：默认净额法，GROSS 仅用于营业额列报）
    const method = (process.env.SUBLEASE_METHOD ?? 'NET').trim().toUpperCase();
    const scopeUp = await this.scoped(user, orgId, { ownerField: null, selfAsOrg: true });
    const ups = await this.prisma.ct_upstream_contract.findMany({ where: { is_deleted: 0, ...scopeUp }, select: { id: true, equipment_id: true, supplier_id: true, payable_amount: true, org_id: true, start_date: true } });
    const equipmentIds = [...new Set(ups.map((u) => u.equipment_id).filter((x): x is bigint => !!x))];
    const activeLinks = equipmentIds.length ? await this.prisma.so_order_equipment.findMany({ where: { equipment_id: { in: equipmentIds }, is_deleted: 0, active_flag: 1 }, select: { equipment_id: true, order_id: true } }) : [];
    const orderIds = [...new Set(activeLinks.map((l) => l.order_id))];
    const orders = orderIds.length ? await this.prisma.so_order.findMany({ where: { id: { in: orderIds } }, select: { id: true, total_amount: true, customer_id: true } }) : [];
    const customers = await this.prisma.crm_customer.findMany({ where: { id: { in: [...new Set(orders.map((o) => o.customer_id).filter((x): x is bigint => !!x))] } }, select: { id: true, name: true } });
    const orgs = await this.prisma.sys_org.findMany({ where: { id: { in: ups.map((u) => u.org_id) } }, select: { id: true, name: true } });
    const eqMap = new Map(activeLinks.map((l) => [l.equipment_id.toString(), l]));
    for (const u of ups) {
      const costComplete = !!u.supplier_id && !!u.equipment_id && Number(u.payable_amount) > 0;
      const link = u.equipment_id ? eqMap.get(u.equipment_id.toString()) : undefined;
      const order = link ? orders.find((o) => o.id === link.order_id) : undefined;
      const revenue = order ? Number(order.total_amount) : 0;
      const profit = computeSubleaseProfit({ revenue, upstreamCost: u.payable_amount, costComplete, method });
      const dims = {
        month: u.start_date ? u.start_date.toISOString().slice(0, 7) : '未建档',
        customer: order ? (customers.find((c) => c.id === order.customer_id)?.name ?? '未关联客户') : '未关联客户',
        equipment: `上游合同 ${u.id.toString()}`,
      };
      records.push({
        dims,
        value: measure === 'cost_amount' ? Number(u.payable_amount) : (profit.grossProfit ? Number(profit.grossProfit) : 0),
        detail: {
          月份: dims.month, 客户: dims.customer, 上游合同: dims.equipment, 上游成本: Number(u.payable_amount).toFixed(2),
          毛利: profit.grossProfit ? Number(profit.grossProfit).toFixed(2) : '未出（成本不完整）',
          口径: profit.caliber, 成本状态: profit.status, 说明: profit.note,
          错误码: costComplete ? null : ErrorCode.SUBLEASE_COST_INCOMPLETE,
        },
      });
    }
    return records;
  }

  async crossTable(user: UserContext, spec: Record<string, any>, q: { startDate?: string; endDate?: string; orgId?: string }) {
    if (isCustomer(user)) throw new BizException(ErrorCode.NO_PERMISSION, '客户账号不支持交叉表', 403);
    const { dataset, measure, rowDim, colDim } = this.validateSpec(user, spec);
    const { start, end } = dateRange(q);
    const records = await this.collectRecords(user, dataset.key, measure.key, start, end, q.orgId, (spec.filters ?? {}) as Record<string, any>);
    const rowKeys = [...new Set(records.map((r) => r.dims[rowDim.key] ?? '未分类'))].sort();
    const colKeys = [...new Set(records.map((r) => r.dims[colDim.key] ?? '未分类'))].sort();
    const matrix = new Map<string, Map<string, number>>();
    const rowTotals = new Map<string, number>();
    const colTotals = new Map<string, number>();
    let grand = 0;
    for (const r of records) {
      const rk = r.dims[rowDim.key] ?? '未分类';
      const ck = r.dims[colDim.key] ?? '未分类';
      if (!matrix.has(rk)) matrix.set(rk, new Map());
      const cell = matrix.get(rk)!;
      cell.set(ck, (cell.get(ck) ?? 0) + r.value);
      rowTotals.set(rk, (rowTotals.get(rk) ?? 0) + r.value);
      colTotals.set(ck, (colTotals.get(ck) ?? 0) + r.value);
      grand += r.value;
    }
    return {
      dataset: dataset.key, rowDim: rowDim.key, colDim: colDim.key, measure: measure.key,
      rowLabel: rowDim.label, colLabel: colDim.label, measureLabel: measure.label, format: measure.format,
      rows: rowKeys, columns: colKeys,
      matrix: rowKeys.map((rk) => ({ row: rk, cells: colKeys.map((ck) => Number((matrix.get(rk)?.get(ck) ?? 0).toFixed(4))), rowTotal: Number((rowTotals.get(rk) ?? 0).toFixed(4)) })),
      colTotals: colKeys.map((ck) => ({ column: ck, total: Number((colTotals.get(ck) ?? 0).toFixed(4)) })),
      grandTotal: Number(grand.toFixed(4)),
      period: { startDate: ymdCst(start), endDate: ymdCst(end) },
    };
  }

  async drilldown(user: UserContext, spec: Record<string, any>, q: { startDate?: string; endDate?: string; orgId?: string }) {
    if (isCustomer(user)) throw new BizException(ErrorCode.NO_PERMISSION, '客户账号不支持下钻', 403);
    const { dataset, measure, rowDim, colDim } = this.validateSpec(user, spec);
    const { start, end } = dateRange(q);
    const records = await this.collectRecords(user, dataset.key, measure.key, start, end, q.orgId, (spec.filters ?? {}) as Record<string, any>);
    const rowKey = spec.rowKey !== undefined ? String(spec.rowKey) : undefined;
    const colKey = spec.colKey !== undefined ? String(spec.colKey) : undefined;
    let rows = records;
    if (rowKey !== undefined) rows = rows.filter((r) => (r.dims[rowDim.key] ?? '未分类') === rowKey);
    if (colKey !== undefined) rows = rows.filter((r) => (r.dims[colDim.key] ?? '未分类') === colKey);
    const resource = this.datasetResource(dataset.key);
    let details = rows.map((r) => r.detail);
    if (resource) details = await this.fieldPerm.filterDownloadable(user, resource, details);
    const columns = details.length ? Object.keys(details[0]) : [];
    return {
      dataset: dataset.key, measure: measure.key, rowDim: rowDim.key, colDim: colDim.key,
      rowKey: rowKey ?? null, colKey: colKey ?? null, columns, rows: details,
      period: { startDate: ymdCst(start), endDate: ymdCst(end) },
      scope: { orgId: q.orgId ?? null },
    };
  }

  async exportWorkbook(user: UserContext, q: { widgets?: string; startDate?: string; endDate?: string; orgId?: string }) {
    const payload = await this.data(user, q);
    await this.applyExportFieldPolicy(user, payload.widgets ?? []);
    const detailSheets: Array<{ name: string; headers: string[]; rows: Array<Array<string | number | null>> }> = [];
    const caliberRows: Array<Array<string | number | null>> = [];
    for (const w of payload.widgets ?? []) {
      const tableRows = w.payload?.rows ?? [];
      if (Array.isArray(tableRows) && tableRows.length) {
        const columns = (w.payload.columns ?? []).map((c: any) => ({ key: c.key, label: c.label }));
        const headers = columns.map((c: { key: string; label: string }) => c.label);
        detailSheets.push({
          name: String(w.title).slice(0, 31),
          headers,
          rows: tableRows.map((r: Record<string, any>) => columns.map((c: { key: string; label: string }) => (r[c.key] === undefined || r[c.key] === null ? '' : String(r[c.key])))),
        });
      }
      caliberRows.push([w.title, w.caliber ?? '', w.render]);
    }
    if (!detailSheets.length) detailSheets.push({ name: '明细', headers: ['提示'], rows: [['当前权限范围内无可导出的表格组件']] });

    const infoRows: Array<Array<string | number | null>> = [
      ['生成人', `${user.name}（ID ${user.userId}）`],
      ['生成时间', new Date().toISOString()],
      ['统计期间', `${payload.period?.startDate ?? ''} ~ ${payload.period?.endDate ?? ''}`],
      ['组织范围', q.orgId ?? '全部可见组织'],
      ['筛选组件', (payload.widgets ?? []).map((w: any) => w.key).join(', ')],
      ['口径说明', '金额单位元；出租率按保管权口径（有效占用行）；未授权字段已按字段权限裁剪，不出现在本表。'],
    ];

    const buffer = buildXlsx([
      ...detailSheets,
      { name: '口径说明', headers: ['组件', '口径', '类型'], rows: caliberRows },
      { name: '生成信息', headers: ['项', '内容'], rows: infoRows },
    ]);

    await this.audit.log({
      module: 'report', action: 'report.export.xlsx', targetType: 'report_dataset',
      after: { widgets: (payload.widgets ?? []).map((w: any) => w.key), startDate: q.startDate ?? null, endDate: q.endDate ?? null, orgId: q.orgId ?? null, rows: detailSheets.reduce((n, s) => n + s.rows.length, 0) },
      operator: user,
    });
    const fileName = `报表导出_${ymdCst(new Date())}_${Date.now()}.xlsx`;
    return { fileName, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', bytes: buffer.toString('base64'), size: buffer.length };
  }
}
