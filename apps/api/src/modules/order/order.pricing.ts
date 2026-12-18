import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { estimateOrderAmount, type AddonInput, type EquipmentRentInput } from '@equiphare/shared';
import type { PrismaService } from '../../common/prisma/prisma.module';
import { clauseMap, clauseOptions, type ClauseOptions } from '../../common/clauses';
import { fromDate } from '../../common/utils/id';

type Tx = Prisma.TransactionClient | PrismaService;

type ItemLike = {
  id: bigint;
  equipment_id: bigint;
  start_date: Date;
  end_date: Date | null;
  rent_type: string;
  unit_price: Prisma.Decimal;
};

type AddonLike = {
  id: bigint;
  order_equipment_id: bigint | null;
  name: string;
  price_type: string;
  unit_price: Prisma.Decimal;
  quantity: Prisma.Decimal;
};

export function dateStr(d: Date | null | undefined): string {
  return fromDate(d) ?? '';
}

/** 客户可见的价格政策：客户专属优先，其次通用政策；仅在生效期内。 */
export async function loadCustomerPricePolicies(
  db: Tx,
  customerId: bigint,
  now = new Date(),
): Promise<Array<Record<string, unknown>>> {
  return (await db.ct_price_policy.findMany({
    where: {
      status: 'ENABLED',
      AND: [
        { OR: [{ customer_id: customerId }, { customer_id: null }] },
        { OR: [{ effective_from: null }, { effective_from: { lte: now } }] },
        { OR: [{ effective_to: null }, { effective_to: { gte: now } }] },
      ],
    },
    orderBy: { id: 'desc' },
  })) as unknown as Array<Record<string, unknown>>;
}

/** 设备单价：客户专属政策优先，其次通用政策；未配置返回 null（客户不得自行定价）。 */
export function resolveEquipmentPrice(
  policies: Array<Record<string, unknown>>,
  eq: { category: string; model: string | null },
  rentType: string,
  customerId: bigint,
): Prisma.Decimal | null {
  const candidates = policies.filter((p) => {
    if (p.rent_type !== rentType) return false;
    const pid = p.customer_id === null || p.customer_id === undefined ? null : String(p.customer_id);
    if (pid !== null && pid !== String(customerId)) return false;
    if (p.category && p.category === 'ADDON') return false;
    if (p.category && p.category !== eq.category) return false;
    if (p.model && p.model !== eq.model) return false;
    return true;
  });
  candidates.sort((a, b) => Number(b.customer_id !== null && b.customer_id !== undefined) - Number(a.customer_id !== null && a.customer_id !== undefined) || Number(!!b.model) - Number(!!a.model));
  const hit = candidates[0];
  return hit ? new Prisma.Decimal(hit.unit_price as Prisma.Decimal) : null;
}

/** 附加服务单价：按服务类型匹配 ADDON + FIXED 政策，客户专属优先。 */
export function resolveAddonPrice(
  policies: Array<Record<string, unknown>>,
  addonType: string,
  customerId: bigint,
): Prisma.Decimal | null {
  const hit = policies
    .filter((p) => p.category === 'ADDON' && p.model === addonType && p.rent_type === 'FIXED')
    .sort((a, b) => Number(b.customer_id !== null && b.customer_id !== undefined) - Number(a.customer_id !== null && a.customer_id !== undefined))[0];
  void customerId;
  return hit ? new Prisma.Decimal(hit.unit_price as Prisma.Decimal) : null;
}

/**
 * 订单总额 = 按计划租期整段结算的小计（与结算引擎同一函数）。
 * hour/shift 租未配置保底工时时按 0 估算（按实结算），避免出现「单价 × 天数」这种无业务意义的总额。
 */
export function estimateTotal(
  items: ItemLike[],
  addons: AddonLike[],
  opts: ClauseOptions,
  period?: { start: Date; end: Date },
): string {
  if (!items.length) return '0.00';
  const start = period?.start ?? items.reduce((min, i) => (i.start_date < min ? i.start_date : min), items[0].start_date);
  const end = period?.end ?? items.reduce((max, i) => ((i.end_date ?? i.start_date) > max ? (i.end_date ?? i.start_date) : max), items[0].start_date);
  const equipments: EquipmentRentInput[] = items.map((i) => ({
    orderEquipmentId: i.id.toString(),
    equipmentId: i.equipment_id.toString(),
    startDate: dateStr(i.start_date),
    endDate: dateStr(i.end_date ?? end),
    rentType: i.rent_type as EquipmentRentInput['rentType'],
    unitPrice: i.unit_price.toFixed(2),
    dayBase: opts.dayBase,
    hoursPerShift: opts.hoursPerShift,
    minHoursPerDay: opts.minHoursPerDay,
    bottom: opts.bottomHours
      ? { basis: 'HOUR' as const, qty: opts.bottomHours, overPrice: opts.overPriceHour ?? '0' }
      : opts.bottomVolume
        ? { basis: 'VOLUME' as const, qty: opts.bottomVolume, overPrice: opts.overPriceVolume ?? '0' }
        : undefined,
    stopFree: { mode: opts.stopMode, thresholdDays: opts.stopThresholdDays },
  }));
  const addonInputs: AddonInput[] = addons.map((a) => ({
    code: a.id.toString(),
    name: a.name,
    orderEquipmentId: a.order_equipment_id?.toString(),
    priceType: a.price_type as AddonInput['priceType'],
    unitPrice: a.unit_price.toFixed(2),
    quantity: a.quantity.toFixed(2),
  }));
  const estimate = estimateOrderAmount({
    periodStart: dateStr(start),
    periodEnd: dateStr(end),
    equipments,
    addons: addonInputs,
    tax: { rate: opts.taxRate, inclusive: opts.taxInclusive },
  });
  // 订单/合同金额使用价税合计，与结算应收口径保持一致。
  return estimate.totalAmount;
}

