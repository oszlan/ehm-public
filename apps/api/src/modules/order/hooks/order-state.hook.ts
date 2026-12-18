import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { BillLifecycleContext, HookContext, HookHandler, HookResult } from '../../engine/hook.registry';
import { toDate } from '../../../common/utils/id';
import { clauseOptions, clauseMap } from '../../../common/clauses';
import { NumberService } from '../../../common/number/number.service';
import { BizException } from '../../../common/errors/biz.exception';
import { ErrorCode } from '../../../common/errors/error-codes';
import { assertDistinctActor } from '../../../common/security/sod';
import { estimateTotal, refreshSnapshot } from '../order.pricing';
import { assertClosable, closeLinkedContract } from '../order-lifecycle.service';

/**
 * 订单状态联动钩子（docs/04 6.1）：审批通过后把结果写回订单、设备、验收单、押金单。
 * 铁律：订单状态只能由本钩子按状态机推进，变更单内容中的任何"状态"字段一律忽略。
 */
@Injectable()
export class OrderStateHook implements HookHandler {
  readonly code = 'ORDER_STATE_CHANGE';

  constructor(private readonly number: NumberService) {}

  async execute(ctx: HookContext, tx: Prisma.TransactionClient): Promise<HookResult> {
    if (ctx.typeCode === 'ORDER_SUBMIT' && ctx.refId) return this.onSubmitApproved(ctx, tx);
    // 客户在移动端发起的「订单提交」没有预置订单：审批通过后落一张待完善草稿，业务员补充设备与报价
    if (ctx.typeCode === 'ORDER_SUBMIT' && !ctx.refId && ctx.customerId) return this.onCreateRequestDraft(ctx, tx);
    if (ctx.typeCode === 'ORDER_CHANGE' && ctx.refId) return this.onChangeApproved(ctx, tx);
    if ((ctx.typeCode === 'CHECK_IN' || ctx.typeCode === 'CHECK_OUT') && ctx.refId) return this.onAcceptanceApproved(ctx, tx);
    if (ctx.typeCode === 'DEPOSIT_RECEIPT' && ctx.refId) return this.onDepositReceipt(ctx, tx);
    if (ctx.typeCode === 'DEPOSIT_REFUND' && ctx.refId) return this.onDepositRefund(ctx, tx);
    return {};
  }

  /** 审批驳回/撤回后释放业务占用，保证单据可修改、可重新发起。 */
  async onBillLifecycle(ctx: BillLifecycleContext, tx: Prisma.TransactionClient): Promise<void> {
    if (!ctx.refId || (ctx.action !== 'REJECT' && ctx.action !== 'WITHDRAW')) return;
    const refId = ctx.refId as bigint;

    if (ctx.typeCode === 'ORDER_SUBMIT' || (ctx.refType === 'ORDER' && ctx.typeCode !== 'ORDER_CHANGE')) {
      const status = ctx.action === 'WITHDRAW' ? 'DRAFT' : 'REJECTED';
      const result = await tx.so_order.updateMany({
        where: { id: refId, status: { in: ['SUBMITTED', 'APPROVING'] } },
        data: { status, updated_by: ctx.operatorId },
      });
      if (result.count > 0) {
        // 仅释放尚未实际进场的预占槽位，避免驳回/撤回影响已开始履约的设备。
        const releasedRows = await tx.so_order_equipment.findMany({
          where: { order_id: refId, is_deleted: 0, in_at: null, active_flag: 1 },
          select: { equipment_id: true },
        });
        await tx.so_order_equipment.updateMany({
          where: { order_id: refId, is_deleted: 0, in_at: null, active_flag: 1 },
          data: { active_flag: null, status: 'DRAFT', updated_by: ctx.operatorId },
        });
        // 预占解除后设备回到闲置；设备行与订单绑定保留为历史记录，不做物理删除。
        const releasedEqIds = [...new Set(releasedRows.map((r) => r.equipment_id))];
        if (releasedEqIds.length) {
          await tx.eq_equipment.updateMany({
            where: { id: { in: releasedEqIds }, status: 'RESERVED' },
            data: { status: 'IDLE', updated_by: ctx.operatorId },
          });
        }
      }
      return;
    }

    if (ctx.typeCode === 'ORDER_CHANGE' || ctx.refType === 'ORDER_CHANGE') {
      await tx.so_order_change.updateMany({
        where: { id: refId, status: { in: ['DRAFT', 'APPROVING'] } },
        data: {
          status: ctx.action === 'WITHDRAW' ? 'CANCELLED' : 'REJECTED',
          reason: `${ctx.action === 'WITHDRAW' ? '发起人撤回' : '审批驳回'}：${ctx.comment ?? ''}`.slice(0, 500),
          updated_by: ctx.operatorId,
        },
      });
      return;
    }

    if (ctx.typeCode === 'DEPOSIT_RECEIPT' || ctx.typeCode === 'DEPOSIT_REFUND' || ctx.refType === 'DEPOSIT') {
      await tx.st_deposit.updateMany({
        where: { id: refId, status: { in: ['PENDING', 'APPROVING'] } },
        data: { status: ctx.action === 'WITHDRAW' ? 'CANCELLED' : 'REJECTED' },
      });
    }
  }

