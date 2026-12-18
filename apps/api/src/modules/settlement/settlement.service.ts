import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { calculateSettlement, assertNoFuturePeriod, resolveAdjustPolicy, type SettlementInput } from '@equiphare/shared';
import { PrismaService } from '../../common/prisma/prisma.module';
import { ScopeService } from '../../common/security/scope.service';
import { FieldPermissionService } from '../../common/security/field-permission.service';
import { ConfigService } from '../../common/config/config.service';
import type { AdjustLevel } from '@equiphare/shared';
import { NumberService } from '../../common/number/number.service';
import { InstanceService } from '../engine/instance.service';
import { BizException } from '../../common/errors/biz.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { UserContext } from '../../common/auth/user-context';
import { pageResult, type PageQueryDto } from '../../common/dto/page.dto';
import { toDecimalString } from '../../common/dto/validators';
import { orderClauseOptions } from '../../common/clauses';
import { buildSettlementInput } from './settlement.input';
import { fromDate } from '../../common/utils/id';
import { assertDistinctActor } from '../../common/security/sod';
import { statusLabel } from '../../common/dict/status-labels';
import { StatusGuardService } from '../../common/dict/status-guard.service';
import { StatusObject } from '@equiphare/shared';
import type { AdjustDto } from './settlement.dto';

type Tx = Prisma.TransactionClient;

