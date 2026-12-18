import { Body, Controller, Delete, Get, Injectable, Module, Param, Post, Put, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.module';
import { ScopeService } from '../../common/security/scope.service';
import { FieldPermissionService } from '../../common/security/field-permission.service';
import { Perm } from '../../common/decorators/auth.decorators';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { UserContext } from '../../common/auth/user-context';
import { BizException } from '../../common/errors/biz.exception';
import { ReportCustomService } from './report-custom.service';
import { eligibleForUtilization, UTILIZATION_CALIBER, CUSTODY_OCCUPY_ROW_STATUS } from '../../common/dict/equipment-metrics';
import { certTypeLabel } from '../../common/dict/status-labels';
import { ymdCst } from '../../common/utils/id';

function countBy<T>(rows: T[], key: (row: T) => string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const row of rows) out[key(row)] = (out[key(row)] ?? 0) + 1;
  return out;
}

function sumDecimal<T>(rows: T[], pick: (row: T) => Prisma.Decimal | number | null | undefined): Prisma.Decimal {
  return rows.reduce((acc, row) => acc.plus(pick(row) ?? 0), new Prisma.Decimal(0));
}


function range(q: { startDate?: string; endDate?: string }, fallbackDays = 30) {  const end = q.endDate ? new Date(`${q.endDate}T23:59:59+08:00`) : new Date();
  const start = q.startDate ? new Date(`${q.startDate}T00:00:00+08:00`) : new Date(end.getTime() - fallbackDays * 86400000);
  if (start > end) throw BizException.param('开始日期不能晚于结束日期');
  return { start, end };
}

