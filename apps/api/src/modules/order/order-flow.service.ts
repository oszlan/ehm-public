import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.module';
import { ScopeService } from '../../common/security/scope.service';
import { NumberService } from '../../common/number/number.service';
import { InstanceService } from '../engine/instance.service';
import { BizException } from '../../common/errors/biz.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { UserContext } from '../../common/auth/user-context';
import { toDecimalString } from '../../common/dto/validators';
import { clauseOptions } from '../../common/clauses';
import { toDate, fromDate } from '../../common/utils/id';
import { estimateTotal, refreshSnapshot, latestClauses, loadCustomerPricePolicies, resolveAddonPrice, resolveEquipmentPrice } from './order.pricing';
import { terminateOrderBills } from './order-lifecycle.service';
import type { ChangeOrderDto, AcceptOrderDto, SignOrderDto } from './order.dto';
import { StatusObject } from '@equiphare/shared';
import { StatusGuardService } from '../../common/dict/status-guard.service';
import { ComplianceService } from './compliance.service';
import { CreditService } from './credit.service';
import { missingRequiredFields, unresolvedIssues } from '@equiphare/shared';

type Tx = Prisma.TransactionClient;

/** 变更类型中文名：单据标题与待办列表直接展示，避免英文枚举码外泄 */
const CHANGE_TYPE_LABEL: Record<string, string> = {
  ADD_EQUIPMENT: '增加设备',
  REMOVE_EQUIPMENT: '减少设备',
  ADD_ADDON: '增加服务',
  REMOVE_ADDON: '减少服务',
  UPDATE_ADDON: '调整服务',
  DATE: '调整租期',
  PRICE: '调整单价',
  OTHER: '其他变更',
};

