import { Prisma } from '@prisma/client';
import type { SettlementInput } from '@equiphare/shared';
import { PrismaService } from '../../common/prisma/prisma.module';
import { BizException } from '../../common/errors/biz.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { clauseMap, orderClauseOptions } from '../../common/clauses';
import { fromDate } from '../../common/utils/id';

export interface SettlementInputResult {
  input: SettlementInput;
  opts: { taxRate: string; taxInclusive: boolean; paymentDays: number; stopThresholdDays?: number };
  warnings: string[];
}

const ONE_TIME_ADDON_TYPES = new Set(['FIXED', 'PER_QTY']);
const BILLED_SOURCE_TYPES = ['ADDON', 'SERVICE_REQUEST', 'REPAIR_ORDER'] as const;

/**
 * 组装结算输入：条款快照 + 实际进退场日期 + 已确认工时 + 停机免责 + 附加服务 + 客户承担费用。
 * 一次性费用、服务费、维修赔偿均通过“已生成的有效结算明细”去重，避免跨周期重复计费。
 */
export async function buildSettlementInput(prisma: PrismaService, orderId: bigint, periodStart: Date, periodEnd: Date): Promise<SettlementInputResult> {
  const warnings: string[] = [];
  if (periodEnd < periodStart) {
    throw new BizException(ErrorCode.ORDER_DATE_INVALID, '结算区间起止日期倒置，请检查后重试');
  }
  if (periodEnd > new Date()) {
    // 未来日期按保守提示处理，不阻断生成草稿；正式确认前需人工复核
    warnings.push('结算区间包含未来日期，金额为估算结果，请人工复核');
  }
  const order = await prisma.so_order.findFirst({ where: { id: orderId, is_deleted: 0 } });
  if (!order) throw BizException.notFound('订单不存在');
  const items = await prisma.so_order_equipment.findMany({ where: { order_id: orderId, is_deleted: 0 } });
  if (!items.length) throw new BizException(ErrorCode.ORDER_NO_EQUIPMENT, '订单无设备，无法结算');
  const snapshot = await prisma.so_order_clause_snapshot.findFirst({ where: { order_id: orderId }, orderBy: { version: 'desc' } });
  const clauses = (snapshot?.snapshot as Record<string, unknown> | null)?.clauses ?? [];
  clauseMap(clauses);
  const opts = await orderClauseOptions(prisma, orderId, clauses);
  const periodEndDay = new Date(Date.UTC(periodEnd.getUTCFullYear(), periodEnd.getUTCMonth(), periodEnd.getUTCDate()));
  const afterPeriodDay = new Date(periodEndDay.getTime() + 24 * 3600 * 1000);

  const [logs, repairs, serviceRequests, addonRows, validSettlements] = await Promise.all([
    prisma.ex_worklog.findMany({ where: { order_id: orderId, is_deleted: 0, status: 'CONFIRMED', biz_date: { gte: periodStart, lte: periodEnd } } }),
    prisma.eq_repair_order.findMany({
      where: { order_id: orderId, is_deleted: 0, judge_result: 'APPROVED', occurred_at: { lte: periodEnd } },
    }),
    prisma.ex_service_request.findMany({
      where: { order_id: orderId, is_deleted: 0, status: 'FINISHED', bearer: 'CUSTOMER', amount: { gt: 0 }, finished_at: { lte: periodEnd } },
    }),
    prisma.so_order_addon.findMany({ where: { order_id: orderId, is_deleted: 0, status: 'ACTIVE' } }),
    prisma.st_settlement.findMany({ where: { order_id: orderId, is_deleted: 0, status: { not: 'VOID' } }, select: { id: true } }),
  ]);

  // BUILD-05：争议未关闭的计量不得进入结算
  const openDisputes = await prisma.ex_worklog_dispute.findMany({
    where: { status: 'OPEN' },
    select: { worklog_id: true },
  });
  const disputedWorklogIds = new Set(openDisputes.map((d) => d.worklog_id));
  const billableLogs = logs.filter((log) => !disputedWorklogIds.has(log.id));

  const billedLines = validSettlements.length
    ? await prisma.st_settlement_line.findMany({
        where: { settlement_id: { in: validSettlements.map((s) => s.id) }, source_biz_type: { in: [...BILLED_SOURCE_TYPES] } },
        select: { source_biz_type: true, source_biz_id: true },
      })
    : [];
  const billedSources = new Set(billedLines.map((l) => `${l.source_biz_type}:${l.source_biz_id?.toString() ?? ''}`));
  const isBilled = (type: string, id: bigint | string) => billedSources.has(`${type}:${id.toString()}`);

  const downtimeRepairs = repairs.filter((r) => r.cost_bearer !== 'CUSTOMER' && (r.downtime_hours ?? new Prisma.Decimal(0)).greaterThan(0));
  const customerRepairs = repairs.filter((r) => r.cost_bearer === 'CUSTOMER' && (r.cost_amount ?? new Prisma.Decimal(0)).greaterThan(0) && !isBilled('REPAIR_ORDER', r.id));
  const billableServices = serviceRequests.filter((s) => !isBilled('SERVICE_REQUEST', s.id));

  const equipments = items.map((item) => {
    const factsMap = new Map<string, { hours: Prisma.Decimal; volume: Prisma.Decimal; freeHours: Prisma.Decimal }>();
    const periodOf = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    // 未实际进场不计租；未退场则计到本周期末，超期占用不会因计划退租日而漏计。
    const billStart = item.in_at ?? afterPeriodDay;
    const billEnd = item.out_at ?? periodEndDay;
    if (!item.in_at) warnings.push(`设备行 ${item.id} 尚未进场，本周期不计租金`);
    if (!item.out_at && item.end_date && item.end_date < periodEndDay) warnings.push(`设备行 ${item.id} 已超过计划退租日但未完成退场，租金暂计至本周期末`);
    if (billStart <= periodEndDay && billEnd >= periodStart) {
      for (const log of billableLogs) {
        if (log.order_equipment_id !== item.id || !log.biz_date || log.biz_date < billStart || log.biz_date > billEnd) continue;
        const key = periodOf(log.biz_date);
        const cur = factsMap.get(key) ?? { hours: new Prisma.Decimal(0), volume: new Prisma.Decimal(0), freeHours: new Prisma.Decimal(0) };
        cur.hours = cur.hours.plus(log.hours ?? 0);
        cur.volume = cur.volume.plus(log.volume ?? 0);
        cur.freeHours = cur.freeHours.plus(log.stop_hours ?? 0);
        factsMap.set(key, cur);
      }
      for (const r of downtimeRepairs) {
        const occurredAt = r.occurred_at;
        if (r.equipment_id !== item.equipment_id || !occurredAt || occurredAt < billStart || occurredAt > billEnd) continue;
        const key = periodOf(occurredAt);
        const cur = factsMap.get(key) ?? { hours: new Prisma.Decimal(0), volume: new Prisma.Decimal(0), freeHours: new Prisma.Decimal(0) };
        cur.freeHours = cur.freeHours.plus(r.downtime_hours ?? 0);
        factsMap.set(key, cur);
      }
    }

    return {
      orderEquipmentId: item.id.toString(),
      equipmentId: item.equipment_id.toString(),
      startDate: fromDate(billStart) ?? '',
      endDate: fromDate(billEnd) ?? '',
      rentType: item.rent_type as 'MONTH' | 'DAY' | 'HOUR' | 'SHIFT' | 'VOLUME' | 'TON_KM',
      unitPrice: item.unit_price.toFixed(2),
      dayBase: opts.dayBase,
      hoursPerShift: opts.hoursPerShift,
      minHoursPerDay: opts.minHoursPerDay,
      bottom: opts.bottomHours
        ? { basis: 'HOUR' as const, qty: opts.bottomHours, overPrice: opts.overPriceHour ?? '0' }
        : opts.bottomVolume
          ? { basis: 'VOLUME' as const, qty: opts.bottomVolume, overPrice: opts.overPriceVolume ?? '0' }
          : undefined,
      stopFree: { mode: opts.stopMode, thresholdDays: opts.stopThresholdDays },
      facts: [...factsMap.entries()].map(([month, v]) => ({
        month,
        hours: v.hours.toFixed(2),
        volume: v.volume.toFixed(2),
        freeHours: v.freeHours.toNumber(),
        freeDays: v.freeHours.dividedBy(24).toDecimalPlaces(2).toNumber(),
      })),
    };
  });

  const addons = addonRows
    .filter((a) => {
      if (!ONE_TIME_ADDON_TYPES.has(a.price_type)) return true;
      return !isBilled('ADDON', a.id);
    })
    .map((a) => ({
      code: a.id.toString(),
      name: a.name,
      orderEquipmentId: a.order_equipment_id?.toString(),
      priceType: a.price_type as 'FIXED' | 'PER_MONTH' | 'PER_DAY' | 'PER_HOUR' | 'PER_SHIFT' | 'PER_LITER' | 'PER_KM' | 'PER_QTY',
      unitPrice: a.unit_price.toFixed(2),
      quantity: a.quantity?.toFixed(2),
    }));

  // 客户责任维修与客户承担服务费是“应收加计”，不是冲减客户租金；
  // 我司承担维修通过停机免责条款处理，不再生成客户账单扣减行，避免双重补偿。
  const charges: NonNullable<SettlementInput['deductions']> = [
    ...customerRepairs.map((r) => ({
      name: `客户责任维修赔偿：${r.fault_desc?.slice(0, 20) ?? r.code}`,
      amount: (r.cost_amount ?? new Prisma.Decimal(0)).toFixed(2),
      direction: 'CHARGE' as const,
      itemType: 'CHARGE' as const,
      sourceBizType: 'REPAIR_ORDER',
      sourceBizId: r.id.toString(),
      reason: r.judge_remark ?? undefined,
    })),
    ...billableServices.map((s) => ({
      name: `客户承担服务费：${s.request_type} ${s.code}`,
      amount: s.amount.toFixed(2),
      direction: 'CHARGE' as const,
      itemType: 'CHARGE' as const,
      sourceBizType: 'SERVICE_REQUEST',
      sourceBizId: s.id.toString(),
      reason: s.content?.slice(0, 100),
    })),
  ];

  return {
    input: {
      orderId: orderId.toString(),
      periodStart: fromDate(periodStart) ?? periodStart.toISOString().slice(0, 10),
      periodEnd: fromDate(periodEndDay) ?? periodEndDay.toISOString().slice(0, 10),
      equipments,
      addons,
      deductions: charges.filter((d) => new Prisma.Decimal(d.amount).greaterThan(0)),
      tax: { rate: opts.taxRate, inclusive: opts.taxInclusive },
    },
    opts,
    warnings,
  };
}