@Injectable()
export class ReportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly fieldPerm: FieldPermissionService,
  ) {}

  async dashboard(user: UserContext) {
    if (user.type === 'CUSTOMER') {
      const customerId = BigInt(user.customerId ?? '0');
      const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
      const orderRows = await this.prisma.so_order.findMany({
        where: { customer_id: customerId, is_deleted: 0 },
        select: { id: true, code: true, status: true, total_amount: true, start_date: true, site_id: true, customer_id: true },
        orderBy: { id: 'desc' },
      });
      const orderIds = orderRows.map((o) => o.id);
      const [receivables, statements, myTodo, links, worklogs] = await Promise.all([
        this.prisma.st_receivable.findMany({ where: { customer_id: customerId, is_deleted: 0, status: { notIn: ['WRITTEN_OFF', 'VOID'] } } }),
        this.prisma.st_settlement.aggregate({ where: { is_deleted: 0, order_id: { in: orderIds }, status: 'CONFIRMED', confirmed_at: { gte: monthStart } }, _sum: { total_amount: true }, _count: { _all: true } }),
        this.prisma.wf_task.count({ where: { assignee_id: BigInt(user.userId), assignee_type: 'CUSTOMER', status: 'PENDING' } }),
        orderIds.length ? this.prisma.so_order_equipment.findMany({ where: { order_id: { in: orderIds }, is_deleted: 0, active_flag: 1, status: { in: [...CUSTODY_OCCUPY_ROW_STATUS] } }, select: { order_id: true, equipment_id: true, unit_price: true } }) : [],
        orderIds.length ? this.prisma.ex_worklog.findMany({ where: { order_id: { in: orderIds }, is_deleted: 0, status: 'CONFIRMED', biz_date: { gte: new Date(Date.now() - 183 * 86400000) } }, select: { biz_date: true, hours: true, volume: true } }) : [],
      ]);
      const runningOrderIds = new Set(orderRows.filter((o) => o.status === 'RENTING').map((o) => o.id.toString()));
      const equipmentIds = [...new Set(links.map((l) => l.equipment_id))];
      const equipments = equipmentIds.length
        ? await this.prisma.eq_equipment.findMany({ where: { id: { in: equipmentIds }, is_deleted: 0 }, select: { id: true, status: true } })
        : [];
      const certWarnings = equipmentIds.length
        ? await this.prisma.eq_cert.count({ where: { is_deleted: 0, equipment_id: { in: equipmentIds }, expire_date: { lte: new Date(Date.now() + 30 * 86400000) } } })
        : 0;
      const equipmentByStatus: Record<string, number> = {};
      for (const e of equipments) equipmentByStatus[e.status] = (equipmentByStatus[e.status] ?? 0) + 1;
      const ordersByStatus: Record<string, number> = {};
      for (const o of orderRows) ordersByStatus[o.status] = (ordersByStatus[o.status] ?? 0) + 1;
      const monthlyRent = links.filter((l) => runningOrderIds.has(l.order_id.toString())).reduce((a, l) => a + Number(l.unit_price ?? 0), 0);
      const trendMap = new Map<string, { hours: number; volume: number }>();
      for (const w of worklogs) {
        const key = w.biz_date.toISOString().slice(0, 7);
        const cur = trendMap.get(key) ?? { hours: 0, volume: 0 };
        cur.hours += Number(w.hours ?? 0);
        cur.volume += Number(w.volume ?? 0);
        trendMap.set(key, cur);
      }
      const monthlyTrend: Array<{ month: string; hours: number; volume: number }> = [];
      for (let i = 5; i >= 0; i--) {
        const d = new Date();
        d.setDate(1);
        d.setMonth(d.getMonth() - i);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        monthlyTrend.push({ month: key, ...(trendMap.get(key) ?? { hours: 0, volume: 0 }) });
      }
      const sites = orderRows.some((o) => o.site_id)
        ? await this.prisma.biz_site.findMany({ where: { id: { in: orderRows.map((o) => o.site_id).filter((v): v is bigint => !!v) } }, select: { id: true, name: true } })
        : [];
      const customer = await this.prisma.crm_customer.findUnique({ where: { id: customerId }, select: { name: true } });
      const openRows = receivables.filter((r) => !['WRITTEN_OFF', 'VOID'].includes(r.status));
      const today = new Date();
      return {
        orders: orderRows.length,
        runningOrders: runningOrderIds.size,
        equipmentTotal: equipments.length,
        occupiedEquipment: equipmentIds.length,
        rentingOrderCount: runningOrderIds.size,
        ordersByStatus,
        equipmentByStatus,
        monthlyRent: monthlyRent.toFixed(2),
        monthSettlementAmount: Number(statements._sum.total_amount ?? 0).toFixed(2),
        openReceivable: sumDecimal(openRows, (r) => r.amount.minus(r.received_amount).greaterThan(0) ? r.amount.minus(r.received_amount) : 0).toFixed(2),
        openReceivableCount: openRows.length,
        overdueReceivableCount: openRows.filter((r) => r.due_date && r.due_date < today && r.amount.minus(r.received_amount).greaterThan(0)).length,
        settlements: statements._count._all,
        todo: myTodo,
        certWarnings,
        customerCount: 1,
        monthlyTrend,
        recentOrders: orderRows.slice(0, 6).map((o) => ({
          ...o,
          customerName: customer?.name ?? null,
          siteName: sites.find((s) => s.id === o.site_id)?.name ?? null,
          equipmentCount: links.filter((l) => l.order_id === o.id).length,
          // 列表“月租金”取设备行月单价合计：total_amount 是按天折算的合同金额，不能直接当月租展示
          monthlyRent: links
            .filter((l) => l.order_id === o.id)
            .reduce((a, l) => a + Number(l.unit_price ?? 0), 0)
            .toFixed(2),
        })),
      };
    }
    const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    // 每类数据按自身可用字段计算数据范围：设备/结算/工时无归属人字段，只按组织；
    // 订单/客户按 owner_user_id，线索按 submitter_id，禁止把同一条 where 复用到不同表。
    const equipmentScope = await this.scope.where(user, { ownerField: null, selfAsOrg: true });
    const orderScope = await this.scope.where(user, {});
    const receivableScope = await this.scope.where(user, { ownerField: null, selfAsOrg: true });
    const settlementScope = await this.scope.where(user, { ownerField: null, selfAsOrg: true });
    const worklogScope = await this.scope.where(user, { ownerField: null, selfAsOrg: true });
    const leadScope = await this.scope.where(user, { ownerField: 'submitter_id' });
    const customerScope = await this.scope.where(user, {});
    const equipmentIds = await this.scope.equipmentIds(user);
    const [eqGroup, orderGroup, openReceivables, todo, settlements, certs, leads, customers] = await Promise.all([
      this.prisma.eq_equipment.groupBy({ by: ['status'], where: { is_deleted: 0, ...equipmentScope }, _count: { _all: true } }),
      this.prisma.so_order.groupBy({ by: ['status'], where: { is_deleted: 0, ...orderScope }, _count: { _all: true } }),
      this.prisma.st_receivable.findMany({ where: { is_deleted: 0, status: { notIn: ['WRITTEN_OFF', 'VOID'] }, ...receivableScope } }),
      this.prisma.wf_task.count({ where: { assignee_id: BigInt(user.userId), assignee_type: user.type, status: 'PENDING' } }),
      this.prisma.st_settlement.aggregate({
        where: { is_deleted: 0, status: 'CONFIRMED', confirmed_at: { gte: monthStart }, ...settlementScope },
        _sum: { total_amount: true },
        _count: { _all: true },
      }),
      this.prisma.eq_cert.findMany({ where: { is_deleted: 0, equipment_id: { in: equipmentIds }, status: 'VALID', expire_date: { lte: new Date(Date.now() + 30 * 86400000) } } }),
      this.prisma.crm_lead.count({ where: { is_deleted: 0, created_at: { gte: monthStart }, ...leadScope } }),
      this.prisma.crm_customer.count({ where: { is_deleted: 0, ...customerScope } }),
    ]);
    const openAmount = sumDecimal(openReceivables, (r) => {
      const open = r.amount.minus(r.received_amount);
      return open.greaterThan(0) ? open : new Prisma.Decimal(0);
    });
    const overpaymentAmount = sumDecimal(openReceivables, (r) => {
      const overpaid = r.received_amount.minus(r.amount);
      return overpaid.greaterThan(0) ? overpaid : new Prisma.Decimal(0);
    });
    const overdueCount = openReceivables.filter((r) => r.due_date && r.due_date < new Date() && r.amount.minus(r.received_amount).greaterThan(0)).length;
    // 工作台补充：设备总量、在租规模、最近订单、近 6 个月工时/方量趋势
    const [equipmentTotal, rentingOrders, recentOrdersRaw, trendRows] = await Promise.all([
      this.prisma.eq_equipment.count({ where: { is_deleted: 0, ...equipmentScope } }),
      this.prisma.so_order.findMany({ where: { is_deleted: 0, status: 'RENTING', ...orderScope }, select: { id: true } }),
      this.prisma.so_order.findMany({ where: { is_deleted: 0, ...orderScope }, orderBy: { id: 'desc' }, take: 24 }),
      this.prisma.ex_worklog.findMany({
        where: { is_deleted: 0, status: 'CONFIRMED', biz_date: { gte: new Date(Date.now() - 183 * 86400000) }, ...worklogScope },
        select: { biz_date: true, hours: true, volume: true },
      }),
    ]);
    const recentOrderIds = recentOrdersRaw.map((o) => o.id);
    const [recentItems, recentCustomers, recentSites] = await Promise.all([
      recentOrderIds.length
        ? this.prisma.so_order_equipment.groupBy({ by: ['order_id'], where: { order_id: { in: recentOrderIds }, is_deleted: 0 }, _sum: { unit_price: true }, _count: { _all: true } })
        : [],
      recentOrdersRaw.some((o) => o.customer_id)
        ? this.prisma.crm_customer.findMany({ where: { id: { in: recentOrdersRaw.map((o) => o.customer_id).filter((v): v is bigint => !!v) } }, select: { id: true, name: true } })
        : [],
      recentOrdersRaw.some((o) => o.site_id)
        ? this.prisma.biz_site.findMany({ where: { id: { in: recentOrdersRaw.map((o) => o.site_id).filter((v): v is bigint => !!v) } }, select: { id: true, name: true } })
        : [],
    ]);
    const monthlyRent = await this.prisma.so_order_equipment.aggregate({
      where: { is_deleted: 0, order_id: { in: rentingOrders.map((o) => o.id) } },
      _sum: { unit_price: true },
    });
    // 保管权口径：有效占用行去重后的在租设备数（按可见设备范围过滤）
    const occupiedRows = await this.prisma.so_order_equipment.findMany({
      where: { is_deleted: 0, active_flag: 1, status: { in: [...CUSTODY_OCCUPY_ROW_STATUS] }, equipment_id: { in: equipmentIds } },
      select: { equipment_id: true, status: true },
    });
    const occupiedEquipment = new Set(occupiedRows.map((r) => r.equipment_id.toString())).size;
    // 设备状态口径与设备台账列表保持一致：以实时有效占用为准，避免工作台“在租+闲置 > 台账总数”
    const occupiedStatusByEq = new Map<string, string>();
    for (const r of occupiedRows) if (!occupiedStatusByEq.has(r.equipment_id.toString())) occupiedStatusByEq.set(r.equipment_id.toString(), r.status);
    const eqStatusRows = equipmentIds.length
      ? await this.prisma.eq_equipment.findMany({ where: { id: { in: equipmentIds }, is_deleted: 0 }, select: { id: true, status: true } })
      : [];
    const equipmentByStatus: Record<string, number> = {};
    for (const e of eqStatusRows) {
      const occ = occupiedStatusByEq.get(e.id.toString());
      const raw = occ === 'RENTING' ? 'RENTED' : occ === 'RESERVED' ? 'RESERVED' : occ ?? e.status;
      const st = raw === 'IN_USE' ? 'RENTED' : raw === 'DISPATCHING' ? 'IN_TRANSIT' : raw;
      equipmentByStatus[st] = (equipmentByStatus[st] ?? 0) + 1;
    }
    const trendMap = new Map<string, { hours: number; volume: number }>();
    for (let i = 5; i >= 0; i--) {
      const d = new Date();
      d.setDate(1);
      d.setMonth(d.getMonth() - i);
      trendMap.set(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, { hours: 0, volume: 0 });
    }
    for (const r of trendRows) {
      const key = `${r.biz_date.getFullYear()}-${String(r.biz_date.getMonth() + 1).padStart(2, '0')}`;
      const t = trendMap.get(key);
      if (t) {
        t.hours += Number(r.hours ?? 0);
        t.volume += Number(r.volume ?? 0);
      }
    }
    return {
      equipmentByStatus,
      ordersByStatus: Object.fromEntries(orderGroup.map((g) => [g.status, g._count._all])),
      openReceivableAmount: openAmount.toFixed(2),
      overpaymentAmount: overpaymentAmount.toFixed(2),
      openReceivableCount: openReceivables.length,
      overdueReceivableCount: overdueCount,
      monthSettlementAmount: settlements._sum.total_amount?.toFixed(2) ?? '0.00',
      monthSettlementCount: settlements._count._all,
      certWarnings: certs.length,
      monthNewLeads: leads,
      customerCount: customers,
      myTodo: todo,
      equipmentTotal,
      occupiedEquipment,
      rentingOrderCount: rentingOrders.length,
      monthlyRent: monthlyRent._sum.unit_price?.toFixed(2) ?? '0.00',
      recentOrders: recentOrdersRaw.map((o) => ({
        id: o.id.toString(),
        code: o.code,
        status: o.status,
        customerName: recentCustomers.find((c) => c.id === o.customer_id)?.name ?? null,
        siteName: recentSites.find((s) => s.id === o.site_id)?.name ?? null,
        startDate: o.start_date,
        equipmentCount: recentItems.find((i) => i.order_id === o.id)?._count._all ?? 0,
        monthlyRent: recentItems.find((i) => i.order_id === o.id)?._sum.unit_price?.toFixed(2) ?? '0.00',
      })),
      monthlyTrend: [...trendMap.entries()].map(([month, v]) => ({ month, hours: v.hours.toFixed(1), volume: v.volume.toFixed(1) })),
    };
  }

  /** 出租率：按设备在统计期内的在租天数占比 */
  async rentalRate(query: { startDate?: string; endDate?: string }, user: UserContext) {
    const { start, end } = range(query);
    const scopeWhere = await this.scope.where(user, { ownerField: null, selfAsOrg: true });
    const equipments = await this.prisma.eq_equipment.findMany({ where: { is_deleted: 0, ...scopeWhere }, select: { id: true, code: true, name: true, category: true, ownership_type: true } });
    const items = await this.prisma.so_order_equipment.findMany({
      where: { equipment_id: { in: equipments.map((e) => e.id) }, is_deleted: 0, status: { in: ['RENTING', 'RETURNED'] } },
    });
    const itemToEquipment = new Map(items.map((it) => [it.id.toString(), it.equipment_id.toString()]));
    const worklogRows = items.length
      ? await this.prisma.ex_worklog.findMany({
          where: { order_equipment_id: { in: items.map((i) => i.id) }, is_deleted: 0, status: 'CONFIRMED', biz_date: { gte: start, lte: end } },
          select: { order_equipment_id: true, hours: true },
        })
      : [];
    const worklogs = worklogRows.map((w) => ({ equipmentId: itemToEquipment.get(w.order_equipment_id.toString()) ?? '', hours: w.hours }));
    const totalDays = Math.max(1, Math.round((end.getTime() - start.getTime()) / 86400000));
    return equipments.map((eq) => {
      let rented = 0;
      const orderIds = new Set<string>();
      for (const it of items.filter((i) => i.equipment_id === eq.id)) {
        orderIds.add(it.order_id.toString());
        const s = new Date(Math.max(start.getTime(), it.start_date.getTime()));
        const e = new Date(Math.min(end.getTime(), (it.end_date ?? end).getTime()));
        if (e > s) rented += Math.round((e.getTime() - s.getTime()) / 86400000);
      }
      const capped = Math.min(rented, totalDays);
      const hours = worklogs.filter((w) => w.equipmentId === eq.id.toString()).reduce((a, w) => a + Number(w.hours ?? 0), 0);
      return {
        equipmentId: eq.id.toString(),
        code: eq.code,
        name: eq.name,
        category: eq.category,
        ownershipType: eq.ownership_type,
        rentedDays: capped,
        totalDays,
        orderTimes: orderIds.size,
        totalHours: hours.toFixed(1),
        avgHoursPerDay: (capped > 0 ? hours / capped : 0).toFixed(1),
        rate: Number((capped / totalDays).toFixed(4)),
      };
    });
  }

  /** 单机毛利：收入（结算明细）－ 上游成本（应付）；成本字段受权限保护 */
  async equipmentProfit(query: { startDate?: string; endDate?: string }, user: UserContext) {
    const { start, end } = range(query, 90);
    const equipmentScope = await this.scope.where(user, { ownerField: null, selfAsOrg: true });
    const payableScope = await this.scope.where(user, { ownerField: null, selfAsOrg: true });
    const equipments = await this.prisma.eq_equipment.findMany({ where: { is_deleted: 0, ...equipmentScope } });
    const lines = await this.prisma.st_settlement_line.findMany({
      where: { equipment_id: { in: equipments.map((e) => e.id) }, created_at: { gte: start, lte: end } },
    });
    const payables = await this.prisma.st_payable.findMany({
      where: { equipment_id: { in: equipments.map((e) => e.id) }, is_deleted: 0, period_start: { gte: start }, period_end: { lte: end }, ...payableScope },
    });
    const supplierIds = [...new Set(equipments.map((e) => e.supplier_id).filter((v): v is bigint => !!v))];
    const suppliers = supplierIds.length
      ? await this.prisma.biz_supplier.findMany({ where: { id: { in: supplierIds } }, select: { id: true, name: true } })
      : [];
    // BUILD-08：租入设备必须有供应商 + 有效上游合同 + 成本归集；任一缺失标记成本不完整，不进入正式毛利结论
    const leaseInIds = equipments.filter((e) => e.ownership_type !== 'OWN').map((e) => e.id);
    const upstreamContracts = leaseInIds.length
      ? await this.prisma.ct_upstream_contract.findMany({
          where: { equipment_id: { in: leaseInIds }, is_deleted: 0, status: 'ACTIVE' },
          select: { equipment_id: true, end_date: true },
        })
      : [];
    const contractByEq = new Map<bigint, { end_date: Date | null }>();
    for (const c of upstreamContracts) {
      if (c.equipment_id) contractByEq.set(c.equipment_id, { end_date: c.end_date });
    }
    const rows = equipments
      .filter((eq) => eq.ownership_type !== 'OWN')
      .map((eq) => {
        const revenue = lines.filter((l) => l.equipment_id === eq.id).reduce((a, l) => a + Number(l.final_amount), 0);
        const cost = payables.filter((p) => p.equipment_id === eq.id).reduce((a, p) => a + Number(p.amount), 0);
        const reasons: string[] = [];
        if (!eq.supplier_id) reasons.push('缺少供应商');
        const contract = contractByEq.get(eq.id);
        if (!contract) reasons.push('缺少上游合同');
        else if (contract.end_date && contract.end_date < start) reasons.push('上游合同已过期');
        if (cost <= 0) reasons.push('缺少上游成本归集');
        const costComplete = reasons.length === 0;
        return {
          equipmentId: eq.id.toString(),
          code: eq.code,
          name: eq.name,
          ownershipType: eq.ownership_type,
          supplierName: eq.supplier_id ? suppliers.find((s) => s.id === eq.supplier_id)?.name ?? null : null,
          revenue: revenue.toFixed(2),
          upstreamCost: cost.toFixed(2),
          grossProfit: (revenue - cost).toFixed(2),
          grossMargin: revenue > 0 ? Number(((revenue - cost) / revenue).toFixed(4)) : 0,
          costComplete,
          costNote: costComplete ? null : reasons.join('；'),
          eligibleForConclusion: costComplete,
        };
      });
    const masked = await this.fieldPerm.mask(user, 'payable', rows as unknown as Record<string, unknown>[]);
    return masked;
  }

  async idleGaps(query: { startDate?: string; endDate?: string }, user: UserContext) {
    const { start, end } = range(query, 90);
    const equipmentIds = await this.scope.equipmentIds(user);
    const gaps = await this.prisma.eq_idle_gap.findMany({ where: { equipment_id: { in: equipmentIds }, start_date: { gte: start }, end_date: { lte: end } } });
    const byEquipment = new Map<string, { days: number; times: number }>();
    for (const g of gaps) {
      const key = g.equipment_id.toString();
      const cur = byEquipment.get(key) ?? { days: 0, times: 0 };
      cur.days += g.days ?? 0;
      cur.times += 1;
      byEquipment.set(key, cur);
    }
    return [...byEquipment.entries()].map(([equipmentId, v]) => ({ equipmentId, idleDays: v.days, idleTimes: v.times }));
  }

  async salesPerformance(query: { startDate?: string; endDate?: string }, user: UserContext) {
    const { start, end } = range(query, 90);
    const orderScope = await this.scope.where(user, {});
    const customerScope = await this.scope.where(user, {});
    const receivableScope = await this.scope.where(user, { ownerField: null, selfAsOrg: true });
    let visibleUserIds: bigint[] | null = null;
    if (!user.isSuper && !user.dataScopes.includes('ALL')) {
      const orgIds = user.dataScopes.includes('ORG_AND_CHILD') ? await this.scope.orgAndChildIds(user.orgIds) : user.orgIds;
      const links = orgIds.length
        ? await this.prisma.sys_user_org.findMany({ where: { org_id: { in: orgIds.map((x) => BigInt(x)) } }, select: { user_id: true } })
        : [];
      visibleUserIds = [...new Set([BigInt(user.userId), ...links.map((l) => l.user_id)])];
    }
    const users = await this.prisma.sys_user.findMany({ where: { is_deleted: 0, user_type: { in: ['INTERNAL', 'STAFF'] }, ...(visibleUserIds ? { id: { in: visibleUserIds } } : {}) } });
    const customers = await this.prisma.crm_customer.findMany({ where: { is_deleted: 0, ...customerScope } });
    const orders = await this.prisma.so_order.findMany({ where: { is_deleted: 0, created_at: { gte: start, lte: end }, ...orderScope } });
    const receivables = await this.prisma.st_receivable.findMany({ where: { is_deleted: 0, status: { notIn: ['WRITTEN_OFF', 'VOID'] }, ...receivableScope } });
    const userIds = users.map((u) => u.id);
    const [userOrgs, rentingOrders] = await Promise.all([
      this.prisma.sys_user_org.findMany({ where: { user_id: { in: userIds } }, select: { user_id: true, org_id: true, is_primary: true } }),
      this.prisma.so_order.findMany({ where: { is_deleted: 0, status: 'RENTING', owner_user_id: { in: userIds }, ...orderScope }, select: { id: true, owner_user_id: true } }),
    ]);
    const orgIds = [...new Set(userOrgs.map((x) => x.org_id))];
    const [orgs, rentItems] = await Promise.all([
      orgIds.length ? this.prisma.sys_org.findMany({ where: { id: { in: orgIds } }, select: { id: true, name: true } }) : [],
      rentingOrders.length
        ? this.prisma.so_order_equipment.findMany({ where: { order_id: { in: rentingOrders.map((o) => o.id) }, is_deleted: 0, status: 'RENTING' }, select: { order_id: true, unit_price: true } })
        : [],
    ]);
    return users
      .map((u) => {
        const own = orders.filter((o) => o.owner_user_id === u.id);
        const ids = new Set(own.map((o) => o.id.toString()));
        const open = receivables.filter((r) => r.order_id && ids.has(r.order_id.toString())).reduce((a, r) => a + Number(r.amount.minus(r.received_amount)), 0);
        const myRenting = rentingOrders.filter((o) => o.owner_user_id === u.id);
        const monthlyRent = rentItems
          .filter((it) => myRenting.some((o) => o.id === it.order_id))
          .reduce((a, it) => a + Number(it.unit_price), 0);
        const links = userOrgs.filter((x) => x.user_id === u.id);
        const primary = links.find((x) => x.is_primary) ?? links[0];
        return {
          userId: u.id.toString(),
          name: u.name,
          orgName: primary ? orgs.find((o) => o.id === primary.org_id)?.name ?? null : null,
          customerCount: customers.filter((c) => c.owner_user_id === u.id).length,
          orderCount: own.length,
          executingCount: myRenting.length,
          monthlyRent: monthlyRent.toFixed(2),
          orderAmount: own.reduce((a, o) => a + Number(o.total_amount), 0).toFixed(2),
          openReceivable: open.toFixed(2),
        };
      })
      .filter((r) => r.customerCount || r.orderCount || r.executingCount);
  }

  async orderTrend(user: UserContext) {
    const scopeWhere = await this.scope.where(user, {});
    const orders = await this.prisma.so_order.findMany({ where: { is_deleted: 0, ...scopeWhere }, select: { created_at: true, total_amount: true, status: true } });
    const map = new Map<string, { count: number; amount: number }>();
    for (const o of orders) {
      const key = o.created_at.toISOString().slice(0, 7);
      const cur = map.get(key) ?? { count: 0, amount: 0 };
      cur.count += 1;
      cur.amount += Number(o.total_amount);
      map.set(key, cur);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, v]) => ({ month, count: v.count, amount: v.amount.toFixed(2) }));
  }

  async downtime(query: { startDate?: string; endDate?: string }, user: UserContext) {
    const { start, end } = range(query, 90);
    const scopeWhere = await this.scope.where(user, { ownerField: null, selfAsOrg: true });
    const repairs = await this.prisma.eq_repair_order.findMany({
      where: { is_deleted: 0, occurred_at: { gte: start, lte: end }, ...scopeWhere },
      select: { equipment_id: true, downtime_hours: true, cost_amount: true, status: true },
    });
    const map = new Map<string, { hours: number; cost: number; times: number }>();
    for (const r of repairs) {
      const key = r.equipment_id.toString();
      const cur = map.get(key) ?? { hours: 0, cost: 0, times: 0 };
      cur.hours += Number(r.downtime_hours ?? 0);
      cur.cost += Number(r.cost_amount ?? 0);
      cur.times += 1;
      map.set(key, cur);
    }
    return [...map.entries()].map(([equipmentId, v]) => ({ equipmentId, downtimeHours: v.hours, repairCost: v.cost.toFixed(2), repairTimes: v.times }));
  }

  /** 经营总览：一次返回 KPI、趋势、结构、TOP 与预警，供专业报表页使用 */
  async overview(query: { startDate?: string; endDate?: string; orgId?: string }, user: UserContext) {
    const { start, end } = range(query, 90);
    const isCustomer = user.type === 'CUSTOMER';
    if (isCustomer && query.orgId) throw BizException.param('客户账号不支持组织筛选');
    if (query.orgId) await this.scope.assertOrg(user, query.orgId);
    const orgFilter = query.orgId && !isCustomer ? { org_id: BigInt(query.orgId) } : {};
    // 每张表按自身字段选择范围：无 owner_user_id 的表必须 ownerField:null + selfAsOrg，
    // 否则 SELF 用户会命中不存在的列或过滤错行。
    const customerScope = isCustomer ? { id: BigInt(user.customerId ?? '0') } : await this.scope.where(user, {});
    const orderScope = isCustomer ? { customer_id: BigInt(user.customerId ?? '0') } : await this.scope.where(user, {});
    const equipmentScope = isCustomer ? { id: { in: await this.scope.equipmentIds(user) } } : await this.scope.where(user, { ownerField: null, selfAsOrg: true });
    const settlementScope = isCustomer ? { order_id: { in: await this.scope.orderIds(user) } } : await this.scope.where(user, { ownerField: null, selfAsOrg: true });
    const receivableScope = isCustomer ? { customer_id: BigInt(user.customerId ?? '0') } : await this.scope.where(user, { ownerField: null, selfAsOrg: true });
    const receiptScope = isCustomer ? { customer_id: BigInt(user.customerId ?? '0') } : await this.scope.where(user, { ownerField: null, selfAsOrg: true });
    const repairScope = isCustomer ? { equipment_id: { in: await this.scope.equipmentIds(user) } } : await this.scope.where(user, { ownerField: null, selfAsOrg: true });
    const worklogScope = isCustomer ? { order_id: { in: await this.scope.orderIds(user) } } : await this.scope.where(user, { ownerField: null, selfAsOrg: true });
    const customerWhere = { is_deleted: 0, ...customerScope, ...orgFilter };
    const orderWhere = { is_deleted: 0, ...orderScope, ...orgFilter };
    const equipmentWhere = { is_deleted: 0, ...equipmentScope, ...orgFilter };
    const settlementWhere = { is_deleted: 0, ...settlementScope, ...orgFilter };
    const receiptWhere = { is_deleted: 0, ...receiptScope, ...orgFilter };
    const repairWhere = { is_deleted: 0, ...repairScope, ...orgFilter, occurred_at: { gte: start, lte: end } };
    const worklogWhere = { is_deleted: 0, status: 'CONFIRMED', biz_date: { gte: start, lte: end }, ...worklogScope, ...orgFilter };
    const [customers, equipments, orders, settlements, receivables, receipts, repairs, worklogs, tasks] = await Promise.all([
      this.prisma.crm_customer.findMany({ where: customerWhere, select: { id: true, name: true, level: true, status: true, customer_type: true, risk_level: true, created_at: true, owner_user_id: true, org_id: true } }),
      this.prisma.eq_equipment.findMany({ where: equipmentWhere, select: { id: true, code: true, name: true, category: true, status: true, ownership_type: true, brand: true, model: true, org_id: true } }),
      this.prisma.so_order.findMany({ where: orderWhere, select: { id: true, code: true, customer_id: true, status: true, total_amount: true, settled_amount: true, received_amount: true, start_date: true, end_date: true, created_at: true, owner_user_id: true, org_id: true } }),
      this.prisma.st_settlement.findMany({ where: settlementWhere, select: { id: true, total_amount: true, status: true, period_start: true, period_end: true, confirmed_at: true } }),
      this.prisma.st_receivable.findMany({ where: { is_deleted: 0, ...receivableScope, ...orgFilter }, select: { id: true, amount: true, received_amount: true, due_date: true, status: true, customer_id: true } }),
      this.prisma.st_receipt.findMany({ where: receiptWhere, select: { id: true, amount: true, pay_at: true } }),
      this.prisma.eq_repair_order.findMany({ where: repairWhere, select: { cost_amount: true, cost_bearer: true, status: true, downtime_hours: true } }),
      this.prisma.ex_worklog.findMany({ where: worklogWhere, select: { hours: true, volume: true, biz_date: true } }),
      this.prisma.wf_task.findMany({ where: { assignee_type: user.type, assignee_id: isCustomer ? BigInt(user.customerId ?? '0') : BigInt(user.userId), created_at: { gte: start, lte: end } }, select: { status: true, created_at: true, done_at: true } }),
    ]);
    const addons = await this.prisma.so_order_addon.findMany({ where: { is_deleted: 0, order_id: { in: orders.map((o) => o.id) } }, select: { addon_type: true, amount: true, cost_amount: true, status: true } });
    // 保管权口径：以有效占用行为准归集在租设备（active_flag=1 且未退场/未取消）
    const occupationRows = orders.length
      ? await this.prisma.so_order_equipment.findMany({
          where: { is_deleted: 0, order_id: { in: orders.map((o) => o.id) }, active_flag: 1, status: { in: [...CUSTODY_OCCUPY_ROW_STATUS] } },
          select: { equipment_id: true },
        })
      : [];
    const occupiedEquipIds = new Set(occupationRows.map((r) => r.equipment_id.toString()));
    const periodOrders = orders.filter((o) => o.created_at >= start && o.created_at <= end);
    const periodReceipts = receipts.filter((r) => r.pay_at && r.pay_at >= start && r.pay_at <= end);
    const periodSettlements = settlements.filter((s) => s.period_end >= start && s.period_end <= end);
    const openReceivables = receivables.filter((r) => !['WRITTEN_OFF', 'VOID'].includes(r.status));
    const openAmount = sumDecimal(openReceivables, (r) => {
      const open = r.amount.minus(r.received_amount);
      return open.greaterThan(0) ? open : new Prisma.Decimal(0);
    });
    const overpaymentAmount = sumDecimal(openReceivables, (r) => {
      const overpaid = r.received_amount.minus(r.amount);
      return overpaid.greaterThan(0) ? overpaid : new Prisma.Decimal(0);
    });
    const receivableTotal = openReceivables.reduce((a, r) => a + Number(r.amount), 0);
    const receivedTotal = openReceivables.reduce((a, r) => a + Number(r.received_amount), 0);
    const overdueRows = openReceivables.filter((r) => r.due_date && r.due_date < new Date() && r.amount.minus(r.received_amount).greaterThan(0));
    const overdueAmount = sumDecimal(overdueRows, (r) => r.amount.minus(r.received_amount));
    const monthly = new Map<string, { orderAmount: number; orderCount: number; settleAmount: number; receiptAmount: number; hours: number }>();
    for (let i = 11; i >= 0; i -= 1) {
      const d = new Date();
      d.setDate(1);
      d.setMonth(d.getMonth() - i);
      monthly.set(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, { orderAmount: 0, orderCount: 0, settleAmount: 0, receiptAmount: 0, hours: 0 });
    }
    for (const o of orders) {
      const k = `${o.created_at.getFullYear()}-${String(o.created_at.getMonth() + 1).padStart(2, '0')}`;
      const m = monthly.get(k);
      if (m) { m.orderAmount += Number(o.total_amount); m.orderCount += 1; }
    }
    for (const s of settlements) {
      const k = `${s.period_end.getFullYear()}-${String(s.period_end.getMonth() + 1).padStart(2, '0')}`;
      const m = monthly.get(k);
      if (m && s.status === 'CONFIRMED') m.settleAmount += Number(s.total_amount);
    }
    for (const r of receipts) {
      if (!r.pay_at) continue;
      const k = `${r.pay_at.getFullYear()}-${String(r.pay_at.getMonth() + 1).padStart(2, '0')}`;
      const m = monthly.get(k);
      if (m) m.receiptAmount += Number(r.amount);
    }
    for (const w of worklogs) {
      const k = `${w.biz_date.getFullYear()}-${String(w.biz_date.getMonth() + 1).padStart(2, '0')}`;
      const m = monthly.get(k);
      if (m) m.hours += Number(w.hours ?? 0);
    }
    const customerOrderMap = new Map<string, { amount: number; count: number }>();
    for (const o of periodOrders) {
      const k = String(o.customer_id);
      const v = customerOrderMap.get(k) ?? { amount: 0, count: 0 };
      v.amount += Number(o.total_amount);
      v.count += 1;
      customerOrderMap.set(k, v);
    }
    const topCustomers = [...customerOrderMap.entries()]
      .map(([id, v]) => ({ customerId: id, name: customers.find((c) => c.id.toString() === id)?.name ?? '-', amount: v.amount.toFixed(2), count: v.count }))
      .sort((a, b) => Number(b.amount) - Number(a.amount))
      .slice(0, 10);
    const eqStatus = countBy(equipments, (e) => e.status);
    const oStatus = countBy(orders, (o) => o.status);
    const aging = [0, 30, 60, 90, 99999].slice(0, 4).map((from, i, arr) => {
      const to = arr[i + 1] ?? 99999;
      const rows = openReceivables.filter((r) => {
        const days = r.due_date ? Math.floor((Date.now() - r.due_date.getTime()) / 86400000) : 0;
        return days >= from && days < to;
      });
      return { bucket: i === 3 ? '90天以上' : `${from}-${to}天`, amount: rows.reduce((a, r) => a + Math.max(0, Number(r.amount) - Number(r.received_amount)), 0).toFixed(2), count: rows.length };
    });
    const addonMap = new Map<string, { amount: number; cost: number }>();
    for (const a of addons.filter((x) => x.status !== 'CANCELLED')) {
      const v = addonMap.get(a.addon_type) ?? { amount: 0, cost: 0 };
      v.amount += Number(a.amount);
      v.cost += Number(a.cost_amount);
      addonMap.set(a.addon_type, v);
    }
    const completed = tasks.filter((t) => t.done_at);
    const avgApprovalHours = completed.length
      ? completed.reduce((a, t) => a + (t.done_at!.getTime() - t.created_at.getTime()) / 3600000, 0) / completed.length
      : 0;
    const totalReceivable = receivableTotal || 1;
    return {
      period: { startDate: ymdCst(start), endDate: ymdCst(end) },
      kpi: {
        customerTotal: customers.length,
        newCustomers: customers.filter((c) => c.created_at >= start && c.created_at <= end).length,
        equipmentTotal: equipments.filter((e) => eligibleForUtilization(e.status)).length,
        rentingEquipment: equipments.filter((e) => occupiedEquipIds.has(e.id.toString())).length,
        idleEquipment: equipments.filter((e) => e.status === 'IDLE' && eligibleForUtilization(e.status)).length,
        equipmentUtilization: (() => {
          const eligible = equipments.filter((e) => eligibleForUtilization(e.status));
          return eligible.length ? Number((eligible.filter((e) => occupiedEquipIds.has(e.id.toString())).length / eligible.length).toFixed(4)) : 0;
        })(),
        utilizationCaliber: UTILIZATION_CALIBER,
        periodOrderCount: periodOrders.length,
        periodOrderAmount: periodOrders.reduce((a, o) => a + Number(o.total_amount), 0).toFixed(2),
        executingOrders: orders.filter((o) => ['SIGNED', 'RENTING', 'RETURNING'].includes(o.status)).length,
        periodSettlementAmount: periodSettlements.filter((s) => s.status === 'CONFIRMED').reduce((a, s) => a + Number(s.total_amount), 0).toFixed(2),
        periodReceiptAmount: periodReceipts.reduce((a, r) => a + Number(r.amount), 0).toFixed(2),
        openReceivable: openAmount.toFixed(2),
        overpaymentAmount: overpaymentAmount.toFixed(2),
        overdueAmount: overdueAmount.toFixed(2),
        overdueCount: overdueRows.length,
        collectionRate: receivableTotal > 0 ? Number((receivedTotal / receivableTotal).toFixed(4)) : 0,
        repairCost: repairs.reduce((a, r) => a + Number(r.cost_amount), 0).toFixed(2),
        downtimeHours: repairs.reduce((a, r) => a + Number(r.downtime_hours ?? 0), 0).toFixed(1),
        totalHours: worklogs.reduce((a, w) => a + Number(w.hours ?? 0), 0).toFixed(1),
        totalVolume: worklogs.reduce((a, w) => a + Number(w.volume ?? 0), 0).toFixed(1),
        avgApprovalHours: avgApprovalHours.toFixed(1),
        pendingTasks: tasks.filter((t) => t.status === 'PENDING').length,
      },
      monthly: [...monthly.entries()].map(([month, v]) => ({ month, ...v, orderAmount: v.orderAmount.toFixed(2), settleAmount: v.settleAmount.toFixed(2), receiptAmount: v.receiptAmount.toFixed(2), hours: v.hours.toFixed(1) })),
      equipmentStatus: Object.entries(eqStatus).map(([status, count]) => ({ status, count })),
      orderStatus: Object.entries(oStatus).map(([status, count]) => ({ status, count })),
      ownership: [
        { name: '自有设备', value: equipments.filter((e) => e.ownership_type === 'OWN').length },
        { name: '转租设备', value: equipments.filter((e) => e.ownership_type !== 'OWN').length },
      ],
      category: Object.entries(countBy(equipments, (e) => e.category)).map(([name, value]) => ({ name, value })),
      topCustomers,
      topEquipment: equipments.slice(0, 8).map((e) => ({ code: e.code, name: e.name, brand: e.brand, model: e.model, status: e.status })),
      aging,
      addons: [...addonMap.entries()].map(([type, v]) => ({ type, amount: v.amount.toFixed(2), cost: v.cost.toFixed(2), gross: (v.amount - v.cost).toFixed(2) })),
      orgPerformance: await this.orgPerformance(periodOrders, customers, equipments, occupiedEquipIds, query.orgId),
    };
  }

  private async orgPerformance(orders: Array<{ org_id: bigint; total_amount: Prisma.Decimal }>, customers: Array<{ org_id: bigint }>, equipments: Array<{ id: bigint; org_id: bigint; status: string }>, occupiedEquipIds: Set<string>, orgId?: string) {
    const orgs = await this.prisma.sys_org.findMany({ where: { is_deleted: 0, ...(orgId ? { id: BigInt(orgId) } : {}) }, select: { id: true, name: true, level: true } });
    return orgs
      .map((o) => {
        const os = orders.filter((x) => x.org_id === o.id);
        const eqs = equipments.filter((x) => x.org_id === o.id);
        return {
          orgId: o.id.toString(),
          name: o.name,
          level: o.level,
          orderCount: os.length,
          orderAmount: os.reduce((a, x) => a + Number(x.total_amount), 0).toFixed(2),
          customerCount: customers.filter((c) => c.org_id === o.id).length,
          equipmentCount: eqs.filter((e) => eligibleForUtilization(e.status)).length,
          utilization: (() => {
            const eligible = eqs.filter((e) => eligibleForUtilization(e.status));
            return eligible.length ? Number((eligible.filter((e) => occupiedEquipIds.has(e.id.toString())).length / eligible.length).toFixed(4)) : 0;
          })(),
        };
      })
      .filter((o) => o.orderCount || o.customerCount || o.equipmentCount)
      .sort((a, b) => Number(b.orderAmount) - Number(a.orderAmount));
  }

  async alerts(user: UserContext, orgId?: string) {
    const isCustomer = user.type === 'CUSTOMER';
    if (isCustomer && orgId) throw BizException.param('客户账号不支持组织筛选');
    if (orgId) await this.scope.assertOrg(user, orgId);
    const orgFilter = orgId && !isCustomer ? { org_id: BigInt(orgId) } : {};
    const equipmentIds = await this.scope.equipmentIds(user);
    const canFinance = user.isSuper || user.perms.includes('*') || user.perms.includes('report:finance');
    const receivableWhere = isCustomer
      ? { customer_id: BigInt(user.customerId ?? '0'), is_deleted: 0 }
      : { is_deleted: 0, ...(await this.scope.where(user, { ownerField: null, selfAsOrg: true })), ...orgFilter };
    const contractWhere = isCustomer
      ? { customer_id: BigInt(user.customerId ?? '0'), is_deleted: 0 }
      : { is_deleted: 0, ...(await this.scope.where(user, { ownerField: null, selfAsOrg: true })), ...orgFilter };
    const now = new Date();
    const [certs, receivables, contracts, maintenances, idle, eqCodes] = await Promise.all([
      this.prisma.eq_cert.findMany({ where: { is_deleted: 0, equipment_id: { in: equipmentIds }, expire_date: { lte: new Date(Date.now() + 30 * 86400000) } }, take: 50 }),
      canFinance ? this.prisma.st_receivable.findMany({ where: { ...receivableWhere, due_date: { lt: now }, status: { notIn: ['WRITTEN_OFF', 'VOID', 'PAID'] } }, take: 50, orderBy: { due_date: 'asc' } }) : [],
      this.prisma.ct_contract.findMany({ where: { ...contractWhere, status: { in: ['SIGNED', 'PERFORMING'] }, end_date: { lte: new Date(Date.now() + 60 * 86400000) } }, take: 50 }),
      this.prisma.eq_maintenance_plan.findMany({ where: { is_deleted: 0, equipment_id: { in: equipmentIds }, status: 'ENABLED', next_due_at: { lte: new Date(Date.now() + 14 * 86400000) } }, take: 50 }),
      this.prisma.eq_idle_gap.findMany({ where: { equipment_id: { in: equipmentIds }, end_date: { gte: new Date(Date.now() - 30 * 86400000) } }, take: 50 }),
      this.prisma.eq_equipment.findMany({ where: { is_deleted: 0, id: { in: equipmentIds } }, select: { id: true, code: true } }),
    ]);
    return {
      certs: certs.map((c) => {
        const code = eqCodes.find((e) => e.id === c.equipment_id)?.code ?? '';
        return { type: 'CERT', level: c.expire_date && c.expire_date < now ? 'DANGER' : 'WARNING', title: `${code} ${certTypeLabel(c.cert_type)} 到期`, date: c.expire_date };
      }),
      receivables: receivables.map((r) => ({ type: 'RECEIVABLE', level: 'DANGER', title: `应收 ${r.code} 逾期`, amount: r.amount.toFixed(2), date: r.due_date })),
      contracts: contracts.map((c) => ({ type: 'CONTRACT', level: 'WARNING', title: `合同 ${c.code} 即将到期`, date: c.end_date })),
      maintenance: maintenances.map((m) => ({ type: 'MAINTENANCE', level: 'WARNING', title: `保养计划 ${m.plan_name} 到期`, date: m.next_due_at })),
      idle: idle.map((g) => ({ type: 'IDLE', level: 'INFO', title: `设备空档 ${g.days} 天`, date: g.start_date })),
    };
  }


  async customerStatement(customerId: bigint, query: { startDate?: string; endDate?: string }, user: UserContext) {
    const { start, end } = range(query);
    await this.scope.assertCustomer(user, customerId);
    const customer = await this.prisma.crm_customer.findFirst({ where: { id: customerId, is_deleted: 0 } });
    if (!customer) throw BizException.notFound('客户不存在');
    if (user.type !== 'CUSTOMER') await this.scope.assertOrg(user, customer.org_id);
    const [orders, receivables, receipts, settlements] = await Promise.all([
      this.prisma.so_order.findMany({ where: { customer_id: customerId, is_deleted: 0 } }),
      this.prisma.st_receivable.findMany({ where: { customer_id: customerId, is_deleted: 0, created_at: { lte: end } } }),
      this.prisma.st_receipt.findMany({ where: { customer_id: customerId, is_deleted: 0, pay_at: { gte: start, lte: end } } }),
      this.prisma.st_settlement.findMany({ where: { is_deleted: 0, period_end: { gte: start, lte: end }, order_id: { in: await this.prisma.so_order.findMany({ where: { customer_id: customerId, is_deleted: 0 }, select: { id: true } }).then((r) => r.map((x) => x.id)) } } }),
    ]);
    return {
      customerId: customerId.toString(),
      period: { start, end },
      orderAmount: orders.reduce((a, o) => a + Number(o.total_amount), 0).toFixed(2),
      settlementAmount: settlements.reduce((a, s) => a + Number(s.total_amount), 0).toFixed(2),
      receivableAmount: receivables.reduce((a, r) => a + Number(r.amount), 0).toFixed(2),
      receivedAmount: receipts.reduce((a, r) => a + Number(r.amount), 0).toFixed(2),
      openAmount: receivables.reduce((a, r) => a + Number(r.amount.minus(r.received_amount)), 0).toFixed(2),
      orders: orders.map((o) => ({ id: o.id.toString(), code: o.code, status: o.status, totalAmount: o.total_amount.toFixed(2) })),
    };
  }
}

