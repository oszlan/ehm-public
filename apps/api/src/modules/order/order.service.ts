import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.module';
import { ScopeService } from '../../common/security/scope.service';
import { FieldPermissionService } from '../../common/security/field-permission.service';
import { NumberService } from '../../common/number/number.service';
import { BizException } from '../../common/errors/biz.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { UserContext } from '../../common/auth/user-context';
import { pageResult, type PageQueryDto } from '../../common/dto/page.dto';
import { toDecimalString } from '../../common/dto/validators';
import { clauseOptions, ensureSafetyClause, orderClauseOptions } from '../../common/clauses';
import { toDate, fromDate, daysBetween } from '../../common/utils/id';
import { estimateTotal, loadCustomerPricePolicies, resolveAddonPrice, resolveEquipmentPrice } from './order.pricing';
import { CreditService } from './credit.service';
import { MetricsService } from '../../common/metrics/metrics.service';
import { normalizeSettleMode } from '@equiphare/shared';
import type { CreateOrderDto, UpdateOrderDto } from './order.dto';

export const ORDER_STATUS: Record<string, string[]> = {
  DRAFT: ['SUBMITTED', 'CANCELLED'],
  SUBMITTED: ['APPROVING', 'REJECTED', 'CANCELLED'],
  APPROVING: ['APPROVED', 'REJECTED', 'CANCELLED'],
  APPROVED: ['SIGNED', 'CANCELLED'],
  SIGNED: ['RENTING', 'CANCELLED'],
  RENTING: ['RETURNING', 'SETTLING'],
  RETURNING: ['SETTLING'],
  SETTLING: ['CLOSED'],
  CLOSED: [],
  REJECTED: ['DRAFT', 'CANCELLED'],
  CANCELLED: [],
};

/** 可取消的状态（已进场的订单必须先走退场结算） */
export const CANCELLABLE = new Set(['DRAFT', 'SUBMITTED', 'APPROVING', 'APPROVED', 'SIGNED', 'REJECTED']);