  /** 分发入口已保证 refId 非空，这里统一收窄类型 */
  private rid(ctx: HookContext): bigint {
    return ctx.refId as bigint;
  }

  /**
   * 客户自助「订单提交」通过：生成待完善订单草稿。
   * 客户只描述设备和进场需求，设备选型与价格由业务员在草稿上补齐后再走提交审批。
   */
  private async onCreateRequestDraft(ctx: HookContext, tx: Prisma.TransactionClient): Promise<HookResult> {
    const f = ctx.formData ?? {};
    const startRaw = f.startDate ? toDate(String(f.startDate)) : null;
    const startDate: Date = startRaw ?? new Date();
    const months = Number(f.rentMonths ?? 0) > 0 ? Number(f.rentMonths) : 1;
    const endDate = new Date(startDate.getTime());
    endDate.setMonth(endDate.getMonth() + months);
    endDate.setDate(endDate.getDate() - 1);
    const qty = Number(f.quantity ?? 1) || 1;
    const need = String(f.equipmentNeed ?? '').trim();
    const site = String(f.siteAddress ?? '').trim();
    const phone = String(f.contactPhone ?? '').trim();
    const note = String(f.remark ?? '').trim();

    let siteId: bigint | null = null;
    if (site) {
      const exists = await tx.biz_site.findFirst({ where: { customer_id: ctx.customerId as bigint, name: site.slice(0, 128), is_deleted: 0 } });
      siteId = exists
        ? exists.id
        : (await tx.biz_site.create({
            data: {
              code: await this.number.nextTx(tx, 'SITE'),
              name: site.slice(0, 128),
              customer_id: ctx.customerId as bigint,
              org_id: ctx.orgId,
              address: site.slice(0, 255),
              road_desc: phone ? `现场联系电话 ${phone}`.slice(0, 500) : null,
              created_by: ctx.operatorId,
            },
          })).id;
    }

    const order = await tx.so_order.create({
      data: {
        code: await this.number.nextTx(tx, 'ORDER'),
        customer_id: ctx.customerId as bigint,
        site_id: siteId,
        org_id: ctx.orgId,
        // 归属客户的主业务员，否则“本人负责”数据范围下业务员看不到客户自助提单产生的草稿
        owner_user_id: (await tx.crm_customer.findUnique({ where: { id: ctx.customerId as bigint }, select: { owner_user_id: true } }))?.owner_user_id ?? null,
        rent_type: 'MONTH',
        start_date: startDate,
        end_date: endDate,
        status: 'DRAFT',
        total_amount: new Prisma.Decimal(0),
        deposit_amount: new Prisma.Decimal(0),
        bill_id: ctx.billId,
        remark: `客户提单需求：${need || '未填写设备'} × ${qty}${note ? `；${note}` : ''}`.slice(0, 500),
        created_by: ctx.operatorId,
      },
    });
    // 回写单据引用，后续提交/变更/验收都能按订单追溯
    await tx.biz_bill.update({ where: { id: ctx.billId }, data: { ref_id: order.id } });
    return { data: { orderId: order.id.toString(), code: order.code, status: 'DRAFT' } };
  }