@ApiTags('报表')
@Controller('reports')
export class ReportController {
  constructor(
    private readonly service: ReportService,
    private readonly custom: ReportCustomService,
  ) {}

  @Get('catalog')
  @Perm('report:dashboard')
  @ApiOperation({ summary: '报表组件目录（按权限裁剪）' })
  catalog(@CurrentUser() user: UserContext) {
    return this.custom.catalog(user);
  }

  @Get('data')
  @Perm('report:dashboard')
  @ApiOperation({ summary: '按组件返回看板数据（服务端字段级裁剪）' })
  data(@Query() query: { widgets?: string; startDate?: string; endDate?: string; orgId?: string }, @CurrentUser() user: UserContext) {
    return this.custom.data(user, query);
  }

  @Post('export')
  @Perm('report:dashboard')
  @ApiOperation({ summary: '导出报表（按权限裁剪并记录审计）' })
  export(@Body() body: { widgets?: string; startDate?: string; endDate?: string; orgId?: string }, @CurrentUser() user: UserContext) {
    return this.custom.exportData(user, body);
  }

  @Get('dashboards')
  @Perm('report:dashboard')
  @ApiOperation({ summary: '我的/组织看板列表' })
  dashboards(@CurrentUser() user: UserContext) {
    return this.custom.dashboards(user);
  }