/** 订单写流程：提交 / 签约 / 取消 / 变更 / 验收 / 关闭。所有状态迁移只走九态状态机。 */
@Injectable()
export class OrderFlowService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly number: NumberService,
    private readonly instance: InstanceService,
    private readonly guard: StatusGuardService,
    private readonly compliance: ComplianceService,
    private readonly credit: CreditService,
  ) {}

  /** 取订单所属项目类型（D-005 证照阻断强度按 MINE/CIVIL/ROAD 区分）；缺省按矿山处理 */
  private async resolveProjectType(client: PrismaService | Tx, siteId: bigint | null | undefined) {
    if (!siteId) return 'MINE' as const;
    const site = await client.biz_site.findUnique({ where: { id: siteId }, select: { project_type: true } });
    const t = site?.project_type?.toUpperCase();
    return t === 'CIVIL' || t === 'ROAD' ? t : ('MINE' as const);
  }

  /** 提交订单：先冻结条款快照（docs/03 4.2），再发起 ORDER_SUBMIT；重复提交返回同一张单据 */
  async submit(orderId: bigint, user: UserContext) {
    const order = await this.scope.assertOrder(user, orderId);
    this.guard.assertTransition(StatusObject.ORDER, order.status, 'SUBMITTED', {
      targetType: 'ORDER',
      targetId: orderId,
      user,
      action: 'ORDER_SUBMIT',
    });
    const customer = await this.prisma.crm_customer.findUniqueOrThrow({ where: { id: order.customer_id ?? 0n } });
    await this.compliance.assertAdmission(customer, user);
    if (user.type === 'CUSTOMER') await this.compliance.assertContactEnabled(this.prisma, customer.id, BigInt(user.userId));
    await this.credit.assertOrderCredit(customer.id, order.total_amount.toFixed(2), order.settle_mode);

    const items = await this.prisma.so_order_equipment.findMany({ where: { order_id: orderId, is_deleted: 0 } });
    if (!items.length) throw new BizException(ErrorCode.ORDER_NO_EQUIPMENT, '订单没有设备，不能提交');
    const projectType = await this.resolveProjectType(this.prisma, order.site_id);
    await this.compliance.assertEquipmentCompliance(this.prisma, items, 'SUBMIT', user, { projectType });

    if (order.bill_id) {
      const existing = await this.prisma.biz_bill.findFirst({ where: { id: order.bill_id, state: { in: ['SUBMITTED', 'APPROVING'] } } });
      if (existing) return { orderId: orderId.toString(), status: order.status, bill: { billId: existing.id.toString(), code: existing.code, state: existing.state }, duplicate: true };
    }

    const submitItems = await this.prisma.so_order_equipment.findMany({ where: { order_id: orderId, is_deleted: 0 } });
    for (const item of submitItems) {
      const conflict = await this.prisma.so_order_equipment.findFirst({
        where: { equipment_id: item.equipment_id, active_flag: 1, order_id: { not: orderId }, is_deleted: 0 },
        include: { order: { select: { code: true } } },
      });
      if (conflict) throw BizException.param(`设备已被订单 ${conflict.order?.code ?? ''} 占用，不能重复提交`);
    }

    // 单号、快照在独立事务内生成；单据由流程引擎在自己的事务内创建（Prisma 不支持嵌套事务）
    await this.prisma.$transaction(async (tx) => {
      await refreshSnapshot(tx, orderId, BigInt(user.userId));
    });
    const clauses = await latestClauses(this.prisma, orderId);
    const opts = clauseOptions(clauses);
    const bill = await this.instance.createBill(
      {
        typeCode: 'ORDER_SUBMIT',
        refType: 'ORDER',
        refId: orderId.toString(),
        customerId: order.customer_id?.toString(),
        orgId: order.org_id.toString(),
        title: `租赁订单：${customer.name} ${order.code}`,
        amount: order.total_amount.toFixed(2),
        formData: {
          orderCode: order.code,
          customerName: customer.name,
          rentType: order.rent_type,
          startDate: fromDate(order.start_date),
          endDate: fromDate(order.end_date),
          totalAmount: order.total_amount.toFixed(2),
          taxRate: opts.taxRate,
        },
      },
      user,
    );
    await this.prisma.$transaction([
      this.prisma.so_order.update({ where: { id: orderId }, data: { status: 'SUBMITTED', bill_id: BigInt(bill.billId), updated_by: BigInt(user.userId) } }),
      this.prisma.so_order_equipment.updateMany({
        where: { order_id: orderId, is_deleted: 0, in_at: null },
        data: { status: 'RESERVED', active_flag: 1, updated_by: BigInt(user.userId) },
      }),
    ]);
    // 审批中即预占：未进场设备置为“已预定”，设备列表不再允许其他订单选择；已进场设备保持在租。
    const reservedEquipments = await this.prisma.so_order_equipment.findMany({
      where: { order_id: orderId, is_deleted: 0, in_at: null },
      select: { equipment_id: true },
    });
    if (reservedEquipments.length) {
      await this.prisma.eq_equipment.updateMany({
        where: { id: { in: reservedEquipments.map((r) => r.equipment_id) }, status: 'IDLE' },
        data: { status: 'RESERVED', updated_by: BigInt(user.userId) },
      });
    }
    return { orderId: orderId.toString(), status: 'SUBMITTED', bill: { billId: bill.billId, code: bill.code, state: bill.state }, duplicate: false };
  }

  /** 签约：生成合同（金额 = 订单总额，条款随快照写入 field_values）；设备保持已预留，进场验收后才置为在租 */
  async sign(orderId: bigint, dto: SignOrderDto, user: UserContext) {
    const order = await this.scope.assertOrder(user, orderId);
    this.guard.assertTransition(StatusObject.ORDER, order.status, 'SIGNED', {
      targetType: 'ORDER',
      targetId: orderId,
      user,
      action: 'ORDER_SIGN',
    });
    // 押金为 0 时要求显式确认免押：客户提单生成的草稿押金默认 0，不能无声放行
    if (new Prisma.Decimal(order.deposit_amount).lessThanOrEqualTo(0) && !dto.noDepositConfirmed) {
      throw new BizException(ErrorCode.PARAM_INVALID, '本单押金为 0，请先补录押金或勾选“本单免收押金”后再签约', 400);
    }
    const signDate = dto.signDate ? toDate(dto.signDate, '签约日期')! : new Date();
    return this.prisma.$transaction(async (tx) => {
      const items = await tx.so_order_equipment.findMany({ where: { order_id: orderId, is_deleted: 0 } });
      if (!items.length) throw new BizException(ErrorCode.ORDER_NO_EQUIPMENT, '订单没有设备，不能签署');
      const conflicts = await tx.so_order_equipment.findMany({
        where: { equipment_id: { in: items.map((i) => i.equipment_id) }, active_flag: 1, order_id: { not: orderId }, is_deleted: 0 },
        select: { equipment_id: true },
      });
      if (conflicts.length) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '订单设备已被其他有效订单占用，请先处理冲突', 409);
      const projectType = await this.resolveProjectType(tx, order.site_id);
      await this.compliance.assertEquipmentCompliance(tx, items, 'SIGN', user, { projectType });
      const snapshot = await tx.so_order_clause_snapshot.findFirst({ where: { order_id: orderId }, orderBy: { version: 'desc' } });
      const clauses = (snapshot?.snapshot as Record<string, unknown> | null)?.clauses ?? [];
      const safetyFileId = dto.safetyFileId ? BigInt(dto.safetyFileId) : null;
      await this.compliance.assertSafetyClause(tx, orderId, clauses, safetyFileId, user);
      const opts = clauseOptions(clauses);
      const payTerms = dto.payTerms ?? JSON.stringify({ taxRate: Number(opts.taxRate), taxInclusive: opts.taxInclusive, paymentDays: opts.paymentDays });
      const contract = await tx.ct_contract.create({
        data: {
          code: await this.number.nextTx(tx, 'CONTRACT'),
          customer_id: order.customer_id ?? 0n,
          template_id: dto.templateId ? BigInt(dto.templateId) : null,
          order_id: orderId,
          sign_date: signDate,
          start_date: order.start_date,
          end_date: order.end_date,
          amount: order.total_amount,
          deposit_amount: order.deposit_amount,
          pay_terms: payTerms,
          field_values: { clauses, snapshotVersion: snapshot?.version ?? 1, safetyFileId: safetyFileId?.toString() ?? null, items: items.map((i) => ({ equipmentId: i.equipment_id.toString(), rentType: i.rent_type, unitPrice: i.unit_price.toFixed(2) })) } as Prisma.InputJsonValue,
          status: 'SIGNED',
          file_id: dto.fileId ? BigInt(dto.fileId) : null,
          org_id: order.org_id,
          created_by: BigInt(user.userId),
        },
      });
      if (order.deposit_amount.greaterThan(0)) {
        const existingDeposit = await tx.st_deposit.findFirst({
          where: { order_id: orderId, direction: 'IN', is_deleted: 0, status: { notIn: ['CANCELLED', 'REJECTED'] } },
        });
        if (!existingDeposit) {
          await tx.st_deposit.create({
            data: {
              code: await this.number.nextTx(tx, 'DEPOSIT'),
              order_id: orderId,
              customer_id: order.customer_id,
              direction: 'IN',
              amount: order.deposit_amount,
              status: 'PENDING',
              org_id: order.org_id,
              remark: `合同 ${contract.code} 约定押金，待实际收款确认`,
              created_by: BigInt(user.userId),
            },
          });
        }
      }
      const signed = await tx.so_order.updateMany({
        where: { id: orderId, status: 'APPROVED' },
        data: { status: 'SIGNED', sign_date: signDate, signed_at: new Date(), updated_by: BigInt(user.userId) },
      });
      if (signed.count !== 1) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '订单状态已变化，请刷新后重试');
      await tx.so_order_equipment.updateMany({
        where: { id: { in: items.map((i) => i.id) }, in_at: null },
        data: { status: 'RESERVED', active_flag: 1, updated_by: BigInt(user.userId) },
      });
      // 已实际进场的设备保持 RENTED；未进场设备不能因签约提前显示为在租。
      await tx.eq_equipment.updateMany({
        where: { id: { in: items.filter((i) => !i.in_at).map((i) => i.equipment_id) }, status: 'IDLE' },
        data: { status: 'RESERVED' },
      });
      return { orderId: orderId.toString(), status: 'SIGNED', contractId: contract.id.toString(), contractCode: contract.code, contractAmount: contract.amount.toFixed(2) };
    });
  }

  /** 取消订单：终止在途审批单与变更单，释放设备 */
  async cancel(orderId: bigint, reason: string, user: UserContext) {
    const order = await this.scope.assertOrder(user, orderId);
    this.guard.assertTransition(StatusObject.ORDER, order.status, 'CANCELLED', {
      targetType: 'ORDER',
      targetId: orderId,
      user,
      action: 'ORDER_CANCEL',
    });
    return this.prisma.$transaction(async (tx) => {
      await terminateOrderBills(tx, orderId, reason, user);
      await tx.ct_contract.updateMany({
        where: { order_id: orderId, is_deleted: 0, status: { notIn: ['CANCELLED', 'TERMINATED'] } },
        data: { status: 'TERMINATED', remark: `订单取消，合同终止：${reason}`.slice(0, 500), updated_by: BigInt(user.userId) },
      });
      await tx.st_deposit.updateMany({
        where: { order_id: orderId, direction: 'IN', status: { in: ['PENDING', 'APPROVING'] } },
        data: { status: 'CANCELLED' },
      });
      const rows = await tx.so_order_equipment.findMany({ where: { order_id: orderId, is_deleted: 0 }, select: { equipment_id: true } });
      const equipmentIds = [...new Set(rows.map((row) => row.equipment_id))];
      const row = await tx.so_order.update({
        where: { id: orderId },
        data: { status: 'CANCELLED', remark: `${order.remark ?? ''}\n取消原因：${reason}`.trim(), updated_by: BigInt(user.userId) },
      });
      await tx.so_order_equipment.updateMany({ where: { order_id: orderId }, data: { status: 'CANCELLED', active_flag: null, updated_by: BigInt(user.userId) } });
      if (equipmentIds.length) {
        await tx.eq_equipment.updateMany({ where: { id: { in: equipmentIds }, status: { in: ['RENTED', 'RESERVED', 'RETURNING', 'IN_TRANSIT'] } }, data: { status: 'IDLE', updated_by: BigInt(user.userId) } });
      }
      return { orderId: orderId.toString(), status: row.status };
    });
  }

  /** 订单变更：生成变更单并走 ORDER_CHANGE 流程；变更内容为白名单字段，总额由系统重算 */
  async change(orderId: bigint, dto: ChangeOrderDto, user: UserContext) {
    const order = await this.scope.assertOrder(user, orderId);
    if (!['SIGNED', 'RENTING', 'APPROVED'].includes(order.status)) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '当前订单状态不允许变更');
    const after = dto.after;
    if (!Object.keys(after).length) throw BizException.param('变更内容不能为空');
    let amountDelta = dto.amountDelta !== undefined ? new Prisma.Decimal(toDecimalString(dto.amountDelta, '变更金额')) : new Prisma.Decimal(0);
    if (amountDelta.abs().greaterThan(new Prisma.Decimal('999999999999.99'))) throw BizException.param('变更金额超出允许范围');
    const effectiveDate = toDate(dto.effectiveDate, '生效日期')!;
    if (effectiveDate < order.start_date) throw BizException.param('生效日期不能早于订单开始日期');

    const pendingChange = await this.prisma.so_order_change.findFirst({ where: { order_id: orderId, status: { in: ['DRAFT', 'APPROVING'] }, is_deleted: 0 } });
    if (pendingChange) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, `已有在途变更单 ${pendingChange.code}，请先完成或撤回`);

    const [items, addons] = await Promise.all([
      this.prisma.so_order_equipment.findMany({ where: { order_id: orderId, is_deleted: 0 }, orderBy: { id: 'asc' } }),
      this.prisma.so_order_addon.findMany({ where: { order_id: orderId, is_deleted: 0 }, orderBy: { id: 'asc' } }),
    ]);
    const addEquipments = after.addEquipments ?? [];
    const removeEquipmentIds = after.removeEquipmentIds ?? [];
    const addAddons = after.addAddons ?? [];
    const removeAddonIds = after.removeAddonIds ?? [];
    const updateAddons = after.updateAddons ?? [];

    if (removeEquipmentIds.length) {
      for (const id of removeEquipmentIds) {
        const item = items.find((i) => i.id.toString() === id);
        if (!item) throw BizException.param(`订单设备行 ${id} 不存在`);
        const logs = await this.prisma.ex_worklog.count({ where: { order_equipment_id: item.id, is_deleted: 0 } });
        if (logs && item.status === 'RENTING') throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '该设备已产生工时记录，不能直接减派；请走退场验收');
      }
    }
    const nextStart = after.startDate ? toDate(after.startDate, '租赁开始日期')! : order.start_date;
    const nextEnd = after.endDate ? toDate(after.endDate, '租赁结束日期')! : order.end_date!;
    if (!(nextStart < nextEnd)) throw BizException.param('租赁开始日期必须早于结束日期');
    if (after.depositAmount !== undefined && new Prisma.Decimal(toDecimalString(after.depositAmount, '押金')).lessThan(0)) throw BizException.param('押金不能为负');

    if (addEquipments.length) {
      const ids = addEquipments.map((x) => BigInt(x.equipmentId));
      if (new Set(ids.map(String)).size !== ids.length) throw BizException.param('新增设备不可重复');
      const existingIds = new Set(items.map((i) => i.equipment_id.toString()));
      if (ids.some((id) => existingIds.has(id.toString()))) throw BizException.param('新增设备已在当前订单中，不能重复添加');
      const eqs = await this.prisma.eq_equipment.findMany({ where: { id: { in: ids }, is_deleted: 0 } });
      if (eqs.length !== new Set(ids.map(String)).size) throw BizException.param('新增设备中存在无效设备');
      if (eqs.some((e) => ['SCRAPPED', 'OFFLINE'].includes(e.status))) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '新增设备中存在报废或离线设备，不可派单');
      const busy = await this.prisma.so_order_equipment.findMany({ where: { equipment_id: { in: ids }, is_deleted: 0, status: { in: ['RESERVED', 'RENTING', 'RETURNING'] }, order_id: { not: orderId } } });
      if (busy.length) {
        const codes = await this.prisma.eq_equipment.findMany({ where: { id: { in: busy.map((b) => b.equipment_id) } }, select: { code: true } });
        throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, `设备已被其他订单占用：${codes.map((c) => c.code).join('、')}`);
      }
      for (const row of addEquipments) {
        const s = row.startDate ? toDate(row.startDate, '设备起租日')! : nextStart;
        const e = row.endDate ? toDate(row.endDate, '设备退租日') : null;
        if (e && !(s < e)) throw BizException.param('新增设备的起租日期必须早于退租日期');
        if (row.unitPrice !== undefined) toDecimalString(row.unitPrice, '设备单价');
      }
    }
    if (removeAddonIds.length || updateAddons.length) {
      const addonIds = new Set(addons.map((a) => a.id.toString()));
      for (const id of removeAddonIds) if (!addonIds.has(id)) throw BizException.param(`订单服务行 ${id} 不存在`);
      for (const row of updateAddons) {
        if (!row.id || !addonIds.has(row.id)) throw BizException.param(`订单服务行 ${row.id || '(空)'} 不存在`);
        if (removeAddonIds.includes(row.id)) throw BizException.param('同一服务行不能同时删除和修改');
        if (row.unitPrice !== undefined && new Prisma.Decimal(toDecimalString(row.unitPrice, '服务单价')).lessThan(0)) throw BizException.param('服务单价不能为负');
        if (row.quantity !== undefined && new Prisma.Decimal(toDecimalString(row.quantity, '服务数量')).lessThanOrEqualTo(0)) throw BizException.param('服务数量必须大于 0');
      }
    }
    for (const row of addAddons) {
      if (row.unitPrice !== undefined && new Prisma.Decimal(toDecimalString(row.unitPrice, '新增服务单价')).lessThan(0)) throw BizException.param('新增服务单价不能为负');
      if (row.quantity !== undefined && new Prisma.Decimal(toDecimalString(row.quantity, '新增服务数量')).lessThanOrEqualTo(0)) throw BizException.param('新增服务数量必须大于 0');
    }

    // 客户发起的变更：单价/押金只能由价格政策与合同决定，客户提交的 unitPrice、amountDelta 一律忽略（评审 P1-2）
    let safeAddEquipments = addEquipments;
    let safeAddAddons = addAddons;
    let safeUpdateAddons = updateAddons;
    if (user.type === 'CUSTOMER') {
      const customerId = order.customer_id;
      if (!customerId) throw new BizException(ErrorCode.NO_PERMISSION, '订单缺少客户主体，客户不能发起变更', 403);
      if (after.depositAmount !== undefined) {
        throw new BizException(ErrorCode.NO_PERMISSION, '押金按价格政策与合同执行，客户不能修改', 403);
      }
      const policies = await loadCustomerPricePolicies(this.prisma, customerId);
      if (safeAddEquipments.length) {
        const ids = safeAddEquipments.map((x) => BigInt(x.equipmentId));
        const eqs = await this.prisma.eq_equipment.findMany({ where: { id: { in: ids }, is_deleted: 0 } });
        safeAddEquipments = safeAddEquipments.map((row) => {
          const eq = eqs.find((e) => e.id === BigInt(row.equipmentId))!;
          const rent = row.rentType ?? order.rent_type;
          const price = resolveEquipmentPrice(policies, eq, rent, customerId);
          if (!price) throw BizException.param(`设备 ${eq.code} 未配置 ${rent} 价格政策，客户不能自行定价，请联系业务员`);
          return { ...row, rentType: rent, unitPrice: price.toFixed(2) };
        });
      }
      safeAddAddons = safeAddAddons.map((row) => {
        const addonType = row.addonType ?? 'OTHER';
        const price = resolveAddonPrice(policies, addonType, customerId);
        if (!price) throw BizException.param(`附加服务 ${addonType} 未配置价格政策，客户不能自行定价，请联系业务员`);
        return { ...row, unitPrice: price.toFixed(2) };
      });
      // 已有服务行：客户可调整数量，但单价必须沿用订单原价
      safeUpdateAddons = safeUpdateAddons.map((row) => {
        const current = addons.find((a) => a.id.toString() === String(row.id));
        return { ...row, unitPrice: current ? current.unit_price.toFixed(2) : row.unitPrice };
      });
      // 客户不能自报变更金额差，审批参考值统一由系统按 0 记录，订单总额仍由系统重算
      amountDelta = new Prisma.Decimal(0);
    }

    const cleanAfter = {
      startDate: after.startDate, endDate: after.endDate,
      depositAmount: user.type === 'CUSTOMER' ? undefined : after.depositAmount,
      addEquipments: safeAddEquipments, removeEquipmentIds,
      addAddons: safeAddAddons, removeAddonIds, updateAddons: safeUpdateAddons,
    };    const before = {
      startDate: fromDate(order.start_date), endDate: fromDate(order.end_date),
      totalAmount: order.total_amount.toFixed(2), depositAmount: order.deposit_amount.toFixed(2),
      items: items.map((i) => ({ id: i.id.toString(), equipmentId: i.equipment_id.toString(), status: i.status, rentType: i.rent_type, unitPrice: i.unit_price.toFixed(2), startDate: fromDate(i.start_date), endDate: fromDate(i.end_date) })),
      addons: addons.map((a) => ({ id: a.id.toString(), name: a.name, unitPrice: a.unit_price.toFixed(2), quantity: a.quantity.toFixed(2), status: a.status })),
    };
    const change = await this.prisma.$transaction(async (tx) => {
      const code = await this.number.nextTx(tx, 'ORDER_CHANGE');
      return tx.so_order_change.create({
        data: {
          code, order_id: orderId, change_type: dto.changeType ?? 'OTHER',
          before_json: before as unknown as Prisma.InputJsonValue, after_json: cleanAfter as unknown as Prisma.InputJsonValue,
          effective_date: effectiveDate, amount_delta: amountDelta, status: 'APPROVING', reason: dto.reason, org_id: order.org_id, created_by: BigInt(user.userId),
        },
      });
    });
    try {
      const bill = await this.instance.createBill(
        {
          typeCode: 'ORDER_CHANGE', refType: 'ORDER_CHANGE', refId: change.id.toString(), customerId: order.customer_id?.toString(),
          // 复用业务单号：一张变更单在列表与流程中心显示同一个编号
          code: change.code,
          title: `订单变更：${order.code}（${CHANGE_TYPE_LABEL[dto.changeType ?? 'OTHER'] ?? '其他变更'}）`,
          formData: { orderCode: order.code, changeType: dto.changeType ?? 'OTHER', before, after: cleanAfter, amountDelta: amountDelta.toFixed(2), reason: dto.reason, effectiveDate: dto.effectiveDate },
        },
        user,
      );
      await this.prisma.so_order_change.update({ where: { id: change.id }, data: { bill_id: BigInt(bill.billId) } });
      return { changeId: change.id.toString(), code: change.code, bill };
    } catch (e) {
      await this.prisma.so_order_change.delete({ where: { id: change.id } }).catch(() => undefined);
      throw e;
    }
  }

  async listChanges(orderId: bigint, user: UserContext) {
    await this.scope.assertOrder(user, orderId);
    return this.prisma.so_order_change.findMany({ where: { order_id: orderId, is_deleted: 0 }, orderBy: { id: 'desc' } });
  }

  async cancelChange(changeId: bigint, reason: string, user: UserContext) {
    const change = await this.prisma.so_order_change.findFirst({ where: { id: changeId, is_deleted: 0 } });
    if (!change) throw BizException.notFound('变更单不存在');
    await this.scope.assertOrder(user, change.order_id);
    if (!['APPROVING', 'DRAFT'].includes(change.status)) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '仅审批中的变更单可撤回');
    if (change.bill_id) {
      const acted = await this.prisma.wf_operation_log.count({ where: { bill_id: change.bill_id, action: { in: ['APPROVE', 'REJECT', 'HANDLE'] } } });
      if (acted > 0) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '已有审批动作，不能撤回，请走驳回或终止');
      await this.prisma.$transaction(async (tx) => {
        const bill = await tx.biz_bill.findUnique({ where: { id: change.bill_id! } });
        await tx.wf_task.updateMany({ where: { bill_id: change.bill_id!, status: 'PENDING' }, data: { status: 'CANCELLED', comment: reason, done_at: new Date() } });
        if (bill?.current_instance_id) {
          await tx.wf_instance.update({ where: { id: bill.current_instance_id }, data: { status: 'TERMINATED', end_at: new Date(), current_nodes: [] as Prisma.InputJsonValue } });
        }
        await tx.biz_bill.update({ where: { id: change.bill_id! }, data: { state: 'WITHDRAWN', finished_at: new Date(), updated_by: BigInt(user.userId) } });
      });
    }
    return this.prisma.so_order_change.update({
      where: { id: changeId },
      data: { status: 'CANCELLED', reason: `${change.reason ?? ''} 撤回：${reason}`.slice(0, 500), updated_by: BigInt(user.userId) },
    });
  }

  /** 进退场验收：前置校验（状态/设备行/重复验收）后建验收单并发起流程 */
  async accept(orderId: bigint, dto: AcceptOrderDto, user: UserContext) {
    const order = await this.scope.assertOrder(user, orderId);
    if (!['SIGNED', 'RENTING', 'RETURNING'].includes(order.status)) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, `订单状态 ${order.status} 不允许验收`);
    const type = dto.acceptType;
    const orderEquipmentId = BigInt(dto.orderEquipmentId);
    const item = await this.prisma.so_order_equipment.findFirst({ where: { id: orderEquipmentId, order_id: orderId, is_deleted: 0 } });
    if (!item) throw BizException.notFound('订单设备行不存在');
    if (type === 'IN') {
      if (item.status !== 'RESERVED') throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, `设备行当前状态 ${item.status}，不能重复进场验收`);
      // 资金前置（docs/03 押金规则）：合同约定押金的，必须收妥后才能进场，避免设备已进场而押金长期悬空。
      if (order.deposit_amount.greaterThan(0) && order.deposit_received.lessThan(order.deposit_amount)) {
        throw new BizException(
          ErrorCode.STATUS_NOT_ALLOWED,
          `押金未收妥（已收 ${order.deposit_received.toFixed(2)} / 应缴 ${order.deposit_amount.toFixed(2)}），请财务确认押金收款后再办理进场验收`,
        );
      }
      const projectType = await this.resolveProjectType(this.prisma, order.site_id);
      await this.compliance.assertEquipmentCompliance(this.prisma, [item], 'ACCEPT', user, { projectType });
      await this.compliance.assertOperatorOnSite(this.prisma, item.equipment_id, user);
    } else if (!['RENTING', 'RETURNING'].includes(item.status)) {
      throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, `设备行当前状态 ${item.status}，不能退场验收`);
    }
    const dup = await this.prisma.so_acceptance.findFirst({
      where: { order_equipment_id: orderEquipmentId, accept_type: type, bill: { state: { in: ['SUBMITTED', 'APPROVING'] } } },
    });
    if (dup) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, `该设备已有待完成的${type === 'IN' ? '进场' : '退场'}验收单，请先处理`);

    // BUILD-04：验收通过前必填证据与问题项闭环校验；退场前未关闭事项硬阻断
    const acceptancePayload = {
      result: dto.result ?? 'PASS',
      hourMeter: dto.hourMeter,
      fuelLevel: dto.fuelLevel,
      photoIds: dto.photoIds,
      signatureFileId: dto.signatureFileId,
      checkItems: dto.checkItems,
      issueDesc: dto.issueDesc,
    };
    if ((dto.result ?? 'PASS') === 'PASS') {
      const missing = missingRequiredFields(type as 'IN' | 'OUT', acceptancePayload);
      if (missing.length) throw new BizException(ErrorCode.PARAM_INVALID, `验收证据不完整，不能通过：${missing.join('、')}`, 400);
      const openIssues = unresolvedIssues(dto.checkItems);
      if (openIssues.length) {
        throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, `存在 ${openIssues.length} 项未闭环的不合格项（需责任人、整改期限、整改证据与复核结论），不能通过验收`, 409);
      }
      if (type === 'OUT') {
        const openRequests = await this.prisma.ex_service_request.count({
          where: { order_equipment_id: orderEquipmentId, status: { in: ['SUBMITTED', 'ACCEPTED'] }, is_deleted: 0 },
        });
        if (openRequests) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, `该设备仍有 ${openRequests} 张未关闭服务单，请先处理完成后再退场`, 409);
        const openWorklogs = await this.prisma.ex_worklog.count({
          where: { order_equipment_id: orderEquipmentId, status: { in: ['PENDING', 'SUBMITTED', 'APPROVING', 'DISPUTED'] }, is_deleted: 0 },
        });
        if (openWorklogs) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, `该设备仍有 ${openWorklogs} 条未确认/争议计量，请先确认或关闭后再退场`, 409);
      }
    }
    const acceptAt = dto.acceptAt ? new Date(dto.acceptAt.replace(' ', 'T') + (dto.acceptAt.length === 10 ? '' : '+08:00')) : new Date();
    const accept = await this.prisma.so_acceptance.create({
      data: {
        order_id: orderId,
        order_equipment_id: orderEquipmentId,
        accept_type: type,
        accept_at: acceptAt,
        checker_id: BigInt(user.userId),
        checker_name: user.name,
        checker_role: user.type,
        check_items: (dto.checkItems ?? {}) as Prisma.InputJsonValue,
        hour_meter: dto.hourMeter !== undefined ? new Prisma.Decimal(toDecimalString(dto.hourMeter, '小时表读数')) : null,
        fuel_level: dto.fuelLevel !== undefined ? new Prisma.Decimal(toDecimalString(dto.fuelLevel, '油量')) : null,
        photo_ids: JSON.stringify(dto.photoIds ?? []),
        signature_file_id: dto.signatureFileId ? BigInt(dto.signatureFileId) : null,
        result: dto.result ?? 'PASS',
        issue_desc: dto.issueDesc,
        remark: dto.remark,
        created_by: BigInt(user.userId),
      },
    });
    let bill: { billId: string; code?: string; state?: string };
    try {
      bill = await this.instance.createBill(
        {
          typeCode: type === 'IN' ? 'CHECK_IN' : 'CHECK_OUT',
          refType: 'ACCEPTANCE',
          refId: accept.id.toString(),
          customerId: order.customer_id?.toString(),
          orgId: order.org_id.toString(),
          title: `${type === 'IN' ? '进场' : '退场'}验收：${order.code}`,
          formData: { orderId: orderId.toString(), orderEquipmentId: orderEquipmentId.toString(), acceptType: type, hourMeter: dto.hourMeter, fuelLevel: dto.fuelLevel, result: accept.result },
        },
        user,
      );
    } catch (e) {
      await this.prisma.so_acceptance.delete({ where: { id: accept.id } }).catch(() => undefined);
      throw e;
    }
    await this.prisma.so_acceptance.update({ where: { id: accept.id }, data: { bill_id: BigInt(bill.billId) } });
    return { acceptanceId: accept.id.toString(), bill };
  }
}