  private async onSubmitApproved(ctx: HookContext, tx: Prisma.TransactionClient) {    const order = await tx.so_order.findUnique({ where: { id: this.rid(ctx) } });
    if (!order) return {};
    if (order.status === 'SUBMITTED' || order.status === 'APPROVING') {
      await tx.so_order.update({ where: { id: order.id }, data: { status: 'APPROVED', updated_by: ctx.operatorId } });
    }
    return { data: { orderId: order.id.toString(), status: 'APPROVED' } };
  }

  /**
   * 变更单审批通过：按白名单字段写回订单；总额按当前设备行/服务行重算；条款快照生成新版本。
   * 审批时复核新增设备可用性：设备已被占用时变更单置为 REJECTED 并写明原因，订单不变。
   */
  private async onChangeApproved(ctx: HookContext, tx: Prisma.TransactionClient) {
    const change = await tx.so_order_change.findUnique({ where: { id: this.rid(ctx) } });
    if (!change) return {};
    if (change.status !== 'APPROVING') return {};
    const after = (change.after_json ?? {}) as Record<string, string | undefined | Array<Record<string, string | undefined>>>;
    const order = await tx.so_order.findUniqueOrThrow({ where: { id: change.order_id } });
    if (!['SIGNED', 'RENTING', 'APPROVED'].includes(order.status)) {
      await tx.so_order_change.update({ where: { id: change.id }, data: { status: 'REJECTED', reason: `审批通过时订单状态为 ${order.status}，变更不再适用` } });
      return { data: { changeId: change.id.toString(), result: 'REJECTED' } };
    }
    const effectiveDate = change.effective_date ?? new Date();

    // ① 新增设备：审批时复核可用性（已被占用/报废 → 变更单驳回，不阻塞审批人）
    const addEquipments = (after.addEquipments ?? []) as Array<Record<string, string | undefined>>;
    if (addEquipments.length) {
      const ids = addEquipments.map((row) => BigInt(String(row.equipmentId)));
      const eqs = await tx.eq_equipment.findMany({ where: { id: { in: ids }, is_deleted: 0 } });
      const invalid = eqs.filter((e) => ['SCRAPPED', 'OFFLINE'].includes(e.status)).map((e) => e.code);
      const busy = await tx.so_order_equipment.findMany({ where: { equipment_id: { in: ids }, is_deleted: 0, status: { in: ['RESERVED', 'RENTING', 'RETURNING'] }, order_id: { not: change.order_id } } });
      const busyCodes = busy.length ? (await tx.eq_equipment.findMany({ where: { id: { in: busy.map((b) => b.equipment_id) } }, select: { code: true } })).map((e) => e.code) : [];
      if (invalid.length || busyCodes.length || eqs.length !== new Set(ids.map(String)).size) {
        const reason = `审批通过时设备不可用（${[...invalid, ...busyCodes].join('、') || '设备不存在'}），变更单自动驳回，请重新发起`;
        const bill = await tx.biz_bill.findUniqueOrThrow({ where: { id: ctx.billId } });
        await tx.wf_operation_log.create({ data: { instance_id: bill.current_instance_id ?? ctx.billId, bill_id: ctx.billId, operator_id: ctx.operatorId, operator_name: 'system', action: 'REJECT', comment: reason } });
        await tx.so_order_change.update({ where: { id: change.id }, data: { status: 'REJECTED', reason: `${change.reason ?? ''}；${reason}`.slice(0, 500) } });
        return { data: { changeId: change.id.toString(), result: 'REJECTED', reason } };
      }
      for (const row of addEquipments) {
        const equipmentId = BigInt(String(row.equipmentId));
        const exists = await tx.so_order_equipment.findFirst({ where: { order_id: change.order_id, equipment_id: equipmentId, is_deleted: 0 } });
        if (exists) continue;
        await tx.so_order_equipment.create({
          data: {
            order_id: change.order_id,
            equipment_id: equipmentId,
            operator_provided: row.operatorProvided ? 1 : 0,
            operator_id: row.operatorId ? BigInt(String(row.operatorId)) : null,
            start_date: row.startDate ? (toDate(String(row.startDate), '设备起租日') ?? effectiveDate) : effectiveDate,
            end_date: row.endDate ? toDate(String(row.endDate), '设备退租日') : null,
            rent_type: String(row.rentType ?? 'MONTH'),
            unit_price: new Prisma.Decimal(String(row.unitPrice ?? 0)),
            deposit_amount: new Prisma.Decimal(String(row.depositAmount ?? 0)),
            // 增派设备一律先落“已预定”：必须办理进场验收后才转为在租（保留验收证据链）。
            status: 'RESERVED',
            active_flag: 1,
            remark: `变更单 ${change.code} 增派`,
            created_by: ctx.operatorId,
          },
        });
        // 设备主档同步预占：否则设备仍显示“闲置”，会被其他订单再次派单造成一机多租。
        await tx.eq_equipment.updateMany({
          where: { id: equipmentId, status: { in: ['IDLE', 'READY'] } },
          data: { status: 'RESERVED', updated_by: ctx.operatorId },
        });
      }
    }
    // ② 减派设备
    for (const id of (after.removeEquipmentIds ?? []) as unknown as string[]) {
      const item = await tx.so_order_equipment.findFirst({ where: { id: BigInt(id), order_id: change.order_id, is_deleted: 0 } });
      if (!item) continue;
      if (item.status === 'RENTING' || item.status === 'RETURNING') {
        await tx.so_order_equipment.update({ where: { id: item.id }, data: { status: 'RETURNING', end_date: effectiveDate, remark: `变更单 ${change.code} 减派`, version: { increment: 1 } } });
      } else {
        await tx.so_order_equipment.update({ where: { id: item.id }, data: { is_deleted: 1, status: 'CANCELLED', active_flag: null, version: { increment: 1 } } });
        const equipment = await tx.eq_equipment.findUnique({ where: { id: item.equipment_id } });
        if (equipment?.status === 'RENTED') await tx.eq_equipment.update({ where: { id: item.equipment_id }, data: { status: 'IDLE' } });
      }
    }
    // ③ 附加服务
    for (const id of (after.removeAddonIds ?? []) as unknown as string[]) {
      await tx.so_order_addon.updateMany({ where: { id: BigInt(id), order_id: change.order_id }, data: { is_deleted: 1, status: 'CANCELLED' } });
    }
    for (const row of (after.updateAddons ?? []) as Array<Record<string, string | undefined>>) {
      const current = await tx.so_order_addon.findFirst({ where: { id: BigInt(String(row.id)), order_id: change.order_id, is_deleted: 0 } });
      if (!current) continue;
      const unitPrice = row.unitPrice !== undefined ? new Prisma.Decimal(String(row.unitPrice)) : current.unit_price;
      const quantity = row.quantity !== undefined ? new Prisma.Decimal(String(row.quantity)) : current.quantity;
      await tx.so_order_addon.update({ where: { id: current.id }, data: { unit_price: unitPrice, quantity, amount: unitPrice.mul(quantity) } });
    }
    for (const row of (after.addAddons ?? []) as Array<Record<string, string | undefined>>) {
      const unitPrice = new Prisma.Decimal(String(row.unitPrice ?? 0));
      const quantity = new Prisma.Decimal(String(row.quantity ?? 1));
      await tx.so_order_addon.create({
        data: {
          order_id: change.order_id,
          order_equipment_id: row.orderEquipmentId ? BigInt(String(row.orderEquipmentId)) : null,
          addon_type: String(row.addonType ?? 'OTHER'),
          name: String(row.name ?? row.addonType ?? '附加服务'),
          price_type: String(row.priceType ?? 'FIXED'),
          unit_price: unitPrice,
          quantity,
          amount: unitPrice.mul(quantity),
          settle_mode: String(row.settleMode ?? 'BILL'),
          cost_amount: new Prisma.Decimal(String(row.costAmount ?? 0)),
          status: 'ACTIVE',
          remark: `变更单 ${change.code} 新增`,
          created_by: ctx.operatorId,
        },
      });
    }
    // ④ 订单基础字段：仅日期与押金；状态与总额不接受外部值
    const patch: Prisma.so_orderUpdateInput = { updated_by: ctx.operatorId };
    const nextStart = after.startDate ? toDate(String(after.startDate), '租赁开始日期')! : order.start_date;
    const nextEnd = after.endDate ? toDate(String(after.endDate), '租赁结束日期')! : order.end_date!;
    if (!(nextStart < nextEnd)) throw new Error('变更后租赁开始日期必须早于结束日期');
    patch.start_date = nextStart;
    patch.end_date = nextEnd;
    if (after.depositAmount !== undefined && after.depositAmount !== '') {
      const deposit = new Prisma.Decimal(String(after.depositAmount));
      if (deposit.isNegative()) throw new Error('押金不能为负');
      patch.deposit_amount = deposit;
    }
    patch.version = { increment: 1 };
    await tx.so_order.update({ where: { id: change.order_id }, data: patch });

    // ⑤ 总额重算 + 快照新版本
    const [items, addons, snapshot] = await Promise.all([
      tx.so_order_equipment.findMany({ where: { order_id: change.order_id, is_deleted: 0 }, orderBy: { id: 'asc' } }),
      tx.so_order_addon.findMany({ where: { order_id: change.order_id, is_deleted: 0, status: 'ACTIVE' }, orderBy: { id: 'asc' } }),
      tx.so_order_clause_snapshot.findFirst({ where: { order_id: change.order_id }, orderBy: { version: 'desc' } }),
    ]);
    const opts = clauseOptions(clauseMap((snapshot?.snapshot as Record<string, unknown> | null)?.clauses));
    const total = estimateTotal(items, addons, opts, { start: nextStart, end: nextEnd });
    const delta = new Prisma.Decimal(total).minus(order.total_amount);
    await tx.so_order.update({ where: { id: change.order_id }, data: { total_amount: new Prisma.Decimal(total) } });

    // 已签合同不能直接覆盖：变更审批通过后生成补充协议并同步合同金额/租期，保留审计链。
    const contract = await tx.ct_contract.findFirst({ where: { order_id: change.order_id, is_deleted: 0, status: { notIn: ['CANCELLED', 'TERMINATED'] } }, orderBy: { version: 'desc' } });
    if (contract) {
      const seq = await tx.ct_contract_amendment.count({ where: { contract_id: contract.id, is_deleted: 0 } }) + 1;
      await tx.ct_contract_amendment.create({
        data: {
          code: await this.number.nextTx(tx, 'CONTRACT_AMEND'),
          contract_id: contract.id,
          seq,
          title: `订单变更 ${change.code}`,
          content: change.reason ?? null,
          field_values: after as Prisma.InputJsonValue,
          amount_delta: delta,
          effective_date: effectiveDate,
          status: 'SIGNED',
          signed_at: new Date(),
          org_id: contract.org_id,
          created_by: ctx.operatorId,
        },
      });
      await tx.ct_contract.update({
        where: { id: contract.id },
        data: {
          amount: new Prisma.Decimal(total),
          start_date: nextStart,
          end_date: nextEnd,
          version: { increment: 1 },
          updated_by: ctx.operatorId,
        },
      });
    }

    await refreshSnapshot(tx, change.order_id, ctx.operatorId);
    await tx.so_order_change.update({ where: { id: change.id }, data: { status: 'APPROVED', amount_delta: delta } });
    return { data: { changeId: change.id.toString(), totalAmount: total } };
  }