  @Post('dashboards')
  @Perm('report:dashboard')
  @ApiOperation({ summary: '保存个人看板' })
  createDashboard(@Body() body: Record<string, any>, @CurrentUser() user: UserContext) {
    return this.custom.saveDashboard(user, body);
  }

  @Put('dashboards/:id')
  @Perm('report:dashboard')
  @ApiOperation({ summary: '更新看板' })
  updateDashboard(@Param('id') id: string, @Body() body: Record<string, any>, @CurrentUser() user: UserContext) {
    return this.custom.saveDashboard(user, body, id);
  }

  @Delete('dashboards/:id')
  @Perm('report:dashboard')
  @ApiOperation({ summary: '删除看板' })
  removeDashboard(@Param('id') id: string, @CurrentUser() user: UserContext) {
    return this.custom.removeDashboard(user, id);
  }

  @Get('charts')
  @Perm('report:dashboard')
  @ApiOperation({ summary: '自定义图表列表' })
  charts(@CurrentUser() user: UserContext) {
    return this.custom.catalog(user).then((c) => c.charts);
  }

  @Post('charts')
  @Perm('report:chart:manage')
  @ApiOperation({ summary: '新建自定义图表' })
  createChart(@Body() body: Record<string, any>, @CurrentUser() user: UserContext) {
    return this.custom.saveChart(user, body);
  }

