import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.module';
import { ScopeService } from '../../common/security/scope.service';
import { NumberService } from '../../common/number/number.service';
import { InstanceService } from '../engine/instance.service';
import { BizException } from '../../common/errors/biz.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { UserContext } from '../../common/auth/user-context';
import { PageQueryDto, pageResult } from '../../common/dto/page.dto';
import { toDecimalString } from '../../common/dto/validators';
import { toDate, today, requireOrgId } from '../../common/utils/id';
import type { WorklogDto, ServiceRequestDto, FinishServiceDto } from './execution.dto';
import { StatusGuardService } from '../../common/dict/status-guard.service';
import { StatusObject } from '@equiphare/shared';

/** 服务请求 → 单据类型映射（docs/04 6 预置 15 类） */
const SERVICE_BILL: Record<string, string> = {
  REPAIR: 'REPAIR_REQUEST',
  MAINTENANCE: 'REPAIR_REQUEST',
  PARTS: 'PARTS_APPLY',
  FUEL: 'FUEL_APPLY',
  OPERATOR: 'STAFF_APPLY',
  TRANSPORT: 'TRANSFER_APPLY',
};

/** 服务类型中文名：单据标题不出现英文码 */
const SERVICE_TYPE_LABEL: Record<string, string> = {
  REPAIR: '报修',
  MAINTENANCE: '保养',
  PARTS: '备件申请',
  FUEL: '油料申请',
  OPERATOR: '操作手申请',
  TRANSPORT: '转运申请',
};

/** 紧急程度 → 故障等级（与表单 FORM_REPAIR.faultLevel 选项保持一致，流程条件分支依赖该值） */
const SERVICE_FAULT_LEVEL: Record<string, string> = {
  LOW: '一般故障',
  NORMAL: '一般故障',
  URGENT: '紧急故障',
  HIGH: '紧急故障',
  STOP: '整机停机',
  CRITICAL: '整机停机',
};