@Injectable()
export class SettlementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly fieldPerm: FieldPermissionService,
    private readonly number: NumberService,
    private readonly instance: InstanceService,
    private readonly guard: StatusGuardService,
    private readonly config: ConfigService,
  ) {}

  async preview(orderId: bigint, periodStart: Date, periodEnd: Date, user: UserContext) {
    const order = await this.scope.assertOrder(user, orderId);
    const periodWarnings = this.assertPeriod(order, periodStart, periodEnd);
    const { input, warnings } = await buildSettlementInput(this.prisma, orderId, periodStart, periodEnd);
    const result = calculateSettlement(input);
    return { ...result, warnings: [...periodWarnings, ...warnings], adjustPolicy: { basis: 'D-010 四级阶梯：L1 项目经理/L2 运营总监/L3 总经理/L4 总经理+财务+业主代表' } };
  }

  /**
   * 结算区间为合同规则，不由系统定死：允许按合同约定或财务对账口径手工指定起止日（可与计划进退场日不同）。
   * 预览阶段：日期落在未来时降级为提示，计费一律按已进场设备行的 in_at/out_at 与已确认工时归集。
   * 生成阶段：含未来日期直接拒绝（D-009），截断仅用于预览。
   */
  private assertPeriod(order: { status: string; actual_start_date?: Date | null; actual_end_date?: Date | null }, periodStart: Date, periodEnd: Date): string[] {
    if (!['RENTING', 'RETURNING', 'SETTLING'].includes(order.status)) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, `订单状态「${statusLabel(order.status)}」不可结算`);
    if (periodEnd < periodStart) throw BizException.param('结算周期结束日不能早于开始日');
    const warnings: string[] = [];
    const todayEnd = new Date();
    todayEnd.setHours(23, 59, 59, 999);
    if (periodStart > todayEnd) {
      warnings.push('开始日期晚于今天：本周期内尚无已发生计费事实，金额以已进场设备行与已确认工时为准。');
    }
    if (periodEnd > todayEnd) {
      warnings.push('结束日期晚于今天：仅计至今天前已发生的台班/租金，未发生部分不计入；区间基准以合同约定与财务对账口径为准。');
    }
    // 分批进场时 actual_start_date 是最早进场日；设备级计费起止由 settlement.input 按 in_at/out_at 控制，
    // 这里不再用订单级日期拒绝整期，避免最后一台设备进场覆盖日期后首台设备无法结算。
    return warnings;
  }

  /** 生成结算单：周期不得与已有有效结算单重叠；编号在事务内生成 */
  async create(orderId: bigint, periodStart: Date, periodEnd: Date, user: UserContext) {
    const order = await this.scope.assertOrder(user, orderId);
    const periodWarnings = this.assertPeriod(order, periodStart, periodEnd);
    // D-009：生成结算的区间不得包含未来日期；截断只允许出现在预览接口
    try {
      assertNoFuturePeriod(periodEnd.toISOString().slice(0, 10));
    } catch (e) {
      throw new BizException(ErrorCode.SETTLEMENT_FUTURE_PERIOD, e instanceof Error ? e.message : '结算区间含未来日期，不能生成结算单');
    }
    const overlap = await this.prisma.st_settlement.findFirst({
      where: { order_id: orderId, is_deleted: 0, status: { notIn: ['VOID'] }, period_start: { lte: periodEnd }, period_end: { gte: periodStart } },
    });
    if (overlap) throw new BizException(ErrorCode.PERIOD_SETTLED, `结算周期与已有结算单 ${overlap.code}（${fromDate(overlap.period_start)} ~ ${fromDate(overlap.period_end)}）重叠`);
    const { input, opts, warnings: rowWarnings } = await buildSettlementInput(this.prisma, orderId, periodStart, periodEnd);
    const warnings = [...periodWarnings, ...rowWarnings];
    const result = calculateSettlement(input);
    const hourBased = input.equipments.some((e) => e.rentType === 'HOUR' || e.rentType === 'SHIFT');
    if (hourBased && !input.equipments.some((e) => (e.facts ?? []).some((f) => Number(f.hours) > 0)) && !input.equipments.some((e) => Number(e.minHoursPerDay) > 0)) {
      throw new BizException(ErrorCode.SETTLEMENT_NO_LINES, '小时/台班租在本周期没有已确认工时，也未配置保底工时，不能生成 0 元账单；请先完成双方工时确认');
    }
    if (result.lines.length === 0) throw new BizException(ErrorCode.SETTLEMENT_NO_LINES, '本周期没有可结算的明细');
    if (new Prisma.Decimal(result.totalAmount).isNegative()) {
      throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, `结算总额为负（${result.totalAmount}），请核对停机免责、扣减与客户承担费用后再生成`);
    }
    const settlement = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM so_order WHERE id = ${orderId} FOR UPDATE`;
      const lockedOverlap = await tx.st_settlement.findFirst({
        where: { order_id: orderId, is_deleted: 0, status: { notIn: ['VOID'] }, period_start: { lte: periodEnd }, period_end: { gte: periodStart } },
        select: { id: true, code: true },
      });
      if (lockedOverlap) throw new BizException(ErrorCode.PERIOD_SETTLED, `结算周期与已有结算单 ${lockedOverlap.code} 重叠`);
      const code = await this.number.nextTx(tx, 'SETTLEMENT');
      const created = await tx.st_settlement.create({
        data: {
          code,
          order_id: orderId,
          period_start: periodStart,
          period_end: periodEnd,
          calc_version: 1,
          status: 'DRAFT',
          system_amount: new Prisma.Decimal(result.subtotal),
          adjust_amount: new Prisma.Decimal(0),
          final_amount: new Prisma.Decimal(result.subtotal),
          tax_rate: new Prisma.Decimal(opts.taxRate),
          tax_amount: new Prisma.Decimal(result.taxAmount),
          total_amount: new Prisma.Decimal(result.totalAmount),
          org_id: order.org_id,
          remark: warnings.length ? warnings.join('；').slice(0, 500) : null,
          created_by: BigInt(user.userId),
        },
      });
      for (const line of result.lines) {
        await tx.st_settlement_line.create({
          data: {
            settlement_id: created.id,
            order_equipment_id: line.orderEquipmentId ? BigInt(line.orderEquipmentId) : null,
            equipment_id: line.equipmentId ? BigInt(line.equipmentId) : null,
            clause_code: line.clauseCode,
            item_type: line.itemType,
            item_name: line.itemName,
            calc_desc: line.calcDesc,
            input_qty: line.inputQty !== null ? new Prisma.Decimal(line.inputQty) : null,
            unit: line.unit,
            unit_price: line.unitPrice !== null ? new Prisma.Decimal(line.unitPrice) : null,
            system_amount: new Prisma.Decimal(line.systemAmount),
            adjust_amount: new Prisma.Decimal(0),
            final_amount: new Prisma.Decimal(line.finalAmount),
            source_biz_type: line.sourceBizType,
            source_biz_id: line.sourceBizId ? BigInt(line.sourceBizId) : null,
            seq: line.seq,
          },
        });
      }
      return created;
    });
    return { settlementId: settlement.id.toString(), code: settlement.code, result, warnings };
  }

  async detail(id: bigint, user: UserContext) {
    const s = await this.prisma.st_settlement.findFirst({ where: { id, is_deleted: 0 } });
    if (!s) throw BizException.notFound('结算单不存在');
    if (user.type === 'CUSTOMER') {
      const order = await this.prisma.so_order.findUnique({ where: { id: s.order_id } });
      if (order?.customer_id?.toString() !== user.customerId) throw new BizException(ErrorCode.DATA_SCOPE_DENIED, '无权查看', 403);
    } else await this.scope.assertOrder(user, s.order_id);
    const [lines, order, receivables, pendingApprovals] = await Promise.all([
      this.prisma.st_settlement_line.findMany({ where: { settlement_id: id }, orderBy: { seq: 'asc' } }),
      this.prisma.so_order.findUnique({ where: { id: s.order_id } }),
      this.prisma.st_receivable.findMany({ where: { settlement_id: id, is_deleted: 0 } }),
      this.pendingAdjustBills(id),
    ]);
    const masked = await this.fieldPerm.mask(user, 'settlement', [s as unknown as Record<string, unknown>]);
    const customer = order?.customer_id ? await this.prisma.crm_customer.findUnique({ where: { id: order.customer_id } }) : null;
    const reviewer = s.confirmed_by ? await this.prisma.sys_user.findUnique({ where: { id: s.confirmed_by }, select: { id: true, name: true, username: true } }) : null;
    return {
      ...masked[0],
      reviewer_name: reviewer?.name ?? reviewer?.username ?? null,
      lines: lines.map((l) => ({ ...l, approvalPending: l.need_approval === 1 && pendingApprovals.some((b) => String((b.form_data as Record<string, unknown>)?.lineId) === l.id.toString()) })),
      orderCode: order?.code,
      customerName: customer?.name ?? null,
      receivables,
      pendingApprovals: pendingApprovals.map((b) => ({ billId: b.id.toString(), code: b.code, state: b.state, lineId: String((b.form_data as Record<string, unknown>)?.lineId ?? '') })),
    };
  }

  async list(query: PageQueryDto, user: UserContext) {
    const where: Prisma.st_settlementWhereInput = { is_deleted: 0 };
    const orderScope = await this.scope.orderScope(user);
    where.order = { is_deleted: 0, ...(orderScope as Prisma.so_orderWhereInput) };
    if (query.status) where.status = query.status;
    if (query.startDate) where.period_start = { gte: new Date(`${query.startDate}T00:00:00+08:00`) };
    const [total, rows] = await Promise.all([
      this.prisma.st_settlement.count({ where }),
      this.prisma.st_settlement.findMany({ where, orderBy: { id: 'desc' }, skip: query.skip, take: query.pageSize }),
    ]);
    const orderIds = [...new Set(rows.map((r) => r.order_id))];
    const orders = orderIds.length ? await this.prisma.so_order.findMany({ where: { id: { in: orderIds } }, select: { id: true, code: true, customer_id: true, site_id: true } }) : [];
    const customerIds = [...new Set(orders.map((o) => o.customer_id).filter((v): v is bigint => !!v))];
    const customers = customerIds.length ? await this.prisma.crm_customer.findMany({ where: { id: { in: customerIds } }, select: { id: true, name: true } }) : [];
    const reviewerIds = [...new Set(rows.map((r) => r.confirmed_by).filter((v): v is bigint => !!v))];
    const reviewers = reviewerIds.length ? await this.prisma.sys_user.findMany({ where: { id: { in: reviewerIds } }, select: { id: true, name: true, username: true } }) : [];
    const withNames = rows.map((r) => {
      const o = orders.find((x) => x.id === r.order_id);
      const reviewer = reviewers.find((u) => u.id === r.confirmed_by);
      return {
        ...r,
        orderCode: o?.code ?? null,
        customerName: customers.find((c) => c.id === o?.customer_id)?.name ?? null,
        reviewer_name: reviewer?.name ?? reviewer?.username ?? null,
      };
    });
    return pageResult(withNames, total, query);
  }

  /** 超阈值调整的在途审批单 */
  private pendingAdjustBills(settlementId: bigint, lineId?: bigint) {
    return this.prisma.biz_bill.findMany({
      where: {
        type_code: 'SETTLEMENT_ADJUST', ref_type: 'SETTLEMENT', ref_id: settlementId, state: { in: ['SUBMITTED', 'APPROVING'] },
        ...(lineId ? { form_data: { path: '$.lineId', equals: lineId.toString() } } : {}),
      },
      orderBy: { id: 'desc' },
    });
  }

  /** 财务调整明细：单行差额超过比例 或 超过金额 → 发起 SETTLEMENT_ADJUST 审批，审批通过前不可确认 */
  async adjustLine(settlementId: bigint, lineId: bigint, dto: AdjustDto, user: UserContext) {
    const s = await this.prisma.st_settlement.findFirst({ where: { id: settlementId, is_deleted: 0 } });
    if (!s) throw BizException.notFound('结算单不存在');
    await this.scope.assertOrder(user, s.order_id);
    if (!['DRAFT', 'ADJUST_REJECTED'].includes(s.status)) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '当前状态不可调整');
    const line = await this.prisma.st_settlement_line.findFirst({ where: { id: lineId, settlement_id: settlementId } });
    if (!line) throw BizException.notFound('明细不存在');
    if (!dto.reason?.trim()) throw BizException.param('调整原因必填');
    if (await this.pendingAdjustBills(settlementId, lineId).then((b) => b.length)) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '该明细的调整正在审批中，请等待审批结果');
    const adjust = new Prisma.Decimal(toDecimalString(dto.adjustAmount, '调整金额'));
    if (adjust.abs().greaterThan(new Prisma.Decimal('999999999.99'))) throw BizException.param('调整金额超出允许范围');
    if (line.system_amount.plus(adjust).lessThan(0) && !['DEDUCT', 'STOP'].includes(line.item_type)) throw BizException.param('调整后金额不能为负');
    const systemAmount = line.system_amount.abs();
    // 同一结算单累计调整比例（D-010：累计超 10% 下一笔强制升一级）
    const allLines = await this.prisma.st_settlement_line.findMany({ where: { settlement_id: settlementId } });
    const systemSum = allLines.reduce((acc, l) => acc.plus(l.system_amount.abs()), new Prisma.Decimal(0));
    const adjustSum = allLines.reduce((acc, l) => acc.plus(l.adjust_amount.abs()), new Prisma.Decimal(0));
    const accumulatedRatio = systemSum.greaterThan(0) ? adjustSum.div(systemSum).toNumber() : 0;
    const ratio = systemAmount.greaterThan(0) ? adjust.abs().div(systemAmount).toNumber() : null;
    const direction = adjust.greaterThanOrEqualTo(0) ? 'SUPPLEMENT' : 'DISCOUNT';
    const overrideLevels = await this.config.getJson<AdjustLevel[] | null>('settle.adjust.levels', null);
    const policy = resolveAdjustPolicy({
      ratio,
      amount: adjust.abs(),
      orderAccumulatedRatio: accumulatedRatio,
      unitPrice: line.unit_price ?? null,
      direction,
      levels: overrideLevels ?? undefined,
    });
    // 系统金额为 0 的行不允许无审批手工加价，防止通过新增/调整零值行绕过财务复核。
    const zeroBaseManualChange = systemAmount.isZero() && !adjust.isZero();
    const needApproval = policy.requiredLevel > 1 || policy.financeReviewRequired || zeroBaseManualChange;
    // D-010：需要审批但审批链未配置到对应层级时，阻断提交并提示需更高层级介入（13070）。
    if (needApproval && policy.approvers.length === 0) {
      throw new BizException(ErrorCode.ADJUST_NEED_HIGHER_LEVEL, '该调整需更高层级审批，当前审批链未配置对应审批人');
    }

    const previous = { adjust_amount: line.adjust_amount, final_amount: line.final_amount, adjust_reason: line.adjust_reason, adjust_by: line.adjust_by, adjusted_at: line.adjusted_at };
    await this.prisma.$transaction(async (tx) => {
      await tx.st_settlement_line.update({
        where: { id: lineId },
        data: { adjust_amount: adjust, final_amount: line.system_amount.plus(adjust), adjust_reason: dto.reason.trim(), adjust_by: BigInt(user.userId), adjusted_at: new Date(), need_approval: needApproval ? 1 : 0 },
      });
      await this.recalc(tx, settlementId);
    });
    if (!needApproval) return { lineId: lineId.toString(), finalAmount: line.system_amount.plus(adjust).toFixed(2), needApproval: false };

    let bill: { billId: string; code: string; state?: string };
    const orderForBill = await this.prisma.so_order.findUniqueOrThrow({ where: { id: s.order_id } });
    try {
      bill = await this.instance.createBill(
        {
          typeCode: 'SETTLEMENT_ADJUST',
          refType: 'SETTLEMENT',
          refId: settlementId.toString(),
          customerId: orderForBill.customer_id?.toString(),
          orgId: orderForBill.org_id.toString(),
          title: `结算调整审批：${s.code} ${line.item_name}`,
          amount: adjust.abs().toFixed(2),
          formData: {
            settlementId: settlementId.toString(),
            settlementCode: s.code,
            lineId: lineId.toString(),
            itemName: line.item_name,
            systemAmount: line.system_amount.toFixed(2),
            adjustAmount: adjust.toFixed(2),
            finalAmount: line.system_amount.plus(adjust).toFixed(2),
            reason: dto.reason.trim(),
            direction,
            ratio: ratio !== null ? ratio.toFixed(4) : null,
            requiredLevel: policy.requiredLevel,
            approvers: policy.approvers,
            financeReviewRequired: policy.financeReviewRequired,
            ownerRepresentativeRequired: policy.ownerRepresentativeRequired,
            belowCostLine: policy.belowCostLine,
            adjustPolicyReason: policy.reason,
          },
        },
        user,
      );
    } catch (e) {
      // 审批单创建失败：回滚本次调整，避免出现"有标记无审批"的死单
      await this.prisma.$transaction(async (tx) => {
        await tx.st_settlement_line.update({ where: { id: lineId }, data: { ...previous, need_approval: 0 } });
        await this.recalc(tx, settlementId);
      });
      throw e;
    }
    return { lineId: lineId.toString(), finalAmount: line.system_amount.plus(adjust).toFixed(2), needApproval: true, bill };
  }

  /** 重算表头：税额行（历史数据可能存在）不计入应收，避免把税额重复加进应收 */
  private async recalc(tx: Tx, settlementId: bigint) {
    const s = await tx.st_settlement.findUniqueOrThrow({ where: { id: settlementId } });
    const lines = await tx.st_settlement_line.findMany({ where: { settlement_id: settlementId } });
    const sum = lines.filter((l) => l.item_type !== 'TAX').reduce((acc, l) => acc.plus(l.final_amount), new Prisma.Decimal(0));
    if (sum.isNegative()) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '调整后结算不含税/价税合计前金额不能为负');
    const snapshot = await tx.so_order_clause_snapshot.findFirst({ where: { order_id: s.order_id }, orderBy: { version: 'desc' } });
    const opts = await orderClauseOptions(tx, s.order_id, (snapshot?.snapshot as Record<string, unknown> | null)?.clauses ?? []);
    const rate = new Prisma.Decimal(opts.taxRate);
    const tax = opts.taxInclusive
      ? sum.minus(sum.dividedBy(new Prisma.Decimal(1).plus(rate))).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
      : sum.mul(rate).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    const total = opts.taxInclusive ? sum : sum.plus(tax);
    await tx.st_settlement.update({
      where: { id: settlementId },
      data: { adjust_amount: sum.minus(s.system_amount), final_amount: sum, tax_amount: tax, total_amount: total },
    });
  }

  /** 财务复核驳回：作废结算单，同时终止其全部在途调整审批 */
  async reject(id: bigint, reason: string, user: UserContext) {
    const s = await this.prisma.st_settlement.findFirst({ where: { id, is_deleted: 0 } });
    if (!s) throw BizException.notFound('结算单不存在');
    await this.scope.assertOrder(user, s.order_id);
    this.guard.assertTransition(StatusObject.SETTLEMENT, s.status, 'VOID', { targetType: 'st_settlement', targetId: id, user, action: 'SETTLEMENT_REJECT' });
    if (!reason?.trim()) throw BizException.param('驳回原因必填');
    return this.prisma.$transaction(async (tx) => {
      await terminateAdjustBills(tx, id, `结算单已作废：${reason}`, user);
      return tx.st_settlement.update({ where: { id }, data: { status: 'VOID', remark: `${s.remark ?? ''}\n[财务驳回] ${reason}`.trim() } });
    });
  }

  /** 调整审批通过后的回调：清除对应明细的待审批标记（由 SETTLEMENT_ADJUST_APPROVE 钩子调用） */
  async approveAdjust(tx: Tx, settlementId: bigint, lineId: bigint) {
    const line = await tx.st_settlement_line.findFirst({ where: { id: lineId, settlement_id: settlementId } });
    if (!line) return;
    await tx.st_settlement_line.update({ where: { id: lineId }, data: { need_approval: 0 } });
    const pending = await tx.st_settlement_line.count({ where: { settlement_id: settlementId, need_approval: 1 } });
    if (pending === 0 && (await tx.biz_bill.count({ where: { type_code: 'SETTLEMENT_ADJUST', ref_type: 'SETTLEMENT', ref_id: settlementId, state: { in: ['SUBMITTED', 'APPROVING'] } } })) === 0) {
      const cur = await tx.st_settlement.findUniqueOrThrow({ where: { id: settlementId } });
      this.guard.assertTransition(StatusObject.SETTLEMENT, cur.status, 'DRAFT', { targetType: 'st_settlement', targetId: settlementId, action: 'SETTLEMENT_ADJUST_APPROVE' });
      await tx.st_settlement.update({ where: { id: settlementId }, data: { status: 'DRAFT' } });
    }
  }

  /** 调整审批驳回后的回调：撤销该明细的调整（由后续人工重新调整） */
  async rejectAdjust(tx: Tx, settlementId: bigint, lineId: bigint) {
    const line = await tx.st_settlement_line.findFirst({ where: { id: lineId, settlement_id: settlementId } });
    if (!line) return;
    await tx.st_settlement_line.update({ where: { id: lineId }, data: { need_approval: 0, adjust_amount: new Prisma.Decimal(0), final_amount: line.system_amount, adjusted_at: null } });
    const s = await tx.st_settlement.findUniqueOrThrow({ where: { id: settlementId } });
    if (s.status === 'DRAFT') {
      this.guard.assertTransition(StatusObject.SETTLEMENT, s.status, 'ADJUST_REJECTED', { targetType: 'st_settlement', targetId: settlementId, action: 'SETTLEMENT_ADJUST_REJECT' });
      await tx.st_settlement.update({ where: { id: settlementId }, data: { status: 'ADJUST_REJECTED' } });
    }
    await this.recalc(tx, settlementId);
  }

  /** 财务复核确认：锁定结算、生成应收。调整人与复核人不能为同一人；存在在途调整审批不可确认。 */
  async confirm(id: bigint, user: UserContext) {
    const s = await this.prisma.st_settlement.findFirst({ where: { id, is_deleted: 0 } });
    if (!s) throw BizException.notFound('结算单不存在');
    const order = await this.scope.assertOrder(user, s.order_id);
    this.guard.assertTransition(StatusObject.SETTLEMENT, s.status, 'CONFIRMED', { targetType: 'st_settlement', targetId: id, user, action: 'SETTLEMENT_CONFIRM' });
    const pendingBills = await this.pendingAdjustBills(id);
    const flagged = await this.prisma.st_settlement_line.findMany({ where: { settlement_id: id, need_approval: 1 }, select: { id: true } });
    if (flagged.some((l) => pendingBills.some((b) => String((b.form_data as Record<string, unknown>)?.lineId) === l.id.toString()))) {
      throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '存在超阈值调整明细，需先完成审批');
    }
    const snapshot = await this.prisma.so_order_clause_snapshot.findFirst({ where: { order_id: s.order_id }, orderBy: { version: 'desc' } });
    const opts = await orderClauseOptions(this.prisma, s.order_id, (snapshot?.snapshot as Record<string, unknown> | null)?.clauses ?? []);
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM st_settlement WHERE id = ${id} FOR UPDATE`;
      const current = await tx.st_settlement.findUniqueOrThrow({ where: { id } });
      if (!['DRAFT', 'ADJUST_REJECTED'].includes(current.status)) {
        throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, `当前状态「${statusLabel(current.status)}」不可确认`);
      }
      if (current.total_amount.isNegative()) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '结算总额为负，不能生成应收');
      const existingReceivable = await tx.st_receivable.findFirst({ where: { settlement_id: id, is_deleted: 0, status: { not: 'VOID' } }, select: { id: true } });
      if (existingReceivable) throw new BizException(ErrorCode.DUPLICATE_DATA, '该结算单已生成应收，请勿重复确认');
      // 调整审批已被驳回的明细：自动撤销其调整，避免留下无法确认的"死单"
      const stale = await tx.st_settlement_line.findMany({ where: { settlement_id: id, need_approval: 1 } });
      for (const line of stale) await this.rejectAdjust(tx, id, line.id);
      if (stale.length) await tx.st_settlement.update({ where: { id }, data: { status: 'DRAFT' } });
      const selfAdjusted = await tx.st_settlement_line.count({ where: { settlement_id: id, adjust_by: BigInt(user.userId), adjust_amount: { not: 0 } } });
      if (selfAdjusted && !user.isSuper) throw new BizException(ErrorCode.NO_PERMISSION, '调整人与复核人不能为同一人，请由其他财务人员复核', 403);
      // 职责分离：结算单制单人与复核人不能为同一人（SOD_ENFORCE 控制，生产默认开启；超管可按现行例外放行）
      assertDistinctActor(current.created_by, user.userId, '结算单制单人与复核人不能为同一人，请由其他财务人员复核', { allowSuper: true, isSuper: user.isSuper });
      const locked = await tx.st_settlement.update({ where: { id }, data: { status: 'CONFIRMED', confirmed_by: BigInt(user.userId), confirmed_at: new Date() } });
      const code = await this.number.nextTx(tx, 'RECEIVABLE');
      const dueDate = new Date(new Date(locked.period_end).getTime() + opts.paymentDays * 86400000);
      const receivable = await tx.st_receivable.create({
        data: {
          code,
          customer_id: order.customer_id!,
          order_id: order.id,
          settlement_id: id,
          receivable_type: 'RENT',
          amount: locked.total_amount,
          received_amount: new Prisma.Decimal(0),
          status: 'UNRECEIVED',
          due_date: dueDate,
          invoice_status: 'NONE',
          org_id: locked.org_id,
          owner_user_id: order.owner_user_id,
          created_by: BigInt(user.userId),
        },
      });
      await tx.so_order.update({ where: { id: order.id }, data: { settled_amount: { increment: locked.total_amount } } });
      return { receivable };
    });
    return {
      settlementId: id.toString(),
      status: 'CONFIRMED',
      receivableId: result.receivable.id.toString(),
      receivableCode: result.receivable.code,
      amount: result.receivable.amount.toFixed(2),
      dueDate: fromDate(result.receivable.due_date),
    };
  }

  /** 结算单 ID → 订单归属校验（财务流程复用） */
  assertSettlementAccess(id: bigint, user: UserContext) {
    return this.detail(id, user).then(() => undefined);
  }
}

/** 终止结算单的全部在途调整审批 */
export async function terminateAdjustBills(tx: Tx, settlementId: bigint, reason: string, user: UserContext) {
  const bills = await tx.biz_bill.findMany({ where: { type_code: 'SETTLEMENT_ADJUST', ref_type: 'SETTLEMENT', ref_id: settlementId, state: { in: ['SUBMITTED', 'APPROVING'] } } });
  for (const bill of bills) {
    await tx.wf_task.updateMany({ where: { bill_id: bill.id, status: 'PENDING' }, data: { status: 'CANCELLED', comment: reason, done_at: new Date() } });
    if (bill.current_instance_id) {
      await tx.wf_instance.update({ where: { id: bill.current_instance_id }, data: { status: 'TERMINATED', end_at: new Date(), current_nodes: [] as Prisma.InputJsonValue } });
    }
    await tx.biz_bill.update({ where: { id: bill.id }, data: { state: 'CLOSED', finished_at: new Date(), remark: `${bill.remark ?? ''}\n${reason}`.trim(), updated_by: BigInt(user.userId) } });
  }
  await tx.st_settlement_line.updateMany({ where: { settlement_id: settlementId, need_approval: 1 }, data: { need_approval: 0 } });
}