  @Put('charts/:id')
  @Perm('report:chart:manage')
  @ApiOperation({ summary: '更新自定义图表' })
  updateChart(@Param('id') id: string, @Body() body: Record<string, any>, @CurrentUser() user: UserContext) {
    return this.custom.saveChart(user, body, id);
  }

  @Delete('charts/:id')
  @Perm('report:chart:manage')
  @ApiOperation({ summary: '删除自定义图表' })
  removeChart(@Param('id') id: string, @CurrentUser() user: UserContext) {
    return this.custom.removeChart(user, id);
  }

  @Get('charts/:id/data')
  @Perm('report:dashboard')
  @ApiOperation({ summary: '执行自定义图表' })
  chartData(@Param('id') id: string, @Query() query: { startDate?: string; endDate?: string; orgId?: string }, @CurrentUser() user: UserContext) {
    return this.custom.chartData(user, id, query);
  }

  @Post('query')
  @Perm('report:chart:manage')
  @ApiOperation({ summary: '预览自定义图表（维度/度量组合）' })
  queryChart(@Body() body: Record<string, any>, @Query() query: { startDate?: string; endDate?: string; orgId?: string }, @CurrentUser() user: UserContext) {
    return this.custom.queryChart(user, body, query);
  }

  @Post('crosstab')
  @Perm('report:dashboard')
  @ApiOperation({ summary: '多维交叉表（行/列维度 + 度量，含合计行列）' })
  crossTable(@Body() body: Record<string, any>, @Query() query: { startDate?: string; endDate?: string; orgId?: string }, @CurrentUser() user: UserContext) {
    return this.custom.crossTable(user, body, query);
  }