@Injectable()
export class ExecutionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly number: NumberService,
    private readonly instance: InstanceService,
    private readonly guard: StatusGuardService,
  ) {}

  /** 工时 → 订单归属校验：客户按客户归属，内部按数据范围（SELF-only 业务员仅本人订单） */
  private async assertWorklogOrder(user: UserContext, orderId: bigint) {
    return this.scope.assertOrder(user, orderId);
  }

  // ---------------- 工时 ----------------
  async listWorklogs(query: PageQueryDto, user: UserContext) {
    const where: Prisma.ex_worklogWhereInput = { is_deleted: 0 };
    const orderScope = await this.scope.orderScope(user);
    where.order = { is_deleted: 0, ...(orderScope as Prisma.so_orderWhereInput) };
    if (query.orderId) where.order_id = BigInt(query.orderId);
    if (query.status) where.status = query.status;
    if (query.startDate) where.biz_date = { gte: new Date(`${query.startDate}T00:00:00+08:00`) };
    if (query.endDate) where.biz_date = { ...(where.biz_date as object), lte: new Date(`${query.endDate}T23:59:59+08:00`) };
    const [total, rows] = await Promise.all([
      this.prisma.ex_worklog.count({ where }),
      this.prisma.ex_worklog.findMany({ where, orderBy: [{ biz_date: 'desc' }, { id: 'desc' }], skip: query.skip, take: query.pageSize }),
    ]);
    // 列表展示所需的业务名称：订单号、设备编号/名称、填报人。避免前端拿到裸外键无法显示。
    const orderIds = [...new Set(rows.map((r) => r.order_id))];
    const itemIds = [...new Set(rows.map((r) => r.order_equipment_id))];
    const userIds = [...new Set(rows.map((r) => r.reported_by ?? r.created_by).filter((v): v is bigint => !!v))];
    const [orders, items, users] = await Promise.all([
      orderIds.length ? this.prisma.so_order.findMany({ where: { id: { in: orderIds } }, select: { id: true, code: true, customer_id: true } }) : [],
      itemIds.length ? this.prisma.so_order_equipment.findMany({ where: { id: { in: itemIds } }, select: { id: true, equipment_id: true } }) : [],
      userIds.length ? this.prisma.sys_user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [],
    ]);
    const equipmentIds = [...new Set(items.map((i) => i.equipment_id))];
    const equipments = equipmentIds.length ? await this.prisma.eq_equipment.findMany({ where: { id: { in: equipmentIds } }, select: { id: true, code: true, name: true } }) : [];
    const customerIds = [...new Set(orders.map((o) => o.customer_id).filter((v): v is bigint => !!v))];
    const customers = customerIds.length ? await this.prisma.crm_customer.findMany({ where: { id: { in: customerIds } }, select: { id: true, name: true } }) : [];
    return pageResult(
      rows.map((w) => {
        const order = orders.find((o) => o.id === w.order_id);
        const item = items.find((i) => i.id === w.order_equipment_id);
        const eq = equipments.find((e) => e.id === item?.equipment_id);
        const submitter = users.find((u) => u.id === (w.reported_by ?? w.created_by));
        return {
          ...w,
          orderCode: order?.code ?? null,
          customerName: customers.find((c) => c.id === order?.customer_id)?.name ?? null,
          equipmentId: item?.equipment_id?.toString() ?? null,
          equipmentCode: eq?.code ?? null,
          equipmentName: eq?.name ?? null,
          submitterName: submitter?.name ?? null,
        };
      }),
      total,
      query,
    );
  }

  /** 报工：归属校验 + 事务内写读数与工时 + clientRequestId 幂等（并发重试返回 duplicate 而非 500） */
  async createWorklog(dto: WorklogDto, user: UserContext) {
    const orderId = BigInt(dto.orderId);
    const order = await this.assertWorklogOrder(user, orderId);
    if (!['RENTING', 'RETURNING', 'SIGNED'].includes(order.status)) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, `订单状态 ${order.status} 不允许报工`);
    const itemId = BigInt(dto.orderEquipmentId);
    const item = await this.prisma.so_order_equipment.findFirst({ where: { id: itemId, order_id: orderId, is_deleted: 0 } });
    if (!item) throw BizException.notFound('订单设备行不存在');
    if (!['RENTING', 'RETURNING'].includes(item.status)) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, `设备行状态 ${item.status} 不允许报工`);
    const bizDate = dto.bizDate ? toDate(dto.bizDate, '业务日期')! : today();
    const orderEnd = order.end_date ?? order.start_date;
    if (bizDate < order.start_date || bizDate > orderEnd) throw BizException.param('报工日期不在租赁期内');
    const hours = new Prisma.Decimal(toDecimalString(dto.hours ?? 0, '工时'));
    if (hours.lessThan(0) || hours.greaterThan(24)) throw BizException.param('单日工时需在 0~24 之间');
    const volume = dto.volume !== undefined ? new Prisma.Decimal(toDecimalString(dto.volume, '方量')) : undefined;
    if (volume?.lessThan(0)) throw BizException.param('方量不能为负');
    const stopHours = dto.stopHours !== undefined ? new Prisma.Decimal(toDecimalString(dto.stopHours, '停机小时')) : undefined;
    if (stopHours && (stopHours.lessThan(0) || stopHours.greaterThan(24))) throw BizException.param('单日停机小时需在 0~24 之间');
    const clientRequestId = dto.clientRequestId?.trim() || null;
    if (clientRequestId) {
      const dup = await this.prisma.ex_worklog.findFirst({ where: { client_request_id: clientRequestId } });
      if (dup) return { id: dup.id.toString(), duplicate: true, status: dup.status };
    }
    const dupDay = await this.prisma.ex_worklog.findFirst({ where: { order_equipment_id: itemId, biz_date: bizDate, is_deleted: 0, status: { in: ['PENDING', 'SUBMITTED', 'APPROVING', 'CONFIRMED', 'DISPUTED'] } } });
    if (dupDay) throw new BizException(ErrorCode.WORKLOG_DUPLICATE, '该设备当日已报工，请修改原记录或提交争议');

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const reading = await tx.eq_reading.create({
          data: {
            equipment_id: item.equipment_id,
            source_type: dto.source === 'IOT' ? 'IOT' : 'MANUAL',
            read_at: bizDate,
            hour_meter: dto.hourMeter !== undefined ? new Prisma.Decimal(toDecimalString(dto.hourMeter, '小时表读数')) : null,
            run_hours: hours,
          },
        });
        return tx.ex_worklog.create({
          data: {
            order_id: orderId,
            order_equipment_id: itemId,
            biz_date: bizDate,
            source: dto.source ?? 'MANUAL',
            hours,
            volume,
            ton_km: dto.tonKm !== undefined ? new Prisma.Decimal(toDecimalString(dto.tonKm, '吨公里')) : undefined,
            fuel_liters: dto.fuelLiters !== undefined ? new Prisma.Decimal(toDecimalString(dto.fuelLiters, '油耗')) : undefined,
            stop_hours: stopHours,
            stop_reason: dto.stopReason?.trim() || null,
            status: 'SUBMITTED',
            client_request_id: clientRequestId,
            reading_id: reading.id,
            photo_ids: JSON.stringify(dto.photoIds ?? []),
            reported_by: BigInt(user.userId),
            is_backfill: dto.isBackfill ? 1 : 0,
            org_id: order.org_id,
            remark: dto.remark,
            created_by: BigInt(user.userId),
            // 客户自报视为客户已确认，等待公司复核；业务员代报视为公司已确认，等待客户确认。
            confirm_customer_at: user.type === 'CUSTOMER' ? new Date() : undefined,
            confirm_customer_by: user.type === 'CUSTOMER' ? user.userId : undefined,
            confirm_company_at: user.type === 'CUSTOMER' ? undefined : new Date(),
            confirm_company_by: user.type === 'CUSTOMER' ? undefined : BigInt(user.userId),
          },
        });
      });
      return { id: created.id.toString(), duplicate: false, status: created.status };
    } catch (e) {
      // 并发重试：唯一键冲突时返回已存在的记录
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002' && clientRequestId) {
        // client_request_id 为全局唯一键，冲突即视为同一客户端请求的重试
        const dup = await this.prisma.ex_worklog.findFirst({ where: { client_request_id: clientRequestId } });
        if (dup) return { id: dup.id.toString(), duplicate: true, status: dup.status };
      }
      throw e;
    }
  }

  /** 确认工时：客户确认本人订单的工时；公司确认需有订单数据权限 */
  async confirmWorklog(id: bigint, user: UserContext) {
    const log = await this.prisma.ex_worklog.findFirst({ where: { id, is_deleted: 0 } });
    if (!log) throw BizException.notFound('工时记录不存在');
    await this.assertWorklogOrder(user, log.order_id);
    if (log.status === 'CONFIRMED') return { id: id.toString(), status: 'CONFIRMED' };
    if (log.status === 'DISPUTED') throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '争议处理中，不能确认');
    const patch: Prisma.ex_worklogUpdateInput = {};
    if (user.type === 'CUSTOMER') {
      if (log.confirm_customer_at) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '客户已确认');
      patch.confirm_customer_at = new Date();
      patch.confirm_customer_by = user.userId;
    } else {
      if (log.confirm_company_at) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '公司已确认');
      patch.confirm_company_at = new Date();
      patch.confirm_company_by = BigInt(user.userId);
    }
    const both = (log.confirm_customer_at || patch.confirm_customer_at) && (log.confirm_company_at || patch.confirm_company_at);
    if (both) {
      this.guard.assertTransition(StatusObject.WORKLOG, log.status, 'CONFIRMED', { targetType: 'ex_worklog', targetId: id, user, action: 'WORKLOG_CONFIRM' });
      patch.status = 'CONFIRMED';
    }
    const updated = await this.prisma.ex_worklog.update({ where: { id }, data: patch });
    return { id: id.toString(), status: updated.status };
  }

  async disputeWorklog(id: bigint, reason: string, user: UserContext) {
    const log = await this.prisma.ex_worklog.findFirst({ where: { id, is_deleted: 0 } });
    if (!log) throw BizException.notFound('工时记录不存在');
    await this.assertWorklogOrder(user, log.order_id);
    if (log.status === 'DISPUTED') throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '该工时已有未处理的争议');
    if (log.status === 'CONFIRMED' && user.type === 'CUSTOMER') throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '已确认工时不能直接争议，请走服务请求');
    return this.prisma.$transaction(async (tx) => {
      this.guard.assertTransition(StatusObject.WORKLOG, log.status, 'DISPUTED', { targetType: 'ex_worklog', targetId: id, user, action: 'WORKLOG_DISPUTE' });
      await tx.ex_worklog_dispute.create({ data: { worklog_id: id, raise_by: user.type, raise_id: BigInt(user.userId), reason, status: 'OPEN' } });
      await tx.ex_worklog.update({ where: { id }, data: { status: 'DISPUTED' } });
      return { id: id.toString(), status: 'DISPUTED' };
    });
  }

  /** 处理争议：仅内部有订单数据权限者可处理 */
  async resolveDispute(id: bigint, result: string, accept: boolean, user: UserContext) {
    const dispute = await this.prisma.ex_worklog_dispute.findFirst({ where: { id, status: 'OPEN' } });
    if (!dispute) throw BizException.notFound('争议不存在或已处理');
    const log = await this.prisma.ex_worklog.findFirst({ where: { id: dispute.worklog_id, is_deleted: 0 } });
    if (!log) throw BizException.notFound('工时记录不存在');
    await this.assertWorklogOrder(user, log.order_id);
    return this.prisma.$transaction(async (tx) => {
      const next = accept ? 'CONFIRMED' : 'SUBMITTED';
      this.guard.assertTransition(StatusObject.WORKLOG, log.status, next, { targetType: 'ex_worklog', targetId: dispute.worklog_id, user, action: 'WORKLOG_DISPUTE_RESOLVE' });
      await tx.ex_worklog_dispute.update({ where: { id }, data: { status: accept ? 'ACCEPTED' : 'REJECTED', handle_result: result, handled_by: BigInt(user.userId), handled_at: new Date() } });
      await tx.ex_worklog.update({ where: { id: dispute.worklog_id }, data: { status: next } });
      return { id: id.toString(), status: accept ? 'ACCEPTED' : 'REJECTED' };
    });
  }

  /** 争议列表：按当前用户可见订单收口（工时表无 customer_id，经订单归属过滤） */
  async listDisputes(query: PageQueryDto, user: UserContext) {
    const orderScope = await this.scope.orderScope(user);
    const orders = await this.prisma.so_order.findMany({ where: { is_deleted: 0, ...(orderScope as Prisma.so_orderWhereInput) }, select: { id: true } });
    const worklogIds = (await this.prisma.ex_worklog.findMany({ where: { order_id: { in: orders.map((o) => o.id) }, is_deleted: 0 }, select: { id: true } })).map((w) => w.id);
    const where: Prisma.ex_worklog_disputeWhereInput = {
      worklog_id: { in: worklogIds },
      ...(query.status ? { status: query.status } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.ex_worklog_dispute.count({ where }),
      this.prisma.ex_worklog_dispute.findMany({ where, orderBy: { id: 'desc' }, skip: query.skip, take: query.pageSize }),
    ]);
    return pageResult(rows, total, query);
  }

  /** 离线批量补报：逐条幂等，返回每条结果，供移动端弱网重试 */
  async batchWorklogs(items: WorklogDto[], user: UserContext) {
    if (!Array.isArray(items) || items.length === 0 || items.length > 200) throw BizException.param('批量报工数量需在 1~200 之间');
    const results: Array<{ clientRequestId?: string; ok: boolean; id?: string; duplicate?: boolean; error?: string }> = [];
    for (const item of items) {
      try {
        const r = await this.createWorklog(item, user);
        results.push({ clientRequestId: item.clientRequestId, ok: true, id: r.id, duplicate: r.duplicate });
      } catch (e) {
        results.push({ clientRequestId: item.clientRequestId, ok: false, error: e instanceof Error ? e.message : '失败' });
      }
    }
    return { total: results.length, success: results.filter((r) => r.ok).length, results };
  }

  // ---------------- 服务请求 ----------------
  async listServiceRequests(query: PageQueryDto, user: UserContext) {
    const where: Prisma.ex_service_requestWhereInput = { is_deleted: 0, ...(await this.scope.where(user, {})) };
    if (query.status) where.status = query.status;
    if (query.keyword) where.OR = [{ code: { contains: query.keyword } }, { content: { contains: query.keyword } }];
    const [total, rows] = await Promise.all([
      this.prisma.ex_service_request.count({ where }),
      this.prisma.ex_service_request.findMany({ where, orderBy: { id: 'desc' }, skip: query.skip, take: query.pageSize }),
    ]);
    return pageResult(rows, total, query);
  }

  /** 提交服务请求：关联订单时必须通过订单归属校验（客户不能向他人订单提单） */
  async createServiceRequest(dto: ServiceRequestDto, user: UserContext) {
    const requestType = dto.requestType ?? 'REPAIR';
    const billType = SERVICE_BILL[requestType];
    if (!billType) throw BizException.param('不支持的请求类型，退场请走退场验收');
    const orderId = dto.orderId ? BigInt(dto.orderId) : null;
    let customerId: bigint | null = null;
    let orgId = requireOrgId(user);
    if (orderId) {
      const order = await this.scope.assertOrder(user, orderId);
      customerId = order.customer_id;
      orgId = order.org_id;
      if (dto.orderEquipmentId && !(await this.prisma.so_order_equipment.findFirst({ where: { id: BigInt(dto.orderEquipmentId), order_id: orderId, is_deleted: 0 } }))) {
        throw BizException.param('订单设备行不存在');
      }
    }
    const equipmentId = dto.equipmentId ? BigInt(dto.equipmentId) : null;
    // 设备报修/保养是内部维保动作，不必然挂在某张订单上：先按设备当前在租订单带出客户，
    // 仍无客户则允许无客户（自有闲置设备送修），避免运营在设备详情页报修时被“必须指定客户”卡死。
    if (!customerId && equipmentId && !dto.customerId) {
      const renting = await this.prisma.so_order_equipment.findFirst({
        where: { equipment_id: equipmentId, is_deleted: 0, status: { in: ['RENTING', 'RETURNING'] } },
        orderBy: { id: 'desc' },
        select: { order_id: true },
      });
      if (renting) {
        const order = await this.prisma.so_order.findFirst({ where: { id: renting.order_id }, select: { customer_id: true, org_id: true } });
        if (order?.customer_id) {
          customerId = order.customer_id;
          orgId = order.org_id;
        }
      }
    }
    if (!customerId && dto.customerId) {
      customerId = BigInt(dto.customerId);
      await this.scope.assertCustomer(user, customerId);
      if (user.type !== 'CUSTOMER') {
        const customer = await this.prisma.crm_customer.findFirst({ where: { id: customerId, is_deleted: 0 } });
        if (!customer) throw BizException.notFound('客户不存在');
        await this.scope.assertOrg(user, customer.org_id);
        orgId = customer.org_id;
      }
    }
    const expectAt = dto.expectAt ? new Date(dto.expectAt.replace(' ', 'T') + (dto.expectAt.length === 10 ? '' : '+08:00')) : null;
    const code = await this.number.next('SERVICE');
    const req = await this.prisma.ex_service_request.create({
      data: {
        code,
        request_type: requestType,
        order_id: orderId,
        order_equipment_id: dto.orderEquipmentId ? BigInt(dto.orderEquipmentId) : null,
        equipment_id: equipmentId,
        customer_id: customerId,
        requester_type: user.type,
        requester_id: BigInt(user.userId),
        requester_name: dto.requesterName ?? user.name,
        requester_phone: dto.requesterPhone,
        content: dto.content,
        urgency: dto.urgency ?? 'NORMAL',
        expect_at: expectAt,
        photo_ids: JSON.stringify(dto.photoIds ?? []),
        lng: dto.lng !== undefined ? new Prisma.Decimal(toDecimalString(dto.lng, '经度')) : null,
        lat: dto.lat !== undefined ? new Prisma.Decimal(toDecimalString(dto.lat, '纬度')) : null,
        amount: new Prisma.Decimal(toDecimalString(dto.amount ?? 0, '预估金额')),
        bearer: dto.bearer ?? 'CONTRACT',
        status: 'SUBMITTED',
        org_id: orgId,
        owner_user_id: user.type === 'CUSTOMER' ? null : BigInt(user.userId),
        created_by: BigInt(user.userId),
      },
    });
    try {
      const bill = await this.instance.createBill(
        {
          typeCode: billType,
          refType: 'SERVICE_REQUEST',
          refId: req.id.toString(),
          customerId: customerId?.toString(),
          title: `服务请求：${SERVICE_TYPE_LABEL[requestType] ?? requestType} ${code}`,
          // 表单模板（FORM_REPAIR）必填 故障描述/故障等级/发生时间，与业务字段不是同名：
          // 这里统一补齐别名，否则维修单会因“必填项未填写”永远发不出去。
          formData: {
            requestType,
            content: req.content,
            urgency: req.urgency,
            equipmentId: equipmentId?.toString(),
            orderId: orderId?.toString(),
            faultDesc: req.content,
            faultLevel: SERVICE_FAULT_LEVEL[req.urgency ?? ''] ?? req.urgency,
            occurredAt: new Date(expectAt ?? Date.now()).toISOString().slice(0, 19).replace('T', ' '),
            photoIds: req.photo_ids ? JSON.parse(req.photo_ids) : [],
            amount: req.amount.toFixed(2),
          },
        },
        user,
      );
      await this.prisma.ex_service_request.update({ where: { id: req.id }, data: { bill_id: BigInt(bill.billId) } });
      return { id: req.id.toString(), code, bill };
    } catch (e) {
      await this.prisma.ex_service_request.delete({ where: { id: req.id } }).catch(() => undefined);
      throw e;
    }
  }

  private async assertServiceAccess(user: UserContext, req: { id: bigint; customer_id: bigint | null; org_id: bigint }) {
    await this.scope.assertFinanceRow(user, { customer_id: req.customer_id, org_id: req.org_id }, '服务请求');
  }

  async acceptServiceRequest(id: bigint, user: UserContext) {
    const req = await this.prisma.ex_service_request.findFirst({ where: { id, is_deleted: 0 } });
    if (!req) throw BizException.notFound('服务请求不存在');
    await this.assertServiceAccess(user, req);
    this.guard.assertTransition(StatusObject.SERVICE_REQUEST, req.status, 'ACCEPTED', { targetType: 'ex_service_request', targetId: id, user, action: 'SERVICE_ACCEPT' });
    const updated = await this.prisma.ex_service_request.update({
      where: { id },
      data: { status: 'ACCEPTED', accepted_by: req.accepted_by ?? BigInt(user.userId), accepted_at: new Date(), owner_user_id: req.owner_user_id ?? BigInt(user.userId), updated_by: BigInt(user.userId) },
    });
    if (req.equipment_id && ['REPAIR', 'MAINTENANCE', 'TRANSPORT'].includes(req.request_type)) {
      const nextStatus = req.request_type === 'TRANSPORT' ? 'IN_TRANSIT' : req.request_type === 'MAINTENANCE' ? 'MAINTENANCE' : 'REPAIRING';
      await this.prisma.eq_equipment.updateMany({
        where: { id: req.equipment_id, is_deleted: 0, status: { notIn: ['SCRAPPED', nextStatus] } },
        data: { status: nextStatus },
      });
    }
    return updated;
  }

  /** 完成服务请求：登记费用与承担方；客户承担的费用进入结算扣款 */
  async finishServiceRequest(id: bigint, dto: FinishServiceDto, user: UserContext) {
    const req = await this.prisma.ex_service_request.findFirst({ where: { id, is_deleted: 0 } });
    if (!req) throw BizException.notFound('服务请求不存在');
    await this.assertServiceAccess(user, req);
    this.guard.assertTransition(StatusObject.SERVICE_REQUEST, req.status, 'FINISHED', { targetType: 'ex_service_request', targetId: id, user, action: 'SERVICE_FINISH' });
    const amount = dto.amount !== undefined ? new Prisma.Decimal(toDecimalString(dto.amount, '费用金额')) : req.amount;
    if (amount.lessThan(0)) throw BizException.param('费用金额不能为负');
    const finished = await this.prisma.ex_service_request.update({
      where: { id },
      data: { status: 'FINISHED', finished_at: new Date(), amount, cost_amount: dto.costAmount !== undefined ? new Prisma.Decimal(toDecimalString(dto.costAmount, '成本金额')) : req.cost_amount, bearer: dto.bearer ?? req.bearer, updated_by: BigInt(user.userId) },
    });
    if (req.equipment_id && ['REPAIR', 'MAINTENANCE', 'TRANSPORT'].includes(req.request_type)) {
      const activeLine = await this.prisma.so_order_equipment.findFirst({
        where: {
          equipment_id: req.equipment_id,
          is_deleted: 0,
          status: { in: ['RESERVED', 'RENTING', 'RETURNING'] },
          ...(req.order_id ? { order_id: req.order_id } : {}),
        },
        orderBy: { id: 'desc' },
        select: { status: true },
      });
      const nextStatus = activeLine?.status === 'RETURNING'
        ? 'RETURNING'
        : activeLine?.status === 'RESERVED'
          ? 'RESERVED'
          : activeLine
            ? 'RENTED'
            : 'IDLE';
      await this.prisma.eq_equipment.updateMany({
        where: { id: req.equipment_id, is_deleted: 0, status: { not: 'SCRAPPED' } },
        data: { status: nextStatus },
      });
    }
    return finished;
  }
}
