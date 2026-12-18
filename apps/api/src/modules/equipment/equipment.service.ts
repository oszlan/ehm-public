import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.module';
import { ScopeService } from '../../common/security/scope.service';
import { FieldPermissionService } from '../../common/security/field-permission.service';
import { NumberService } from '../../common/number/number.service';
import { BizException } from '../../common/errors/biz.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { UserContext } from '../../common/auth/user-context';
import { pageResult, type PageQueryDto } from '../../common/dto/page.dto';
import { daysBetween, requireOrgId, toDate, today } from '../../common/utils/id';
import { normalizeTypeSchema } from '@equiphare/shared';

/** 设备状态机（docs/03 5.1）：只允许合法流转，非法流转直接拒绝 */
const EQ_TRANSITIONS: Record<string, string[]> = {
  IDLE: ['RESERVED', 'RENTED', 'IN_TRANSIT', 'REPAIRING', 'MAINTENANCE', 'OFFLINE', 'SCRAPPED'],
  RESERVED: ['RENTED', 'IN_TRANSIT', 'IDLE', 'OFFLINE'],
  RENTED: ['RETURNING', 'IDLE', 'REPAIRING', 'IN_TRANSIT', 'OFFLINE'],
  RETURNING: ['IDLE', 'RENTED', 'IN_TRANSIT', 'REPAIRING', 'OFFLINE'],
  IN_TRANSIT: ['IDLE', 'RENTED', 'RESERVED', 'REPAIRING'],
  REPAIRING: ['IDLE', 'MAINTENANCE', 'SCRAPPED'],
  MAINTENANCE: ['IDLE', 'REPAIRING'],
  OFFLINE: ['IDLE', 'REPAIRING', 'SCRAPPED'],
  SCRAPPED: [],
};