  /** 进退场验收通过：按验收结论推进设备行/设备/订单状态 */
  private async onAcceptanceApproved(ctx: HookContext, tx: Prisma.TransactionClient) {
    const acc = await tx.so_acceptance.findUnique({ where: { id: this.rid(ctx) } });
    if (!acc) return {};
    const item = await tx.so_order_equipment.findUnique({ where: { id: acc.order_equipment_id } });
    if (!item) return {};
    const order = await tx.so_order.findUniqueOrThrow({ where: { id: item.order_id } });
    const pass = acc.result === 'PASS';
    if (acc.accept_type === 'IN') {
      if (!pass) {
        // 进场验收不合格：设备行保持"已预留"，不进入在租，需整改后重新验收
        await tx.so_order_equipment.update({ where: { id: item.id }, data: { remark: `进场验收不合格：${acc.issue_desc ?? ''}`.slice(0, 500) } });
        return { executing: true, data: { acceptanceId: acc.id.toString(), result: 'FAIL' } };
      }
      await tx.so_order_equipment.update({ where: { id: item.id }, data: { status: 'RENTING', in_at: acc.accept_at, in_acceptance_id: acc.id } });
      await tx.eq_equipment.update({ where: { id: item.equipment_id }, data: { status: 'RENTED', current_site_id: order.site_id ?? null, updated_by: ctx.operatorId } });
      if (acc.hour_meter) await tx.eq_equipment.update({ where: { id: item.equipment_id }, data: { hour_meter_total: acc.hour_meter } });
      const firstIn = await tx.so_order_equipment.aggregate({
        where: { order_id: item.order_id, is_deleted: 0, in_at: { not: null } },
        _min: { in_at: true },
      });
      const actualStart = firstIn._min.in_at ?? acc.accept_at;
      if (order.status === 'SIGNED') {
        await tx.so_order.update({ where: { id: item.order_id }, data: { status: 'RENTING', actual_start_date: actualStart } });
      } else {
        // 分批进场时不能被后一台设备覆盖为首场起租日。
        await tx.so_order.update({ where: { id: item.order_id }, data: { actual_start_date: actualStart } });
      }
    } else {
      await tx.so_order_equipment.update({
        where: { id: item.id },
        data: { status: pass ? 'RETURNED' : 'RETURNING', active_flag: pass ? null : 1, out_at: pass ? acc.accept_at : item.out_at, out_acceptance_id: pass ? acc.id : item.out_acceptance_id },
      });
      await tx.eq_equipment.update({ where: { id: item.equipment_id }, data: { status: pass ? 'IDLE' : 'REPAIRING', current_site_id: pass ? null : order.site_id ?? null, updated_by: ctx.operatorId } });
      if (pass) {
        const remain = await tx.so_order_equipment.count({ where: { order_id: item.order_id, is_deleted: 0, status: { in: ['RENTING', 'RESERVED', 'RETURNING'] } } });
        const lastOut = await tx.so_order_equipment.aggregate({
          where: { order_id: item.order_id, is_deleted: 0, out_at: { not: null } },
          _max: { out_at: true },
        });
        await tx.so_order.update({
          where: { id: item.order_id },
          data: { status: remain ? 'RETURNING' : 'SETTLING', actual_end_date: remain ? order.actual_end_date : (lastOut._max.out_at ?? acc.accept_at) },
        });
      }
    }
    // 验收单审批完成后流程即结束；只有不合格（待整改）才保留执行中状态。
    return { executing: false, data: { acceptanceId: acc.id.toString() } };
  }