  @Post('drilldown')
  @Perm('report:dashboard')
  @ApiOperation({ summary: '汇总单元格下钻明细（继承权限、字段裁剪与范围）' })
  drilldown(@Body() body: Record<string, any>, @Query() query: { startDate?: string; endDate?: string; orgId?: string }, @CurrentUser() user: UserContext) {
    return this.custom.drilldown(user, body, query);
  }

  @Get('export.xlsx')
  @Perm('report:dashboard')
  @ApiOperation({ summary: 'XLSX 导出（明细 + 口径说明 + 生成信息，base64）' })
  exportXlsx(@Query() query: { widgets?: string; startDate?: string; endDate?: string; orgId?: string }, @CurrentUser() user: UserContext) {
    return this.custom.exportWorkbook(user, query);
  }

  /** RT-07-04：旧报表接口已收敛到 /reports/data 与 /reports/charts/:id/data；下列路由仅保留兼容并返回弃用提示。 */
  private deprecated<T>(data: T) {
    return { deprecated: true, sunset: 'R17', message: '旧报表接口已收敛，请改用 /reports/data 或 /reports/charts/:id/data', data };
  }

  @Get('overview')
  @Perm('report:finance')
  @ApiOperation({ deprecated: true, summary: '【弃用】经营总览，请改用 /reports/data' })
  overview(@Query() query: { startDate?: string; endDate?: string; orgId?: string }, @CurrentUser() user: UserContext) {
    return this.deprecated(this.service.overview(query, user));
  }