@Injectable()
export class EquipmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly fieldPerm: FieldPermissionService,
    private readonly number: NumberService,
  ) {}

  async list(query: PageQueryDto, user: UserContext) {
    const where: Prisma.eq_equipmentWhereInput = { is_deleted: 0 };
    let customerOrderIds: bigint[] = [];
    if (user.type === 'CUSTOMER') {
      const orders = await this.prisma.so_order.findMany({ where: { customer_id: BigInt(user.customerId!), is_deleted: 0, status: { notIn: ['CLOSED', 'CANCELLED'] } }, select: { id: true } });
      customerOrderIds = orders.map((o) => o.id);
      const rows = await this.prisma.so_order_equipment.findMany({ where: { order_id: { in: customerOrderIds }, is_deleted: 0 }, select: { equipment_id: true } });
      where.id = { in: [...new Set(rows.map((r) => r.equipment_id))] };
    } else {
      Object.assign(where, await this.scope.where(user, { ownerField: null, selfAsOrg: true }));
    }
    if (query.keyword) {
      where.OR = [
        { code: { contains: query.keyword } },
        { name: { contains: query.keyword } },
        { plate_no: { contains: query.keyword } },
        { sn: { contains: query.keyword } },
      ];
    }
    if (query.status) where.status = { in: query.status.split(',') };
    if ((query as any).equipmentType) where.equipment_type = String((query as any).equipmentType);
    if ((query as any).ownershipType) where.ownership_type = String((query as any).ownershipType);
    if (query.orgId) where.org_id = BigInt(query.orgId);
    const [total, rows] = await Promise.all([
      this.prisma.eq_equipment.count({ where }),
      this.prisma.eq_equipment.findMany({ where, orderBy: { id: 'desc' }, skip: query.skip, take: query.pageSize }),
    ]);
    const masked = await this.fieldPerm.mask(user, 'equipment', rows as unknown as Record<string, unknown>[]);
    // 列表附带当前租用信息：在租/预留设备显示客户与矿区，避免前端显示成“待调度”
    const eqIds = rows.map((r) => r.id);
    const bindings = eqIds.length
      ? await this.prisma.so_order_equipment.findMany({
          where: {
            equipment_id: { in: eqIds },
            is_deleted: 0,
            status: { in: ['RENTING', 'RESERVED'] },
            ...(user.type === 'CUSTOMER' ? { order_id: { in: customerOrderIds } } : {}),
          },
          orderBy: { id: 'desc' },
          select: { equipment_id: true, order_id: true, status: true },
        })
      : [];
    const currentByEq = new Map<bigint, { orderId: bigint; status: string }>();
    for (const b of bindings) if (!currentByEq.has(b.equipment_id)) currentByEq.set(b.equipment_id, { orderId: b.order_id, status: b.status });
    const currentOrderIds = [...new Set([...currentByEq.values()].map((v) => v.orderId))];
    const currentOrders = currentOrderIds.length
      ? await this.prisma.so_order.findMany({
          where: { id: { in: currentOrderIds }, is_deleted: 0 },
          select: { id: true, customer_id: true, site_id: true },
        })
      : [];
    const customerIds = [...new Set(currentOrders.map((o) => o.customer_id))];
    const siteIds = [...new Set(currentOrders.map((o) => o.site_id).filter((v): v is bigint => !!v))];
    const [customers, sites] = await Promise.all([
      customerIds.length ? this.prisma.crm_customer.findMany({ where: { id: { in: customerIds } }, select: { id: true, name: true } }) : [],
      siteIds.length ? this.prisma.biz_site.findMany({ where: { id: { in: siteIds } }, select: { id: true, name: true } }) : [],
    ]);
    const enriched = masked.map((r) => {
      const cur = currentByEq.get((r as any).id as bigint);
      const order = cur ? currentOrders.find((o) => o.id === cur.orderId) : undefined;
      // 展示状态以实时有效占用为准：已在租/已预留优先于设备档案里的历史状态，避免“闲置却挂客户项目”的矛盾
      const effectiveStatus = cur?.status === 'RENTING' ? 'RENTED' : cur?.status === 'RESERVED' ? 'RESERVED' : r.status;
      return {
        ...r,
        status: effectiveStatus,
        customer_name: order ? customers.find((c) => c.id === order.customer_id)?.name ?? null : null,
        project_name: order?.site_id ? sites.find((s) => s.id === order.site_id)?.name ?? null : null,
        rent_status: cur?.status ?? null,
      };
    });
    return pageResult(enriched, total, query);
  }

  async listTypes() {
    return this.prisma.eq_type.findMany({ where: { is_deleted: 0 }, orderBy: [{ sort: 'asc' }, { id: 'asc' }] });
  }

  async createType(input: Record<string, unknown>, user: UserContext) {
    const code = String(input.code ?? '').trim().toUpperCase();
    if (!code || !input.name) throw BizException.param('类型编码与名称必填');
    const dup = await this.prisma.eq_type.findFirst({ where: { code } });
    if (dup) throw BizException.param('设备类型编码已存在');
    return this.prisma.eq_type.create({
      data: {
        code,
        name: String(input.name),
        category: String(input.category ?? 'EXCAVATOR'),
        icon: str(input.icon),
        fields_schema: (input.fieldsSchema ?? []) as Prisma.InputJsonValue,
        status: 'ENABLED',
        sort: input.sort !== undefined ? Number(input.sort) : 0,
      },
    });
  }

  async updateType(id: bigint, input: Record<string, unknown>) {
    const before = await this.prisma.eq_type.findFirst({ where: { id, is_deleted: 0 } });
    if (!before) throw BizException.notFound('设备类型不存在');
    return this.prisma.eq_type.update({
      where: { id },
      data: {
        name: str(input.name) ?? before.name,
        category: str(input.category) ?? before.category,
        icon: input.icon !== undefined ? str(input.icon) : before.icon,
        fields_schema: input.fieldsSchema === undefined ? undefined : (input.fieldsSchema as Prisma.InputJsonValue),
        status: str(input.status) ?? before.status,
        sort: input.sort !== undefined ? Number(input.sort) : before.sort,
      },
    });
  }

  async detail(id: bigint, user: UserContext) {
    const eq = await this.scope.assertEquipment(user, id);
    const [certs, plans, repairs, operators, currentOrderEq, files, statusLogs, typeDef, readings] = await Promise.all([
      this.prisma.eq_cert.findMany({ where: { equipment_id: id, is_deleted: 0 }, orderBy: { expire_date: 'asc' } }),
      this.prisma.eq_maintenance_plan.findMany({ where: { equipment_id: id, is_deleted: 0 } }),
      // 维修记录 = 该设备的报修/服务请求（真实业务都落在 ex_service_request；eq_repair_order 仅历史遗留）
      this.prisma.ex_service_request.findMany({
        where: { equipment_id: id, is_deleted: 0 },
        orderBy: { id: 'desc' },
        take: 20,
        select: { id: true, code: true, request_type: true, content: true, urgency: true, status: true, cost_amount: true, created_at: true, finished_at: true },
      }),
      this.prisma.eq_operator_bind.findMany({ where: { equipment_id: id, status: 'ACTIVE' } }),
      this.prisma.so_order_equipment.findFirst({
        where: { equipment_id: id, status: { in: ['RENTING', 'RESERVED'] } },
        orderBy: { id: 'desc' },
      }),
      this.prisma.sys_file.findMany({ where: { biz_type: 'equipment', biz_id: id, is_deleted: 0 }, orderBy: { id: 'desc' } }),
      this.prisma.eq_status_log.findMany({ where: { equipment_id: id }, orderBy: { id: 'desc' }, take: 50 }),
      eq.equipment_type ? this.prisma.eq_type.findFirst({ where: { code: eq.equipment_type } }) : null,
      this.prisma.eq_reading.findMany({ where: { equipment_id: id }, orderBy: { read_at: 'desc' }, take: 20 }),
    ]);
    const [masked] = await this.fieldPerm.mask(user, 'equipment', [eq as unknown as Record<string, unknown>]);
    // 所属组织名称：设备按 org_id 归属片区，详情页直接展示组织名而不是裸 ID
    const org = eq.org_id ? await this.prisma.sys_org.findFirst({ where: { id: eq.org_id }, select: { name: true } }) : null;
    return {
      ...masked,
      orgName: org?.name ?? null,
      typeDef,
      certs,
      files,
      statusLogs,
      readings,
      maintenancePlans: plans,
      recentRepairs: repairs.map((r) => ({
        id: r.id.toString(),
        code: r.code,
        request_type: r.request_type,
        fault_desc: r.content,
        urgency: r.urgency,
        status: r.status,
        cost_amount: r.cost_amount,
        created_at: r.created_at,
        finished_at: r.finished_at,
      })),
      operators: operators.map((o) => ({ operatorId: o.operator_id.toString(), startDate: o.start_date })),
      currentRental: currentOrderEq ? { orderId: currentOrderEq.order_id.toString(), status: currentOrderEq.status } : null,
    };
  }

  /** 设置/清除设备主照片；只接受挂在本设备下、未删除的照片类附件 */
  async setMainPhoto(id: bigint, fileId: bigint | null, user: UserContext) {
    const eq = await this.scope.assertEquipment(user, id);
    if (fileId) {
      const file = await this.prisma.sys_file.findFirst({
        where: { id: fileId, biz_type: 'equipment', biz_id: id, is_deleted: 0 },
        select: { id: true, attachment_category: true, mime: true },
      });
      if (!file) throw BizException.param('该附件不属于本设备');
      if ((file.attachment_category ?? '') !== 'PHOTO' && !String(file.mime ?? '').startsWith('image/')) {
        throw BizException.param('主照片必须是设备照片类附件');
      }
    }
    return this.prisma.eq_equipment.update({ where: { id: eq.id }, data: { main_photo_file_id: fileId } });
  }

  async create(input: Record<string, unknown>, user: UserContext) {
    const code = str(input.code) ?? (await this.number.next('EQUIPMENT'));
    const ownership = str(input.ownershipType) ?? 'SELF';
    if (!['SELF', 'LEASE_IN'].includes(ownership)) throw BizException.param('ownershipType 仅支持 SELF / LEASE_IN');
    const orgId = input.orgId ? BigInt(String(input.orgId)) : requireOrgId(user);
    await this.scope.assertOrg(user, orgId);
    const patch = {
      lease_in_price: input.leaseInPrice !== undefined ? new Prisma.Decimal(String(input.leaseInPrice)) : undefined,
      lease_in_unit: str(input.leaseInUnit),
      supplier_id: input.supplierId ? BigInt(String(input.supplierId)) : undefined,
      upstream_contract_id: input.upstreamContractId ? BigInt(String(input.upstreamContractId)) : undefined,
      purchase_price: input.purchasePrice !== undefined ? new Prisma.Decimal(String(input.purchasePrice)) : undefined,
    };
    await this.fieldPerm.assertEditable(user, 'equipment', {
      lease_in_price: patch.lease_in_price,
      lease_in_unit: patch.lease_in_unit,
      supplier_id: patch.supplier_id,
      upstream_contract_id: patch.upstream_contract_id,
      purchase_price: patch.purchase_price,
    });
    if (ownership === 'LEASE_IN') {
      const ownerName = str(input.ownerName);
      if ((!patch.supplier_id && !ownerName) || !patch.lease_in_price || !patch.lease_in_unit) {
        throw BizException.param('转租设备必须填写上游供应商或机主、上游租金与计价单位');
      }
    }
    const category = str(input.category) ?? 'EXCAVATOR';
    const equipmentType = str(input.equipmentType);
    if (equipmentType) {
      const typeDef = await this.prisma.eq_type.findFirst({ where: { code: equipmentType, status: 'ENABLED', is_deleted: 0 } });
      if (!typeDef) throw BizException.param('设备类型不存在或已停用');
      if (typeDef.category !== category) throw BizException.param('设备类型与设备大类不匹配');
      const schema = normalizeTypeSchema(typeDef.fields_schema);
      const attrs = (input.attributes ?? {}) as Record<string, unknown>;
      const missing = schema.filter((f) => f.required && (attrs[f.code] === undefined || attrs[f.code] === null || attrs[f.code] === '')).map((f) => f.label);
      if (missing.length) throw BizException.param(`该设备类型必填档案项未填写：${missing.join('、')}`);
    }
    const created = await this.prisma.eq_equipment.create({
      data: {
        code,
        name: str(input.name) ?? '',
        category,
        equipment_type: equipmentType,
        brand: str(input.brand),
        model: str(input.model),
        tonnage: input.tonnage !== undefined && input.tonnage !== '' ? new Prisma.Decimal(String(input.tonnage)) : null,
        factory_year: input.factoryYear ? Number(input.factoryYear) : null,
        sn: str(input.sn),
        engine_no: str(input.engineNo),
        plate_no: str(input.plateNo),
        asset_no: str(input.assetNo),
        color: str(input.color),
        condition_grade: str(input.conditionGrade),
        emission_standard: str(input.emissionStandard),
        fuel_type: str(input.fuelType),
        operating_weight: dec(input.operatingWeight),
        rated_power: dec(input.ratedPower),
        bucket_capacity: dec(input.bucketCapacity),
        load_capacity: dec(input.loadCapacity),
        max_lift: dec(input.maxLift),
        dimensions: str(input.dimensions),
        attributes: (input.attributes ?? {}) as Prisma.InputJsonValue,
        ownership_type: ownership,
        supplier_id: patch.supplier_id ?? null,
        owner_name: str(input.ownerName),
        owner_contact: str(input.ownerContact),
        lease_in_price: patch.lease_in_price ?? null,
        lease_in_unit: patch.lease_in_unit ?? null,
        upstream_contract_id: patch.upstream_contract_id ?? null,
        purchase_date: input.purchaseDate ? toDate(String(input.purchaseDate), '购置日期') : null,
        purchase_price: patch.purchase_price ?? null,
        purchase_vendor: str(input.purchaseVendor),
        warranty_end: input.warrantyEnd ? toDate(String(input.warrantyEnd), '质保到期日') : null,
        insurance_company: str(input.insuranceCompany),
        insurance_no: str(input.insuranceNo),
        status: 'IDLE',
        org_id: orgId,
        current_site_id: input.currentSiteId ? BigInt(String(input.currentSiteId)) : null,
        gps_no: str(input.gpsNo),
        hour_meter_total: input.hourMeterTotal !== undefined ? new Prisma.Decimal(String(input.hourMeterTotal)) : new Prisma.Decimal(0),
        next_maintenance_hours: dec(input.nextMaintenanceHours),
        driver_name: str(input.driverName),
        remark: str(input.remark),
        created_by: BigInt(user.userId),
      },
    });
    await this.prisma.eq_status_log.create({
      data: {
        equipment_id: created.id,
        from_status: null,
        to_status: 'IDLE',
        reason: '设备建档',
        biz_type: 'EQUIPMENT_CREATE',
        biz_id: created.id,
        operator_id: BigInt(user.userId),
        operator_name: user.name,
      },
    });
    return created;
  }

  async update(id: bigint, input: Record<string, unknown>, user: UserContext) {
    const before = await this.prisma.eq_equipment.findFirst({ where: { id, is_deleted: 0 } });
    if (!before) throw BizException.notFound('设备不存在');
    await this.scope.assertOrg(user, before.org_id);
    const patch: Prisma.eq_equipmentUpdateInput = {
      name: str(input.name) ?? before.name,
      category: str(input.category) ?? before.category,
      equipment_type: input.equipmentType !== undefined ? str(input.equipmentType) ?? null : before.equipment_type,
      brand: str(input.brand) ?? before.brand,
      model: str(input.model) ?? before.model,
      sn: str(input.sn) ?? before.sn,
      engine_no: str(input.engineNo) ?? before.engine_no,
      plate_no: str(input.plateNo) ?? before.plate_no,
      asset_no: str(input.assetNo) ?? before.asset_no,
      color: str(input.color) ?? before.color,
      condition_grade: str(input.conditionGrade) ?? before.condition_grade,
      emission_standard: str(input.emissionStandard) ?? before.emission_standard,
      fuel_type: str(input.fuelType) ?? before.fuel_type,
      operating_weight: input.operatingWeight !== undefined ? dec(input.operatingWeight) : before.operating_weight,
      rated_power: input.ratedPower !== undefined ? dec(input.ratedPower) : before.rated_power,
      bucket_capacity: input.bucketCapacity !== undefined ? dec(input.bucketCapacity) : before.bucket_capacity,
      load_capacity: input.loadCapacity !== undefined ? dec(input.loadCapacity) : before.load_capacity,
      max_lift: input.maxLift !== undefined ? dec(input.maxLift) : before.max_lift,
      dimensions: str(input.dimensions) ?? before.dimensions,
      attributes: input.attributes === undefined ? undefined : (input.attributes as Prisma.InputJsonValue),
      owner_name: str(input.ownerName) ?? before.owner_name,
      owner_contact: str(input.ownerContact) ?? before.owner_contact,
      purchase_vendor: str(input.purchaseVendor) ?? before.purchase_vendor,
      warranty_end: input.warrantyEnd ? toDate(String(input.warrantyEnd), '质保到期日') : before.warranty_end,
      insurance_company: str(input.insuranceCompany) ?? before.insurance_company,
      insurance_no: str(input.insuranceNo) ?? before.insurance_no,
      next_maintenance_hours: input.nextMaintenanceHours !== undefined ? dec(input.nextMaintenanceHours) : before.next_maintenance_hours,
      gps_no: str(input.gpsNo) ?? before.gps_no,
      driver_name: str(input.driverName) ?? before.driver_name,
      remark: str(input.remark) ?? before.remark,
      updated_by: BigInt(user.userId),
    };
    if (input.factoryYear !== undefined) patch.factory_year = input.factoryYear ? Number(input.factoryYear) : null;
    if (input.purchaseDate !== undefined) patch.purchase_date = input.purchaseDate ? toDate(String(input.purchaseDate), '购置日期') : null;
    if (input.ownerName !== undefined && before.ownership_type !== 'LEASE_IN') {
      throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '仅转租设备需要填写设备主信息');
    }
    const nextTypeCode = input.equipmentType !== undefined ? str(input.equipmentType) ?? null : before.equipment_type;
    if (nextTypeCode) {
      const typeDef = await this.prisma.eq_type.findFirst({ where: { code: nextTypeCode, status: 'ENABLED', is_deleted: 0 } });
      if (!typeDef) throw BizException.param('设备类型不存在或已停用');
      if (typeDef.category !== patch.category) throw BizException.param('设备类型与设备大类不匹配');
      if (input.attributes !== undefined || input.equipmentType !== undefined) {
        const schema = normalizeTypeSchema(typeDef.fields_schema);
        const attrs = (input.attributes !== undefined ? input.attributes : before.attributes) as Record<string, unknown>;
        const missing = schema.filter((f) => f.required && (attrs?.[f.code] === undefined || attrs?.[f.code] === null || attrs?.[f.code] === '')).map((f) => f.label);
        if (missing.length) throw BizException.param(`该设备类型必填档案项未填写：${missing.join('、')}`);
      }
    }
    if (input.leaseInPrice !== undefined || input.supplierId !== undefined || input.purchasePrice !== undefined) {
      await this.fieldPerm.assertEditable(user, 'equipment', {
        lease_in_price: input.leaseInPrice,
        supplier_id: input.supplierId,
        purchase_price: input.purchasePrice,
      });
      if (input.leaseInPrice !== undefined) patch.lease_in_price = new Prisma.Decimal(String(input.leaseInPrice));
      if (input.purchasePrice !== undefined) patch.purchase_price = new Prisma.Decimal(String(input.purchasePrice));
      if (input.supplierId !== undefined) patch.supplier_id = input.supplierId ? BigInt(String(input.supplierId)) : null;
    }
    if (input.tonnage !== undefined) patch.tonnage = new Prisma.Decimal(String(input.tonnage));
    if (input.hourMeterTotal !== undefined) {
      patch.hour_meter_total = new Prisma.Decimal(String(input.hourMeterTotal));
      patch.hour_meter_updated_at = new Date();
    }
    return this.prisma.eq_equipment.update({ where: { id }, data: patch });
  }

  /** 仍处于有效占用（预占/在租/退场中）的订单设备行 */
  private async activeOccupations(equipmentId: bigint) {
    return this.prisma.so_order_equipment.findMany({
      where: { equipment_id: equipmentId, is_deleted: 0, active_flag: 1, status: { in: ['RESERVED', 'RENTING', 'RETURNING'] } },
      include: { order: { select: { code: true } } },
    });
  }

  async changeStatus(id: bigint, status: string, reason: string, user: UserContext) {
    const eq = await this.prisma.eq_equipment.findFirst({ where: { id, is_deleted: 0 } });
    if (!eq) throw BizException.notFound('设备不存在');
    await this.scope.assertOrg(user, eq.org_id);
    if (!(EQ_TRANSITIONS[eq.status] ?? []).includes(status)) {
      throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, `设备状态不允许从 ${eq.status} 变更为 ${status}`);
    }
    // 占用一致性：存在未结束订单挂单时，禁止手动转为闲置/停用/报废/维修/保养等脱离占用的状态；
    // 需先在对应订单上完成退场验收，或驳回/撤回/取消订单解除占用后再转态。
    const KEEP_OCCUPIED = ['RESERVED', 'RENTED', 'RETURNING', 'IN_TRANSIT'];
    const occupations = await this.activeOccupations(id);
    if (occupations.length && !KEEP_OCCUPIED.includes(status)) {
      const codes = [...new Set(occupations.map((o) => o.order?.code).filter(Boolean))].join('、');
      throw new BizException(
        ErrorCode.STATUS_NOT_ALLOWED,
        `设备仍被订单 ${codes || '未结束挂单'} 占用，请先完成该订单的退场验收，或驳回/撤回/取消订单解除占用后，再变更设备状态`,
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.eq_equipment.update({
        where: { id },
        data: { status, remark: reason ? `${eq.remark ?? ''}\n[${new Date().toISOString()}] ${reason}`.trim() : eq.remark, updated_by: BigInt(user.userId) },
      });
      await tx.eq_status_log.create({
        data: {
          equipment_id: id,
          from_status: eq.status,
          to_status: status,
          reason,
          biz_type: 'MANUAL',
          operator_id: BigInt(user.userId),
          operator_name: user.name,
        },
      });
      return row;
    });
  }

  // ---------------- 证照 ----------------
  async addCert(equipmentId: bigint, input: Record<string, unknown>, user: UserContext) {
    const eq = await this.scope.assertEquipment(user, equipmentId);
    const expire = input.expireDate ? toDate(String(input.expireDate), '到期日') : null;
    if (!expire) throw BizException.param('证照到期日必填');
    const warn = input.warnDays !== undefined ? Number(input.warnDays) : 30;
    return this.prisma.eq_cert.create({
      data: {
        equipment_id: equipmentId,
        cert_type: str(input.certType) ?? 'OTHER',
        cert_no: str(input.certNo),
        issue_org: str(input.issueOrg),
        start_date: input.startDate ? toDate(String(input.startDate), '开始日期') : null,
        expire_date: expire,
        warn_days: warn,
        file_id: input.fileId ? BigInt(String(input.fileId)) : null,
        status: 'VALID',
        remark: str(input.remark),
        created_by: BigInt(user.userId),
      },
    });
  }

  async updateCert(id: bigint, input: Record<string, unknown>, user: UserContext) {
    const cert = await this.prisma.eq_cert.findFirst({ where: { id, is_deleted: 0 } });
    if (!cert) throw BizException.notFound('证照不存在');
    await this.scope.assertEquipment(user, cert.equipment_id);
    return this.prisma.eq_cert.update({
      where: { id },
      data: {
        cert_no: str(input.certNo) ?? cert.cert_no,
        issue_org: str(input.issueOrg) ?? cert.issue_org,
        expire_date: input.expireDate ? toDate(String(input.expireDate), '到期日') : cert.expire_date,
        warn_days: input.warnDays !== undefined ? Number(input.warnDays) : cert.warn_days,
        file_id: input.fileId ? BigInt(String(input.fileId)) : cert.file_id,
        status: str(input.status) ?? cert.status,
        updated_by: BigInt(user.userId),
      },
    });
  }

  /** 证照预警：按 warn_days 逐条计算，包含已过期（remaining<0） */
  async certWarnings(user: UserContext, days = 30) {
    const scopeWhere = await this.scope.where(user, { ownerField: null, selfAsOrg: true });
    const eqs = await this.prisma.eq_equipment.findMany({ where: { is_deleted: 0, ...scopeWhere }, select: { id: true, code: true, name: true, org_id: true } });
    const ids = eqs.map((e) => e.id);
    if (!ids.length) return [];
    const today = new Date();
    const certs = await this.prisma.eq_cert.findMany({
      where: { equipment_id: { in: ids }, is_deleted: 0, status: { notIn: ['REVOKED'] } },
      orderBy: { expire_date: 'asc' },
    });
    return certs
      .map((c) => {
        const remaining = c.expire_date ? daysBetween(today, c.expire_date) : 0;
        const warnAt = c.warn_days ?? days;
        const eq = eqs.find((e) => e.id === c.equipment_id);
        return {
          certId: c.id.toString(),
          equipmentId: c.equipment_id.toString(),
          equipmentCode: eq?.code,
          equipmentName: eq?.name,
          certType: c.cert_type,
          certNo: c.cert_no,
          expireDate: c.expire_date,
          remainingDays: remaining,
          level: remaining < 0 ? 'EXPIRED' : remaining <= warnAt ? 'WARNING' : 'NORMAL',
        };
      })
      .filter((c) => c.level !== 'NORMAL');
  }

  // ---------------- 保养 ----------------
  async addMaintenancePlan(equipmentId: bigint, input: Record<string, unknown>, user: UserContext) {
    await this.scope.assertEquipment(user, equipmentId);
    return this.prisma.eq_maintenance_plan.create({
      data: {
        equipment_id: equipmentId,
        plan_name: str(input.planName) ?? '常规保养',
        cycle_type: str(input.cycleType) ?? 'HOURS',
        cycle_value: new Prisma.Decimal(String(input.cycleValue ?? 250)),
        last_done_at: input.lastDoneAt ? toDate(String(input.lastDoneAt), '上次完成日') : null,
        last_done_hours: input.lastDoneHours !== undefined ? new Prisma.Decimal(String(input.lastDoneHours)) : null,
        next_due_at: input.nextDueAt ? toDate(String(input.nextDueAt), '下次到期日') : null,
        next_due_hours: input.nextDueHours !== undefined ? new Prisma.Decimal(String(input.nextDueHours)) : null,
        warn_before: new Prisma.Decimal(String(input.warnBefore ?? 20)),
        created_by: BigInt(user.userId),
      },
    });
  }

  async addMaintenanceRecord(equipmentId: bigint, input: Record<string, unknown>, user: UserContext) {
    const eq = await this.scope.assertEquipment(user, equipmentId);
    // 维修/保养完工时若该设备有在处理中的报修单，直接关联并置为已完成：
    // 否则报修单永远停在“处理中”，设备详情的维修历史与报修记录也对不上。
    const pendingRepair = await this.prisma.ex_service_request.findFirst({
      where: { equipment_id: equipmentId, is_deleted: 0, status: { in: ['SUBMITTED', 'PROCESSING'] } },
      orderBy: { id: 'desc' },
      select: { id: true },
    });
    const record = await this.prisma.eq_maintenance_record.create({
      data: {
        equipment_id: equipmentId,
        plan_id: input.planId ? BigInt(String(input.planId)) : null,
        record_type: str(input.recordType) ?? 'MAINTAIN',
        done_at: input.doneAt ? toDate(String(input.doneAt), '完成日') ?? new Date() : new Date(),
        hour_meter: input.hourMeter !== undefined ? new Prisma.Decimal(String(input.hourMeter)) : null,
        cost: new Prisma.Decimal(String(input.cost ?? 0)),
        cost_bearer: str(input.costBearer) ?? 'COMPANY',
        handler: str(input.handler),
        content: str(input.content),
        file_ids: JSON.stringify(input.fileIds ?? []),
        repair_order_id: pendingRepair?.id ?? null,
        org_id: eq.org_id,
        created_by: BigInt(user.userId),
      },
    });
    if (pendingRepair) {
      await this.prisma.ex_service_request.update({
        where: { id: pendingRepair.id },
        data: {
          status: 'DONE',
          finished_at: record.done_at,
          amount: record.cost ?? new Prisma.Decimal(0),
          cost_amount: record.cost ?? new Prisma.Decimal(0),
          bearer: record.cost_bearer === 'COMPANY' ? 'COMPANY' : record.cost_bearer,
        },
      });
    }
    if (input.planId) {
      await this.prisma.eq_maintenance_plan.update({
        where: { id: BigInt(String(input.planId)) },
        data: {
          last_done_at: record.done_at,
          last_done_hours: record.hour_meter,
          next_due_at: input.nextDueAt ? toDate(String(input.nextDueAt), '下次到期日') : null,
          next_due_hours: input.nextDueHours !== undefined ? new Prisma.Decimal(String(input.nextDueHours)) : null,
        },
      });
    }
    return record;
  }

  async maintenanceReminders(user: UserContext) {
    const scopeWhere = await this.scope.where(user, { ownerField: null, selfAsOrg: true });
    const eqs = await this.prisma.eq_equipment.findMany({ where: { is_deleted: 0, ...scopeWhere }, select: { id: true, code: true, name: true, hour_meter_total: true } });
    const ids = eqs.map((e) => e.id);
    if (!ids.length) return [];
    const plans = await this.prisma.eq_maintenance_plan.findMany({ where: { equipment_id: { in: ids }, is_deleted: 0, status: 'ENABLED' } });
    return plans
      .map((p) => {
        const eq = eqs.find((e) => e.id === p.equipment_id);
        const dueHours = p.next_due_hours ? Number(p.next_due_hours) : null;
        const current = eq?.hour_meter_total ? Number(eq.hour_meter_total) : null;
        const remainHours = dueHours !== null && current !== null ? dueHours - current : null;
        const remainDays = p.next_due_at ? daysBetween(new Date(), p.next_due_at) : null;
        const due = (remainHours !== null && remainHours <= Number(p.warn_before)) || (remainDays !== null && remainDays <= 7);
        return { planId: p.id.toString(), equipmentCode: eq?.code, planName: p.plan_name, remainHours, remainDays, due };
      })
      .filter((p) => p.due);
  }

  // ---------------- 操作手 ----------------
  async listOperators(query: PageQueryDto, user: UserContext) {
    const scopeWhere = await this.scope.where(user, { ownerField: null, selfAsOrg: true });
    const where: Prisma.eq_operatorWhereInput = { is_deleted: 0, ...scopeWhere };
    if (query.keyword) where.OR = [{ name: { contains: query.keyword } }, { phone: { contains: query.keyword } }];
    const [total, rows] = await Promise.all([
      this.prisma.eq_operator.count({ where }),
      this.prisma.eq_operator.findMany({ where, orderBy: { id: 'desc' }, skip: query.skip, take: query.pageSize }),
    ]);
    return pageResult(rows, total, query);
  }

  async createOperator(input: Record<string, unknown>, user: UserContext) {
    const phone = str(input.phone);
    if (phone && !/^1[3-9]\d{9}$/.test(phone)) throw BizException.param('手机号格式不正确');
    return this.prisma.eq_operator.create({
      data: {
        name: str(input.name) ?? '',
        phone,
        id_no: str(input.idNo),
        cert_no: str(input.certNo),
        cert_expire: input.certExpire ? toDate(String(input.certExpire), '证件到期日') : null,
        cert_file_id: input.certFileId ? BigInt(String(input.certFileId)) : null,
        belong_type: str(input.belongType) ?? 'OWN',
        supplier_id: input.supplierId ? BigInt(String(input.supplierId)) : null,
        org_id: input.orgId ? BigInt(String(input.orgId)) : requireOrgId(user),
        daily_wage: input.dailyWage !== undefined ? new Prisma.Decimal(String(input.dailyWage)) : null,
        created_by: BigInt(user.userId),
      },
    });
  }

  async bindOperator(equipmentId: bigint, operatorId: bigint, input: Record<string, unknown>, user: UserContext) {
    await this.scope.assertEquipment(user, equipmentId);
    const active = await this.prisma.eq_operator_bind.findFirst({ where: { equipment_id: equipmentId, status: 'ACTIVE' } });
    if (active) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '该设备已有在岗操作手，请先解绑');
    return this.prisma.eq_operator_bind.create({
      data: {
        equipment_id: equipmentId,
        operator_id: operatorId,
        start_date: input.startDate ? (toDate(String(input.startDate), '开始日期') ?? today()) : today(),
        end_date: input.endDate ? toDate(String(input.endDate), '结束日期') : null,
        order_id: input.orderId ? BigInt(String(input.orderId)) : null,
        status: 'ACTIVE',
        created_by: BigInt(user.userId),
      },
    });
  }

  // ---------------- 运输派车 ----------------
  async listDispatches(query: PageQueryDto, user: UserContext) {
    const scopeWhere = await this.scope.where(user, { ownerField: null, selfAsOrg: true });
    const where: Prisma.eq_dispatchWhereInput = { is_deleted: 0, ...scopeWhere };
    if (query.status) where.status = query.status;
    const [total, rows] = await Promise.all([
      this.prisma.eq_dispatch.count({ where }),
      this.prisma.eq_dispatch.findMany({ where, orderBy: { id: 'desc' }, skip: query.skip, take: query.pageSize }),
    ]);
    return pageResult(rows, total, query);
  }

  async createDispatch(input: Record<string, unknown>, user: UserContext) {
    const code = await this.number.next('DISPATCH');
    const equipmentId = BigInt(String(input.equipmentId));
    const eq = await this.scope.assertEquipment(user, equipmentId);
    if (input.orderId) await this.scope.assertOrder(user, BigInt(String(input.orderId)));
    return this.prisma.$transaction(async (tx) => {
      const dispatch = await tx.eq_dispatch.create({
        data: {
          code,
          equipment_id: equipmentId,
          order_id: input.orderId ? BigInt(String(input.orderId)) : null,
          order_equipment_id: input.orderEquipmentId ? BigInt(String(input.orderEquipmentId)) : null,
          from_site_id: input.fromSiteId ? BigInt(String(input.fromSiteId)) : eq.current_site_id,
          to_site_id: input.toSiteId ? BigInt(String(input.toSiteId)) : null,
          transport_type: str(input.transportType) ?? 'TRUCK',
          transport_fee: new Prisma.Decimal(String(input.transportFee ?? 0)),
          fee_bearer: str(input.feeBearer) ?? 'CUSTOMER',
          plan_at: input.planAt ? new Date(String(input.planAt)) : null,
          distance_km: input.distanceKm !== undefined ? new Prisma.Decimal(String(input.distanceKm)) : null,
          status: 'PLANNED',
          remark: str(input.remark),
          org_id: eq.org_id,
          created_by: BigInt(user.userId),
        },
      });
      if (dispatch.to_site_id) {
        await tx.eq_equipment.update({ where: { id: equipmentId }, data: { current_site_id: dispatch.to_site_id, status: 'IN_TRANSIT' } });
      }
      return dispatch;
    });
  }

  async updateDispatchStatus(id: bigint, status: string, user: UserContext) {
    const d = await this.prisma.eq_dispatch.findFirst({ where: { id, is_deleted: 0 } });
    if (!d) throw BizException.notFound('派车单不存在');
    await this.scope.assertEquipment(user, d.equipment_id);
    if (!['PLANNED', 'RUNNING', 'DONE', 'CANCELLED'].includes(status)) throw BizException.param('非法状态');
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.eq_dispatch.update({
        where: { id },
        data: {
          status,
          actual_start_at: status === 'RUNNING' ? new Date() : d.actual_start_at,
          actual_end_at: status === 'DONE' ? new Date() : d.actual_end_at,
          updated_by: BigInt(user.userId),
        },
      });
      if (status === 'DONE') {
        await tx.eq_equipment.update({ where: { id: d.equipment_id }, data: { status: 'IDLE' } });
      }
      return row;
    });
  }

  // ---------------- 空档 ----------------
  async addIdleGap(input: Record<string, unknown>, user: UserContext) {
    const equipmentId = BigInt(String(input.equipmentId));
    await this.scope.assertEquipment(user, equipmentId);
    const start = toDate(String(input.startDate), '开始日期');
    const end = toDate(String(input.endDate), '结束日期');
    if (!start || !end) throw BizException.param('空档起止日期必填');
    if (end < start) throw BizException.param('空档结束日期不能早于开始日期');
    const days = daysBetween(start, end) + 1;
    return this.prisma.eq_idle_gap.create({
      data: {
        equipment_id: equipmentId,
        start_date: start,
        end_date: end,
        days,
        reason: str(input.reason) ?? 'IDLE',
        source: str(input.source) ?? 'MANUAL',
        remark: str(input.remark),
      },
    });
  }

  async listIdleGaps(query: PageQueryDto, user: UserContext) {
    const ids = await this.scope.equipmentIds(user);
    const where: Prisma.eq_idle_gapWhereInput = { equipment_id: { in: ids } };
    if (query.startDate) where.start_date = { gte: new Date(`${query.startDate}T00:00:00+08:00`) };
    if (query.endDate) where.end_date = { lte: new Date(`${query.endDate}T23:59:59+08:00`) };
    const [total, rows] = await Promise.all([
      this.prisma.eq_idle_gap.count({ where }),
      this.prisma.eq_idle_gap.findMany({ where, orderBy: { id: 'desc' }, skip: query.skip, take: query.pageSize }),
    ]);
    return pageResult(rows, total, query);
  }

  // ---------------- 数据源与读数 ----------------
  async upsertDataSource(equipmentId: bigint, input: Record<string, unknown>, user: UserContext) {
    await this.scope.assertEquipment(user, equipmentId);
    const exists = await this.prisma.eq_data_source.findFirst({ where: { equipment_id: equipmentId, is_deleted: 0 } });
    const data = {
      source_type: str(input.sourceType) ?? 'GPS',
      vendor: str(input.vendor),
      device_no: str(input.deviceNo),
      protocol: str(input.protocol),
      sync_interval_min: input.syncIntervalMin !== undefined ? Number(input.syncIntervalMin) : 5,
      status: str(input.status) ?? 'ENABLED',
      config: (input.config ?? {}) as Prisma.InputJsonValue,
      updated_by: BigInt(user.userId),
    };
    if (exists) return this.prisma.eq_data_source.update({ where: { id: exists.id }, data });
    return this.prisma.eq_data_source.create({ data: { equipment_id: equipmentId, ...data, created_by: BigInt(user.userId) } });
  }

  /** 读数上报：同一设备同一时刻重复上报视为幂等（弱网重试），返回 duplicate 标记 */
  async ingestReading(input: Record<string, unknown>, user: UserContext) {
    const equipmentId = BigInt(String(input.equipmentId));
    await this.scope.assertEquipment(user, equipmentId);
    const readAt = new Date(String(input.readAt ?? new Date().toISOString()));
    const sourceType = str(input.sourceType) ?? 'MANUAL';
    const dup = await this.prisma.eq_reading.findFirst({ where: { equipment_id: equipmentId, read_at: readAt, source_type: sourceType } });
    if (dup) return { id: dup.id.toString(), duplicate: true };
    const reading = await this.prisma.eq_reading.create({
      data: {
        equipment_id: equipmentId,
        source_type: sourceType,
        read_at: readAt,
        hour_meter: input.hourMeter !== undefined ? new Prisma.Decimal(String(input.hourMeter)) : null,
        run_hours: input.runHours !== undefined ? new Prisma.Decimal(String(input.runHours)) : null,
        fuel_liters: input.fuelLiters !== undefined ? new Prisma.Decimal(String(input.fuelLiters)) : null,
        lng: input.lng !== undefined ? new Prisma.Decimal(String(input.lng)) : null,
        lat: input.lat !== undefined ? new Prisma.Decimal(String(input.lat)) : null,
        speed: input.speed !== undefined ? new Prisma.Decimal(String(input.speed)) : null,
        online: input.online === undefined ? 1 : input.online ? 1 : 0,
        raw: (input.raw ?? {}) as Prisma.InputJsonValue,
      },
    });
    if (input.hourMeter !== undefined) {
      await this.prisma.eq_equipment.update({
        where: { id: equipmentId },
        data: {
          hour_meter_total: new Prisma.Decimal(String(input.hourMeter)),
          hour_meter_updated_at: readAt,
          current_site_id: input.siteId ? BigInt(String(input.siteId)) : undefined,
        },
      });
    }
    void user;
    return { id: reading.id.toString(), duplicate: false };
  }

  async batchReadings(items: Array<Record<string, unknown>>, user: UserContext) {
    if (!Array.isArray(items) || items.length > 500) throw BizException.param('批量上报数量需在 1~500 之间');
    const results: Array<{ id: string; duplicate: boolean }> = [];
    for (const item of items) {
      const r = await this.ingestReading(item, user);
      results.push({ id: r.id, duplicate: r.duplicate });
    }
    return { count: results.length, duplicates: results.filter((r) => r.duplicate).length, results };
  }
}

function str(v: unknown): string | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  return String(v);
}

function dec(v: unknown): Prisma.Decimal | null {
  if (v === undefined || v === null || v === '') return null;
  return new Prisma.Decimal(String(v));
}