@Injectable()
export class OrderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly fieldPerm: FieldPermissionService,
    private readonly number: NumberService,
    private readonly credit: CreditService,
    private readonly metrics: MetricsService,
  ) {}

  async list(query: PageQueryDto, user: UserContext) {
    const scopeWhere = await this.scope.where(user, {});
    const where: Prisma.so_orderWhereInput = { is_deleted: 0, ...scopeWhere };
    if (query.keyword) where.OR = [{ code: { contains: query.keyword } }, { remark: { contains: query.keyword } }];
    if (query.status) where.status = { in: query.status.split(',') };
    if (query.startDate) where.start_date = { gte: new Date(`${query.startDate}T00:00:00+08:00`) };
    if (query.endDate) where.end_date = { lte: new Date(`${query.endDate}T23:59:59+08:00`) };
    const [total, rows] = await Promise.all([
      this.prisma.so_order.count({ where }),
      this.prisma.so_order.findMany({ where, orderBy: { id: 'desc' }, skip: query.skip, take: query.pageSize }),
    ]);
    const masked = await this.fieldPerm.mask(user, 'order', rows as unknown as Record<string, unknown>[]);
    // 列表附带展示字段（客户/矿区/业务员/设备台数），避免前端二次请求
    const customerIds = [...new Set(rows.map((r) => r.customer_id).filter((v): v is bigint => !!v))];
    const siteIds = [...new Set(rows.map((r) => r.site_id).filter((v): v is bigint => !!v))];
    const ownerIds = [...new Set(rows.map((r) => r.owner_user_id).filter((v): v is bigint => !!v))];
    const orderIds = rows.map((r) => r.id);
    const [customers, sites, owners, itemCounts, monthlyRent] = await Promise.all([
      customerIds.length ? this.prisma.crm_customer.findMany({ where: { id: { in: customerIds } }, select: { id: true, name: true, short_name: true } }) : [],
      siteIds.length ? this.prisma.biz_site.findMany({ where: { id: { in: siteIds } }, select: { id: true, name: true } }) : [],
      ownerIds.length ? this.prisma.sys_user.findMany({ where: { id: { in: ownerIds } }, select: { id: true, name: true } }) : [],
      orderIds.length ? this.prisma.so_order_equipment.groupBy({ by: ['order_id'], where: { order_id: { in: orderIds }, is_deleted: 0 }, _count: { _all: true } }) : [],
      // 按月计租的订单总额是按天折算的合同金额，列表“月租金”必须取设备行月单价合计
      orderIds.length
        ? this.prisma.so_order_equipment.groupBy({ by: ['order_id'], where: { order_id: { in: orderIds }, is_deleted: 0, rent_type: 'MONTH' }, _sum: { unit_price: true } })
        : [],
    ]);
    const withNames = masked.map((r) => ({
      ...r,
      customerName: customers.find((c) => c.id === r.customer_id)?.name ?? null,
      siteName: sites.find((s) => s.id === r.site_id)?.name ?? null,
      ownerName: owners.find((u) => u.id === r.owner_user_id)?.name ?? null,
      equipmentCount: itemCounts.find((i) => i.order_id === r.id)?._count._all ?? 0,
      monthlyRent: monthlyRent.find((i) => i.order_id === r.id)?._sum.unit_price?.toFixed(2) ?? null,
    }));
    return pageResult(withNames, total, query);
  }

  /**
   * 订单详情读取权限：本组织数据范围之外，放行"与本单有流程关系"的人（审批人/发起人/业务员）。
   * 背景：客户通常挂在根组织，项目/运营/财务在子组织；若严格按组织拦截，
   * 审批人在待办里能看到摘要，点进订单详情却 403，无法核对该单设备与条款。
   */
  private async assertOrderReadable(id: bigint, user: UserContext) {
    try {
      return await this.scope.assertOrder(user, id);
    } catch (e) {
      if (user.type === 'CUSTOMER') throw e;
      const order = await this.prisma.so_order.findFirst({ where: { id, is_deleted: 0 } });
      if (!order) throw e;
      const instance = await this.prisma.wf_instance.findFirst({ where: { bill_id: id, biz_type: 'ORDER_SUBMIT' }, select: { id: true } });
      const participated = instance
        ? await this.prisma.wf_task.findFirst({ where: { instance_id: instance.id, assignee_id: BigInt(user.userId) }, select: { id: true } })
        : null;
      if (participated) return order;
      throw e;
    }
  }

  async detail(id: bigint, user: UserContext) {
    const order = await this.assertOrderReadable(id, user);
    const [items, addons, snapshot, changes, acceptances, bills] = await Promise.all([
      this.prisma.so_order_equipment.findMany({ where: { order_id: id, is_deleted: 0 }, orderBy: { id: 'asc' } }),
      this.prisma.so_order_addon.findMany({ where: { order_id: id, is_deleted: 0 }, orderBy: { id: 'asc' } }),
      this.prisma.so_order_clause_snapshot.findFirst({ where: { order_id: id }, orderBy: { version: 'desc' } }),
      this.prisma.so_order_change.findMany({ where: { order_id: id, is_deleted: 0 }, orderBy: { id: 'desc' } }),
      this.prisma.so_acceptance.findMany({ where: { order_id: id }, orderBy: { id: 'desc' } }),
      this.prisma.biz_bill.findMany({ where: { ref_type: 'ORDER', ref_id: id, is_deleted: 0 }, orderBy: { id: 'desc' } }),
    ]);
    const equipmentIds = items.map((i) => i.equipment_id);
    const equipments = equipmentIds.length ? await this.prisma.eq_equipment.findMany({ where: { id: { in: equipmentIds } } }) : [];
    const [site, customer, owner] = await Promise.all([
      order.site_id ? this.prisma.biz_site.findUnique({ where: { id: order.site_id } }) : null,
      order.customer_id ? this.prisma.crm_customer.findUnique({ where: { id: order.customer_id } }) : null,
      order.owner_user_id ? this.prisma.sys_user.findUnique({ where: { id: order.owner_user_id } }) : null,
    ]);
    const [masked] = await this.fieldPerm.mask(user, 'order', [order as unknown as Record<string, unknown>]);
    const maskedAddons = await this.fieldPerm.mask(user, 'addon', addons as unknown as Record<string, unknown>[]);
    // 签约后必须能在订单上看到合同编号，否则前端只能显示“条款快照”
    const contract = await this.prisma.ct_contract.findFirst({ where: { order_id: id, is_deleted: 0 }, orderBy: { id: 'desc' } });
    return {
      ...masked,
      contractCode: contract?.code ?? null,
      contract: contract ? { id: contract.id.toString(), contract_no: contract.code, status: contract.status, sign_date: contract.sign_date } : null,
      customerName: customer?.name ?? null,
      siteName: site?.name ?? null,
      siteAddress: site?.address ?? null,
      ownerName: owner?.name ?? null,
      items: items.map((i) => {
        const eq = equipments.find((e) => e.id === i.equipment_id);
        return { ...i, equipmentCode: eq?.code, equipmentName: eq?.name, category: eq?.category };
      }),
      addons: maskedAddons,
      clauseSnapshot: snapshot ? { version: snapshot.version, hash: snapshot.hash, snapshot: snapshot.snapshot } : null,
      changes,
      acceptances: await this.attachAcceptanceBills(acceptances),
      bills: bills.map((b) => ({ id: b.id.toString(), code: b.code, typeCode: b.type_code, state: b.state })),
    };
  }

  /** 验收记录补审批单编号/状态，前端据此展示“审批中/已通过” */
  private async attachAcceptanceBills(rows: Array<{ bill_id: bigint | null } & Record<string, unknown>>) {
    const ids = rows.map((r) => r.bill_id).filter((v): v is bigint => !!v);
    const bills = ids.length ? await this.prisma.biz_bill.findMany({ where: { id: { in: ids } } }) : [];
    return rows.map((r) => {
      const bill = bills.find((b) => b.id === r.bill_id);
      return { ...r, billCode: bill?.code ?? null, billState: bill?.state ?? null };
    });
  }

  /** 控制器子资源统一归属校验（押金、可执行动作等） */
  async assertAccess(id: bigint, user: UserContext) {
    return this.scope.assertOrder(user, id);
  }

  /** 创建订单：设备/客户/价格逐项校验，总额由共享计价函数统一估算 */
  async create(dto: CreateOrderDto, user: UserContext) {
    const customerId = BigInt(dto.customerId);
    const customer = await this.prisma.crm_customer.findFirst({ where: { id: customerId, is_deleted: 0 } });
    if (!customer) throw BizException.notFound('客户不存在');
    if (customer.status !== 'ADMITTED') throw new BizException(ErrorCode.BILL_STATE_INVALID, '客户未通过准入，不能下单');
    const rentType = dto.rentType ?? 'MONTH';
    const startDate = toDate(dto.startDate, '租赁开始日期')!;
    const endDate = toDate(dto.endDate, '租赁结束日期')!;
    if (!(startDate < endDate)) throw BizException.param('租赁开始日期必须早于结束日期');
    if (daysBetween(startDate, endDate) > 3660) throw BizException.param('单张订单租期不能超过 10 年');
    const orgId = dto.orgId ? BigInt(dto.orgId) : customer.org_id;
    let siteId = dto.siteId ? BigInt(dto.siteId) : null;
    if (siteId) {
      const site = await this.prisma.biz_site.findFirst({ where: { id: siteId, is_deleted: 0 } });
      if (!site) throw BizException.notFound('矿区不存在');
      if (site.customer_id && site.customer_id !== customerId) throw BizException.param('矿区不属于当前客户');
    }
    if (user.type === 'CUSTOMER') {
      await this.scope.assertCustomer(user, customerId);
      if (orgId !== customer.org_id) throw BizException.param('客户订单组织必须与客户档案一致');
    } else {
      await this.scope.assertOrg(user, orgId);
    }
    if (!dto.items?.length) throw BizException.param('订单至少包含一台设备');
    const items = dto.items;
    const addons = dto.addons ?? [];
    const clauses = ensureSafetyClause((dto.clauses ?? []).map((c) => ({ code: c.code, value: c.value })));
    const opts = clauseOptions(clauses);

    // 校验设备存在、可租、不重复
    const equipmentIds = items.map((i) => BigInt(i.equipmentId));
    if (new Set(equipmentIds.map(String)).size !== equipmentIds.length) throw BizException.param('同一设备不能在一张订单中重复出现');
    const equipments = await this.prisma.eq_equipment.findMany({ where: { id: { in: equipmentIds }, is_deleted: 0 } });
    if (equipments.length !== equipmentIds.length) throw BizException.param('存在无效设备');
    // 重复派单校验：设备已被其他未结束订单有效预占/在租时，禁止重复选派
    const busy = await this.prisma.so_order_equipment.findMany({
      where: { equipment_id: { in: equipmentIds }, is_deleted: 0, active_flag: 1, status: { in: ['RESERVED', 'RENTING', 'RETURNING'] } },
      include: { order: { select: { code: true } } },
    });
    if (busy.length) {
      const busyCodes = equipments.filter((e) => busy.some((b) => b.equipment_id === e.id)).map((e) => e.code);
      throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, `设备 ${busyCodes.join('、')} 已被其他订单占用：${[...new Set(busy.map((b) => b.order?.code).filter(Boolean))].join('、')}`);
    }
    for (const eq of equipments) {
      // 矿山租赁常由集团统一调度、跨区域调机：订单归属销售/签约组织，设备可来自其他设备组织。
      // 内部用户仍必须具备该设备组织的数据范围；客户只能通过已授权价格与订单流程选择设备。
      if (user.type !== 'CUSTOMER' && !user.isSuper && user.dataScopes.includes('SELF') && !user.orgIds.includes(eq.org_id.toString())) {
        throw new BizException(ErrorCode.NO_PERMISSION, `无权调度其他组织的设备 ${eq.code}`, 403);
      }
      if (!['IDLE', 'IN_TRANSIT'].includes(eq.status)) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, `设备 ${eq.code} 当前状态为 ${eq.status}，不可下单`);
    }

    const isCustomer = user.type === 'CUSTOMER';
    // 客户定价统一走价格政策单一实现（下单与变更共用），禁止客户自带单价落账；
    // 内部业务员未填单价时，兜底取通用基准政策（客户专属政策对内部不生效）。
    const pricePolicies = await loadCustomerPricePolicies(this.prisma, customerId);

    const pricedItems = items.map((item) => {
      const eq = equipments.find((e) => e.id === BigInt(item.equipmentId))!;
      const itemRent = item.rentType ?? rentType;
      const itemStart = toDate(item.startDate ?? '', '设备起租日') ?? startDate;
      const itemEnd = toDate(item.endDate ?? '', '设备退租日') ?? endDate;
      if (!(itemStart < itemEnd)) throw BizException.param(`设备 ${eq.code} 的起租日期必须早于退租日期`);
      if (itemStart < startDate || itemEnd > endDate) throw BizException.param(`设备 ${eq.code} 的租期必须落在订单租期内`);
      const manualPrice = item.unitPrice !== undefined && item.unitPrice !== null && Number(item.unitPrice) > 0;
      if (!isCustomer) {
        let unitPrice = toDecimalString(item.unitPrice ?? 0, '设备单价');
        if (!manualPrice) {
          const policyPrice = resolveEquipmentPrice(pricePolicies, eq, itemRent, customerId);
          if (policyPrice) unitPrice = policyPrice.toFixed(2);
        }
        return { ...item, rentType: itemRent, unitPrice, startDate: itemStart, endDate: itemEnd };
      }
      const policyPrice = resolveEquipmentPrice(pricePolicies, eq, itemRent, customerId);
      if (!policyPrice) throw BizException.param(`设备 ${eq.code} 未配置 ${itemRent} 价格政策，客户不能自行定价，请联系业务员`);
      return { ...item, rentType: itemRent, unitPrice: policyPrice.toFixed(2), startDate: itemStart, endDate: itemEnd };
    });

    const pricedAddons = addons.map((addon) => {
      const quantity = toDecimalString(addon.quantity ?? 1, '附加服务数量');
      if (new Prisma.Decimal(quantity).lessThanOrEqualTo(0)) throw BizException.param('附加服务数量必须大于 0');
      if (!isCustomer) {
        const unitPrice = toDecimalString(addon.unitPrice ?? 0, '附加服务单价');
        return { ...addon, unitPrice, quantity, costAmount: toDecimalString(addon.costAmount ?? 0, '附加服务成本') };
      }
      const addonType = addon.addonType ?? 'OTHER';
      const policyPrice = resolveAddonPrice(pricePolicies, addonType, customerId);
      if (!policyPrice) throw BizException.param(`附加服务 ${addonType} 未配置价格政策，客户不能自行定价，请联系业务员`);
      return { ...addon, unitPrice: policyPrice.toFixed(2), quantity, costAmount: '0.00', settleMode: 'IN_SETTLEMENT' };
    });

    const depositInput = dto.depositAmount !== undefined ? new Prisma.Decimal(toDecimalString(dto.depositAmount, '押金')) : null;
    if (isCustomer && depositInput?.greaterThan(0)) {
      throw new BizException(ErrorCode.NO_PERMISSION, '押金按价格政策与合同执行，客户不能自行指定', 403);
    }
    const safeDeposit = isCustomer ? '0.00' : (depositInput?.toFixed(2) ?? '0.00');

    // 总额：与结算引擎同一口径
    const total = estimateTotal(
      pricedItems.map((i, idx) => ({
        id: BigInt(idx + 1), equipment_id: BigInt(i.equipmentId), start_date: i.startDate, end_date: i.endDate, rent_type: i.rentType,
        unit_price: new Prisma.Decimal(i.unitPrice),
      })),
      pricedAddons.map((a, idx) => ({ id: BigInt(idx + 1), order_equipment_id: null, name: a.name ?? '附加服务', price_type: a.priceType ?? 'FIXED', unit_price: new Prisma.Decimal(a.unitPrice), quantity: new Prisma.Decimal(a.quantity) })),
      opts,
      { start: startDate, end: endDate },
    );

    const usageBased = ['HOUR', 'SHIFT', 'VOLUME', 'TON_KM'].includes(rentType);
    const estimatedAmount = dto.estimatedAmount !== undefined ? new Prisma.Decimal(toDecimalString(dto.estimatedAmount, '暂定合同金额')) : null;
    if (estimatedAmount?.isNegative()) throw BizException.param('暂定合同金额不能为负');
    // 按实际工时/方量结算的订单在签约时通常尚无最终量，允许录入暂定合同额用于授信与合同台账；
    // 未录入时仍为 0，最终以结算应收为准。固定周期租仍使用系统估算，避免人工改价绕过价格政策。
    const orderTotal = usageBased && estimatedAmount?.greaterThan(0) ? estimatedAmount.toFixed(2) : total;

    // D-002 授信门禁按结算方式分流（D-370）：赊销走全量敞口判定，预付/现结只拦冻结客户
    const creditResult = await this.credit.assertOrderCredit(customerId, orderTotal, dto.settleMode);
    const settleMode = creditResult.settleMode;

    const ownerUserId = !isCustomer && dto.ownerUserId ? BigInt(dto.ownerUserId) : isCustomer ? null : BigInt(user.userId);
    const snapshotObj = {
      clauses,
      estimatedAmount: orderTotal,
      settleMode,
      credit: { exposure: creditResult.exposure, usageRatio: creditResult.usageRatio, warn: creditResult.warn, reason: creditResult.reason },
      items: pricedItems.map((i) => ({ equipmentId: String(i.equipmentId), rentType: i.rentType, unitPrice: i.unitPrice, startDate: fromDate(i.startDate), endDate: fromDate(i.endDate) })),
      addons: pricedAddons.map((a) => ({ addonType: a.addonType ?? 'OTHER', name: a.name, priceType: a.priceType ?? 'FIXED', unitPrice: a.unitPrice, quantity: a.quantity })),
    };
    const hash = createHash('sha256').update(JSON.stringify(snapshotObj)).digest('hex');
    const created = await this.prisma.$transaction(async (tx) => {
      if (!siteId && dto.siteName?.trim()) {
        const siteName = dto.siteName.trim().slice(0, 128);
        const existingSite = await tx.biz_site.findFirst({ where: { customer_id: customerId, name: siteName, is_deleted: 0 } });
        if (existingSite) {
          siteId = existingSite.id;
        } else {
          const site = await tx.biz_site.create({
            data: {
              code: await this.number.nextTx(tx, 'SITE'),
              name: siteName,
              customer_id: customerId,
              org_id: orgId,
              address: dto.siteAddress?.trim().slice(0, 255) ?? null,
              created_by: BigInt(user.userId),
            },
          });
          siteId = site.id;
        }
      }
      const order = await tx.so_order.create({
        data: {
          code: await this.number.nextTx(tx, 'ORDER'),
          customer_id: customerId,
          site_id: siteId,
          org_id: orgId,
          owner_user_id: ownerUserId,
          rent_type: rentType,
          settle_mode: settleMode,
          start_date: startDate,
          end_date: endDate,
          status: 'DRAFT',
          total_amount: new Prisma.Decimal(orderTotal),
          deposit_amount: new Prisma.Decimal(safeDeposit),
          remark: dto.remark,
          created_by: BigInt(user.userId),
        },
      });
      this.metrics.recordOrderCreated();
      const snapshot = await tx.so_order_clause_snapshot.create({
        data: {
          order_id: order.id,
          version: 1,
          snapshot: snapshotObj as Prisma.InputJsonValue,
          hash,
          source_template_id: dto.templateId ? BigInt(dto.templateId) : null,
          created_by: BigInt(user.userId),
        },
      });
      await tx.so_order.update({ where: { id: order.id }, data: { clause_snapshot_id: snapshot.id } });
      // 设备行 ID 在落库后才生成，附加服务若按"设备序号"绑定，则在设备行创建后回填
      const rowIds = new Map<string, bigint>();
      for (const [idx, item] of pricedItems.entries()) {
        const row = await tx.so_order_equipment.create({
          data: {
            order_id: order.id,
            equipment_id: BigInt(item.equipmentId),
            operator_id: item.operatorId ? BigInt(item.operatorId) : null,
            operator_provided: item.operatorProvided ? 1 : 0,
            start_date: item.startDate,
            end_date: item.endDate,
            rent_type: item.rentType,
            unit_price: new Prisma.Decimal(item.unitPrice),
            deposit_amount: new Prisma.Decimal(isCustomer ? '0.00' : toDecimalString(item.depositAmount ?? 0, '设备押金')),
            status: 'DRAFT',
            active_flag: null,
            created_by: BigInt(user.userId),
          },
        });
        rowIds.set(String(idx + 1), row.id);
        rowIds.set(String(item.equipmentId), row.id);
      }
      for (const addon of pricedAddons) {
        await tx.so_order_addon.create({
          data: {
            order_id: order.id,
            order_equipment_id: addon.orderEquipmentId ? (rowIds.get(addon.orderEquipmentId) ?? null) : null,
            addon_type: addon.addonType ?? 'OTHER',
            name: addon.name ?? '附加服务',
            price_type: addon.priceType ?? 'FIXED',
            unit_price: new Prisma.Decimal(addon.unitPrice),
            quantity: new Prisma.Decimal(addon.quantity),
            amount: new Prisma.Decimal(addon.unitPrice).mul(addon.quantity),
            settle_mode: addon.settleMode ?? 'IN_SETTLEMENT',
            cost_amount: new Prisma.Decimal(addon.costAmount ?? '0.00'),
            status: 'ACTIVE',
            remark: addon.remark,
            created_by: BigInt(user.userId),
          },
        });
      }
      return order;
    });
    return { orderId: created.id.toString(), code: created.code, status: created.status, totalAmount: created.total_amount.toFixed(2) };
  }

  /** 修改草稿：日期/矿区/押金/备注；总额按同一口径重算 */
  /**
   * 回收"刚创建但提交失败"的草稿。
   * 原因：界面点一次「保存并提交审批」会先落草稿再提交；提交被业务规则拦下（授信/审批人未配置等）时
   * 草稿会残留，用户修正后重试又落一张，导致同一份内容出现多张孤儿草稿。
   */
  async discardDraft(orderId: bigint, user: UserContext) {
    const order = await this.prisma.so_order.findFirst({ where: { id: orderId, is_deleted: 0 } });
    if (!order || order.status !== 'DRAFT') return { discarded: false };
    await this.prisma.$transaction(async (tx) => {
      await tx.so_order_addon.updateMany({ where: { order_id: orderId, is_deleted: 0 }, data: { is_deleted: 1 } });
      await tx.so_order_equipment.updateMany({ where: { order_id: orderId, is_deleted: 0 }, data: { is_deleted: 1 } });
      await tx.so_order.update({ where: { id: orderId }, data: { is_deleted: 1, updated_by: BigInt(user.userId) } });
    });
    return { discarded: true, code: order.code };
  }

  async updateDraft(orderId: bigint, dto: UpdateOrderDto, user: UserContext) {
    const order = await this.scope.assertOrder(user, orderId);
    if (!['DRAFT', 'REJECTED'].includes(order.status)) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '仅草稿/驳回订单可修改');
    const nextStart = dto.startDate ? toDate(dto.startDate, '租赁开始日期')! : order.start_date;
    const nextEnd = dto.endDate ? toDate(dto.endDate, '租赁结束日期')! : order.end_date!;
    if (!(nextStart < nextEnd)) throw BizException.param('租赁开始日期必须早于结束日期');
    const isCustomer = user.type === 'CUSTOMER';
    if (isCustomer && dto.depositAmount !== undefined && new Prisma.Decimal(toDecimalString(dto.depositAmount, '押金')).cmp(order.deposit_amount) !== 0) {
      throw new BizException(ErrorCode.NO_PERMISSION, '押金按价格政策与合同执行，客户不能自行修改', 403);
    }
    const deposit = isCustomer ? order.deposit_amount.toFixed(2) : dto.depositAmount !== undefined ? toDecimalString(dto.depositAmount, '押金') : order.deposit_amount.toFixed(2);
    const [items, addons, snapshot] = await Promise.all([
      this.prisma.so_order_equipment.findMany({ where: { order_id: orderId, is_deleted: 0 } }),
      this.prisma.so_order_addon.findMany({ where: { order_id: orderId, is_deleted: 0, status: 'ACTIVE' } }),
      this.prisma.so_order_clause_snapshot.findFirst({ where: { order_id: orderId }, orderBy: { version: 'desc' } }),
    ]);
    for (const i of items) {
      const s = i.start_date < nextStart ? nextStart : i.start_date;
      const e = i.end_date && i.end_date > nextEnd ? nextEnd : i.end_date ?? nextEnd;
      if (!(s < e)) throw BizException.param('订单设备行租期与订单租期冲突，请先调整设备行');
      if (s.getTime() !== i.start_date.getTime() || e.getTime() !== (i.end_date ?? nextEnd).getTime()) {
        await this.prisma.so_order_equipment.update({ where: { id: i.id }, data: { start_date: s, end_date: e, updated_by: BigInt(user.userId) } });
      }
    }
    if (dto.siteId) {
      const site = await this.prisma.biz_site.findFirst({ where: { id: BigInt(dto.siteId), is_deleted: 0 } });
      if (!site) throw BizException.notFound('矿区不存在');
      if (site.customer_id && site.customer_id !== order.customer_id) throw BizException.param('矿区不属于当前客户');
    }
    const opts = await orderClauseOptions(this.prisma, orderId, (snapshot?.snapshot as Record<string, unknown> | null)?.clauses ?? []);
    const freshItems = await this.prisma.so_order_equipment.findMany({ where: { order_id: orderId, is_deleted: 0 }, orderBy: { id: 'asc' } });
    const systemTotal = estimateTotal(freshItems, addons, opts, { start: nextStart, end: nextEnd });
    const usageBased = ['HOUR', 'SHIFT', 'VOLUME', 'TON_KM'].includes(order.rent_type);
    const total = dto.estimatedAmount !== undefined
      ? new Prisma.Decimal(toDecimalString(dto.estimatedAmount, '暂定合同金额')).toFixed(2)
      : usageBased && order.total_amount.greaterThan(0)
        ? order.total_amount.toFixed(2)
        : systemTotal;
    const patch: Prisma.so_orderUpdateInput = {
      site_id: dto.siteId ? BigInt(dto.siteId) : order.site_id,
      start_date: nextStart,
      end_date: nextEnd,
      deposit_amount: new Prisma.Decimal(deposit),
      total_amount: new Prisma.Decimal(total),
      remark: dto.remark ?? order.remark,
      updated_by: BigInt(user.userId),
    };
    // 草稿期改结算方式需重新过授信门禁：改成赊销按敞口判定，改成预付/现结只拦冻结客户（D-370）
    if (dto.settleMode) {
      const nextSettleMode = normalizeSettleMode(dto.settleMode);
      if (nextSettleMode !== order.settle_mode) {
        await this.credit.assertOrderCredit(order.customer_id!, total, nextSettleMode);
        patch.settle_mode = nextSettleMode;
      }
    }
    if (order.status === 'REJECTED') patch.status = 'DRAFT';
    return this.prisma.so_order.update({ where: { id: orderId }, data: patch });
  }

  /** 草稿订单补设备行（客户自助提单生成的空草稿由此补齐设备与价格） */
  async addItem(orderId: bigint, dto: { equipmentId: string; unitPrice: string; depositAmount?: string; startDate?: string; endDate?: string }, user: UserContext) {
    const order = await this.scope.assertOrder(user, orderId);
    if (!['DRAFT', 'REJECTED'].includes(order.status)) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '仅草稿/驳回订单可补设备');
    const equipmentId = BigInt(dto.equipmentId);
    const equipment = await this.prisma.eq_equipment.findFirst({ where: { id: equipmentId, is_deleted: 0 } });
    if (!equipment) throw BizException.notFound('设备不存在');
    if (!['IDLE'].includes(equipment.status)) throw BizException.param(`设备当前状态 ${equipment.status} 不可出租`);
    const dup = await this.prisma.so_order_equipment.findFirst({ where: { order_id: orderId, equipment_id: equipmentId, is_deleted: 0 } });
    if (dup) throw BizException.param('该设备已在订单中');
    const occupied = await this.prisma.so_order_equipment.findFirst({
      where: { equipment_id: equipmentId, active_flag: 1, is_deleted: 0, order_id: { not: orderId } },
      include: { order: { select: { code: true } } },
    });
    if (occupied) throw BizException.param(`设备已被订单 ${occupied.order?.code ?? ''} 占用`);

    const unitPrice = toDecimalString(dto.unitPrice, '设备单价');
    const start = dto.startDate ? toDate(dto.startDate, '起租日')! : order.start_date;
    const end = dto.endDate ? toDate(dto.endDate, '退场日')! : order.end_date!;
    if (!(start < end)) throw BizException.param('设备起租日必须早于退场日');

    const row = await this.prisma.so_order_equipment.create({
      data: {
        order_id: orderId,
        equipment_id: equipmentId,
        start_date: start,
        end_date: end,
        rent_type: order.rent_type,
        unit_price: new Prisma.Decimal(unitPrice),
        deposit_amount: new Prisma.Decimal(toDecimalString(dto.depositAmount ?? 0, '设备押金')),
        status: 'DRAFT',
        active_flag: null,
        created_by: BigInt(user.userId),
      },
    });
    await this.recalcDraftTotal(orderId, user);
    return row;
  }

  /** 草稿订单移除设备行（软删，释放预占） */
  async removeItem(orderId: bigint, itemId: bigint, user: UserContext) {
    const order = await this.scope.assertOrder(user, orderId);
    if (!['DRAFT', 'REJECTED'].includes(order.status)) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '仅草稿/驳回订单可删设备');
    const row = await this.prisma.so_order_equipment.findFirst({ where: { id: itemId, order_id: orderId, is_deleted: 0 } });
    if (!row) throw BizException.notFound('设备行不存在');
    await this.prisma.so_order_equipment.update({ where: { id: itemId }, data: { is_deleted: 1, active_flag: null, updated_by: BigInt(user.userId) } });
    await this.recalcDraftTotal(orderId, user);
    return { removed: true };
  }

  /** 草稿总额按当前设备行/附加服务重算（与修改草稿同一口径） */
  private async recalcDraftTotal(orderId: bigint, user: UserContext) {
    const order = await this.prisma.so_order.findUniqueOrThrow({ where: { id: orderId } });
    const snapshot = await this.prisma.so_order_clause_snapshot.findFirst({ where: { order_id: orderId }, orderBy: { version: 'desc' } });
    const [items, addons] = await Promise.all([
      this.prisma.so_order_equipment.findMany({ where: { order_id: orderId, is_deleted: 0 } }),
      this.prisma.so_order_addon.findMany({ where: { order_id: orderId, is_deleted: 0, status: 'ACTIVE' } }),
    ]);
    const opts = await orderClauseOptions(this.prisma, orderId, (snapshot?.snapshot as Record<string, unknown> | null)?.clauses ?? []);
    const total = estimateTotal(items, addons, opts, { start: order.start_date, end: order.end_date ?? order.start_date });
    await this.prisma.so_order.update({ where: { id: orderId }, data: { total_amount: new Prisma.Decimal(total), updated_by: BigInt(user.userId) } });
  }

  /** 当前订单可执行动作（前端按钮显隐依据） */
  async allowActions(orderId: bigint, user: UserContext) {
    const order = await this.scope.assertOrder(user, orderId);
    const pendingReceivables = await this.prisma.st_receivable.count({ where: { order_id: orderId, is_deleted: 0, status: { notIn: ['WRITTEN_OFF', 'VOID'] } } });
    const pendingDeposits = await this.prisma.st_deposit.count({ where: { order_id: orderId, direction: 'IN', is_deleted: 0, status: { notIn: ['REFUNDED', 'OFFSET'] } } });
    const openSettlements = await this.prisma.st_settlement.count({ where: { order_id: orderId, is_deleted: 0, status: { notIn: ['CONFIRMED', 'VOID'] } } });
    const depositRequired = new Prisma.Decimal(order.deposit_amount);
    const depositReceived = new Prisma.Decimal(order.deposit_received);
    const depositGap = depositRequired.minus(depositReceived);
    const depositSatisfied = depositRequired.lessThanOrEqualTo(0) || depositGap.lessThanOrEqualTo(0);
    return {
      status: order.status,
      canEdit: ['DRAFT', 'REJECTED'].includes(order.status),
      canSubmit: ['DRAFT', 'REJECTED'].includes(order.status),
      canSign: order.status === 'APPROVED',
      canChange: ['SIGNED', 'RENTING', 'APPROVED'].includes(order.status),
      canAccept: ['SIGNED', 'RENTING', 'RETURNING'].includes(order.status),
      canCancel: CANCELLABLE.has(order.status),
      canSettle: ['RENTING', 'RETURNING', 'SETTLING'].includes(order.status),
      canClose: order.status === 'SETTLING' && pendingReceivables === 0 && pendingDeposits === 0 && openSettlements === 0,
      deposit: {
        required: depositRequired.toFixed(2),
        received: depositReceived.toFixed(2),
        outstanding: (depositGap.isNegative() ? new Prisma.Decimal(0) : depositGap).toFixed(2),
        satisfied: depositSatisfied,
      },
      canCheckIn: ['SIGNED', 'RENTING', 'RETURNING'].includes(order.status) && depositSatisfied,
    };
  }

  /** 押金流水（订单详情页） */
  async deposits(orderId: bigint, user: UserContext) {
    await this.scope.assertOrder(user, orderId);
    return this.prisma.st_deposit.findMany({ where: { order_id: orderId, is_deleted: 0 }, orderBy: { id: 'desc' } });
  }
}