/** 读取最近一份条款快照中的 clauses（变更/提交时沿用） */
export async function latestClauses(tx: Tx, orderId: bigint): Promise<unknown> {
  const snapshot = await tx.so_order_clause_snapshot.findFirst({ where: { order_id: orderId }, orderBy: { version: 'desc' } });
  const snap = snapshot?.snapshot as Record<string, unknown> | null;
  return snap?.clauses ?? [];
}

/**
 * 生成并落库新的条款快照版本（docs/03 4.2：订单首次提交审批前、每次变更审批通过后各生成一版）。
 * 快照内容冻结当时的设备行、附加服务与条款；后续结算只读快照，不回查模板。
 */
export async function refreshSnapshot(tx: Tx, orderId: bigint, userId: bigint, clauses?: unknown): Promise<bigint> {
  const order = await tx.so_order.findUniqueOrThrow({ where: { id: orderId } });
  const [items, addons] = await Promise.all([
    tx.so_order_equipment.findMany({ where: { order_id: orderId, is_deleted: 0 }, orderBy: { id: 'asc' } }),
    tx.so_order_addon.findMany({ where: { order_id: orderId, is_deleted: 0 }, orderBy: { id: 'asc' } }),
  ]);
  const carryClauses = clauses ?? (await latestClauses(tx, orderId));
  // BUILD-03：冻结源档案指纹（客户、设备档案、价格政策），模板政策后续变更不回改历史快照
  const equipmentRefs = await tx.eq_equipment.findMany({
    where: { id: { in: [...new Set(items.map((i) => i.equipment_id))] } },
    select: { id: true, code: true, updated_at: true },
  });
  const snapshot = {
    version: 0,
    generatedAt: new Date().toISOString(),
    generatedBy: userId.toString(),
    source: {
      customerId: order.customer_id?.toString() ?? null,
      templateId: null,
      pricePolicyFrozen: true,
      equipmentArchive: equipmentRefs.map((e) => ({ id: e.id.toString(), code: e.code, archivedAt: e.updated_at.toISOString() })),
    },
    orderBase: { rentType: order.rent_type, startDate: dateStr(order.start_date), endDate: dateStr(order.end_date), depositAmount: order.deposit_amount.toFixed(2) },
    clauses: carryClauses,
    items: items.map((i) => ({
      id: i.id.toString(),
      equipmentId: i.equipment_id.toString(),
      rentType: i.rent_type,
      unitPrice: i.unit_price.toFixed(2),
      startDate: dateStr(i.start_date),
      endDate: dateStr(i.end_date),
    })),
    addons: addons.map((a) => ({
      id: a.id.toString(),
      addonType: a.addon_type,
      name: a.name,
      priceType: a.price_type,
      unitPrice: a.unit_price.toFixed(2),
      quantity: a.quantity.toFixed(2),
    })),
  };
  const last = await tx.so_order_clause_snapshot.findFirst({ where: { order_id: orderId }, orderBy: { version: 'desc' }, select: { version: true } });
  snapshot.version = (last?.version ?? 0) + 1;
  const hash = createHash('sha256').update(JSON.stringify({ clauses: snapshot.clauses, items: snapshot.items, addons: snapshot.addons })).digest('hex');
  const created = await tx.so_order_clause_snapshot.create({
    data: {
      order_id: orderId,
      version: snapshot.version,
      snapshot: snapshot as Prisma.InputJsonValue,
      hash,
      created_by: userId,
    },
  });
  await tx.so_order.update({ where: { id: orderId }, data: { clause_snapshot_id: created.id } });
  return created.id;
}

/** 条款快照里的 clauses（给订单详情展示与结算使用） */
export function snapshotClauses(snapshot: unknown): unknown {
  const snap = snapshot as Record<string, unknown> | null;
  return snap?.clauses ?? [];
}

export { clauseMap, clauseOptions };