  @Get('alerts')
  @Perm('report:dashboard')
  @ApiOperation({ summary: '经营预警（证照/应收/合同/保养/空档）' })
  alerts(@Query() query: { orgId?: string }, @CurrentUser() user: UserContext) {
    return this.service.alerts(user, query.orgId);
  }

  @Get('dashboard')
  @Perm('report:dashboard')
  @ApiOperation({ summary: '工作台' })
  dashboard(@CurrentUser() user: UserContext) {
    return this.service.dashboard(user);
  }

  @Get('rental-rate')
  @Perm('report:rental')
  @ApiOperation({ deprecated: true, summary: '【弃用】出租率，请改用 /reports/data' })
  rental(@Query() query: { startDate?: string; endDate?: string }, @CurrentUser() user: UserContext) {
    return this.deprecated(this.service.rentalRate(query, user));
  }

  @Get('equipment-profit')
  @Perm('report:profit')
  @ApiOperation({ deprecated: true, summary: '【弃用】单机毛利，请改用 /reports/data' })
  profit(@Query() query: { startDate?: string; endDate?: string }, @CurrentUser() user: UserContext) {
    return this.deprecated(this.service.equipmentProfit(query, user));
  }

  @Get('idle-gaps')
  @Perm('report:idle')
  @ApiOperation({ deprecated: true, summary: '【弃用】空档统计，请改用 /reports/data' })
  idle(@Query() query: { startDate?: string; endDate?: string }, @CurrentUser() user: UserContext) {
    return this.deprecated(this.service.idleGaps(query, user));
  }

  @Get('sales-performance')
  @Perm('report:sales')
  @ApiOperation({ deprecated: true, summary: '【弃用】业务员业绩，请改用 /reports/data' })
  sales(@Query() query: { startDate?: string; endDate?: string }, @CurrentUser() user: UserContext) {
    return this.deprecated(this.service.salesPerformance(query, user));
  }

  @Get('order-trend')
  @Perm('report:order')
  @ApiOperation({ deprecated: true, summary: '【弃用】订单趋势，请改用 /reports/data' })
  trend(@CurrentUser() user: UserContext) {
    return this.deprecated(this.service.orderTrend(user));
  }

  @Get('downtime')
  @Perm('report:downtime')
  @ApiOperation({ deprecated: true, summary: '【弃用】停机与维修统计，请改用 /reports/data' })
  downtime(@Query() query: { startDate?: string; endDate?: string }, @CurrentUser() user: UserContext) {
    return this.deprecated(this.service.downtime(query, user));
  }
}

@Module({
  controllers: [ReportController],
  providers: [ReportService, ReportCustomService, { provide: 'REPORT_SERVICE', useExisting: ReportService }],
  exports: [ReportService, ReportCustomService],
})
export class ReportModule {}