  private async onDepositReceipt(ctx: HookContext, tx: Prisma.TransactionClient) {
    // 锁行后判状态，避免重复回调（流程重试/重复通知）把同一笔押金累加两次。
    const rows = await tx.$queryRawUnsafe<Array<Record<string, any>>>('SELECT * FROM st_deposit WHERE id = ? FOR UPDATE', this.rid(ctx));
    const dep = rows[0];
    if (!dep || dep.status !== 'PENDING') return { executing: false, data: { skipped: true } };
    await tx.st_deposit.update({ where: { id: dep.id }, data: { status: 'RECEIVED', pay_at: dep.pay_at ?? new Date() } });
    if (dep.order_id) {
      // 以「已收妥押金合计」重算，避免重复回调/历史修数造成累计值漂移。
      const received = await tx.st_deposit.aggregate({
        where: { order_id: dep.order_id, direction: 'IN', status: 'RECEIVED', is_deleted: 0 },
        _sum: { amount: true },
      });
      await tx.so_order.update({ where: { id: dep.order_id }, data: { deposit_received: new Prisma.Decimal(received._sum.amount ?? 0) } });
    }
    return { executing: false };
  }

  /**
   * 押金退款审批通过：退款单置 REFUNDED，原押金单累计已退金额，退清后置 REFUNDED。
   *
   * 并发控制（评审 P0-2）：
   * 1. 先对退款单加行锁并复核状态，保证同一退款单重复回调只落账一次；
   * 2. 再对原押金单加行锁，使并发退款/抵扣审批串行化，杜绝 used_amount 读旧值覆盖；
   * 3. 已退金额使用数据库原子 increment，并按锁内余额判定是否退清；
   * 4. 订单押金字段同样加行锁后重算，避免并发扣减出现负数。
   */
  private async onDepositRefund(ctx: HookContext, tx: Prisma.TransactionClient) {
    const refundRows = await tx.$queryRawUnsafe<Array<Record<string, any>>>('SELECT * FROM st_deposit WHERE id = ? FOR UPDATE', this.rid(ctx));
    const refund = refundRows[0];
    if (!refund) throw BizException.notFound('退款单不存在');
    if (refund.status !== 'PENDING') return { executing: false, data: { skipped: true, status: refund.status } };
    // 职责分离：退款申请人不能自己审批退款（SOD_ENFORCE 控制，生产默认开启）
    assertDistinctActor(refund.created_by, ctx.operatorId, '退款申请人与审批人不能为同一人，请由其他有权人员审批');

    const amount = new Prisma.Decimal(refund.amount);
    await tx.st_deposit.update({ where: { id: refund.id }, data: { status: 'REFUNDED', refund_at: new Date() } });

    if (refund.source_id) {
      const sourceRows = await tx.$queryRawUnsafe<Array<Record<string, any>>>('SELECT * FROM st_deposit WHERE id = ? FOR UPDATE', refund.source_id);
      const source = sourceRows[0];
      if (source) {
        const total = new Prisma.Decimal(source.amount);
        const used = new Prisma.Decimal(source.used_amount).plus(amount);
        if (used.greaterThan(total)) {
          throw new BizException(ErrorCode.DEPOSIT_BALANCE_NOT_ENOUGH, '退款金额超过押金可退余额，已阻断本次审批落账');
        }
        const cleared = used.greaterThanOrEqualTo(total);
        await tx.st_deposit.update({
          where: { id: source.id },
          data: {
            used_amount: { increment: amount },
            status: cleared ? 'REFUNDED' : 'RECEIVED',
            refund_at: cleared ? new Date() : source.refund_at,
          },
        });
      }
    }

    if (refund.order_id) {
      const orderRows = await tx.$queryRawUnsafe<Array<Record<string, any>>>('SELECT id, deposit_received FROM so_order WHERE id = ? FOR UPDATE', refund.order_id);
      const order = orderRows[0];
      if (order) {
        const next = new Prisma.Decimal(order.deposit_received).minus(amount);
        await tx.so_order.update({
          where: { id: refund.order_id },
          data: { deposit_received: next.lessThan(0) ? new Prisma.Decimal(0) : next },
        });
      }
      // 押金退清后若应收已核销、设备已全部退场，订单应收口为 CLOSED（否则永远停在待结算）
      const settling = await tx.so_order.findFirst({ where: { id: refund.order_id, status: 'SETTLING', is_deleted: 0 }, select: { id: true, remark: true } });
      if (settling) {
        try {
          await assertClosable(tx, refund.order_id);
          await tx.so_order.update({
            where: { id: refund.order_id },
            data: { status: 'CLOSED', remark: `${settling.remark ?? ''}\n[系统] 应收与押金已全部结清，自动关闭`.trim() },
          });
          await closeLinkedContract(tx, refund.order_id, '订单应收与押金全部结清，合同归档终止');
        } catch {
          // 尚有未结事项，等待后续收款/抵扣或人工关单
        }
      }
    }
    return { executing: false, data: { amount: amount.toFixed(2) } };
  }
}
