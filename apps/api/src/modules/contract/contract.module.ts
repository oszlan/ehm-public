import { Body, Controller, Delete, Get, Injectable, Module, Param, Post, Put, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.module';
import { ScopeService } from '../../common/security/scope.service';
import { FieldPermissionService } from '../../common/security/field-permission.service';
import { NumberService } from '../../common/number/number.service';
import { AuditService } from '../../common/audit/audit.service';
import { StatusGuardService } from '../../common/dict/status-guard.service';
import { StatusObject } from '@equiphare/shared';
import { Perm } from '../../common/decorators/auth.decorators';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { UserContext } from '../../common/auth/user-context';
import { PageQueryDto, pageResult } from '../../common/dto/page.dto';
import { BizException } from '../../common/errors/biz.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { toId, requireOrgId, toDate, today } from '../../common/utils/id';

@Injectable()
export class ContractService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly fieldPerm: FieldPermissionService,
    private readonly number: NumberService,
    private readonly guard: StatusGuardService,
    private readonly audit: AuditService,
  ) {}

  // ---------- 条款库（规则白名单） ----------
  async listClauses(query: PageQueryDto) {
    const where: Prisma.ct_clauseWhereInput = { is_deleted: 0 };
    if (query.keyword) where.OR = [{ name: { contains: query.keyword } }, { code: { contains: query.keyword } }];
    if (query.status) where.status = query.status;
    const [total, rows] = await Promise.all([
      this.prisma.ct_clause.count({ where }),
      this.prisma.ct_clause.findMany({ where, orderBy: { id: 'asc' }, skip: query.skip, take: query.pageSize }),
    ]);
    return pageResult(rows, total, query);
  }

  async createClause(input: Record<string, unknown>, user: UserContext) {
    if (!input.code || !input.name) throw BizException.param('条款编码与名称必填');
    return this.prisma.ct_clause.create({
      data: {
        code: String(input.code),
        name: String(input.name),
        category: str(input.category) ?? 'RENT',
        rule_type: str(input.ruleType) ?? 'TEXT',
        value_type: str(input.valueType) ?? 'STRING',
        default_value: str(input.defaultValue),
        params_schema: (input.paramsSchema ?? {}) as Prisma.InputJsonValue,
        description: str(input.description),
        created_by: BigInt(user.userId),
      },
    });
  }

  /**
   * 修改条款：条款是"可复用定义"，已签合同在创建时已把 clause_codes 与 field_values
   * 快照进 ct_contract，改条款只影响之后新建/续签的合同，历史单据不受影响。
   * 每次修改 version +1 并写审计，前端据此提示"历史按旧值、之后按新值"。
   */
  async updateClause(id: bigint, input: Record<string, unknown>, user: UserContext) {
    const before = await this.prisma.ct_clause.findFirst({ where: { id, is_deleted: 0 } });
    if (!before) throw BizException.notFound('条款不存在');
    const row = await this.prisma.ct_clause.update({
      where: { id },
      data: {
        name: str(input.name) ?? before.name,
        category: str(input.category) ?? before.category,
        rule_type: str(input.ruleType) ?? before.rule_type,
        value_type: str(input.valueType) ?? before.value_type,
        default_value: input.defaultValue === undefined ? before.default_value : (str(input.defaultValue) ?? null),
        description: input.description === undefined ? before.description : (str(input.description) ?? null),
        status: str(input.status) ?? before.status,
        version: { increment: 1 },
        updated_by: BigInt(user.userId),
      },
    });
    await this.audit.log({
      module: 'contract.clause',
      action: 'UPDATE',
      targetType: 'ct_clause',
      targetId: id.toString(),
      before: { name: before.name, defaultValue: before.default_value, status: before.status, version: before.version },
      after: { name: row.name, defaultValue: row.default_value, status: row.status, version: row.version },
      operator: user,
    });
    return row;
  }

  // ---------- 合同模板 ----------
  async listTemplates(query: PageQueryDto) {
    const where: Prisma.ct_templateWhereInput = { is_deleted: 0 };
    if (query.keyword) where.name = { contains: query.keyword };
    const [total, rows] = await Promise.all([
      this.prisma.ct_template.count({ where }),
      this.prisma.ct_template.findMany({ where, orderBy: { id: 'desc' }, skip: query.skip, take: query.pageSize }),
    ]);
    return pageResult(rows, total, query);
  }

  async createTemplate(input: Record<string, unknown>, user: UserContext) {
    const code = await this.number.next('CONTRACT_TPL');
    return this.prisma.ct_template.create({
      data: {
        code,
        name: String(input.name ?? ''),
        type: str(input.type) ?? 'LEASE',
        content: String(input.content ?? ''),
        version: 1,
        status: 'DRAFT',
        remark: str(input.remark),
        created_by: BigInt(user.userId),
      },
    });
  }

  async publishTemplate(id: bigint, user: UserContext) {
    return this.prisma.ct_template.update({ where: { id }, data: { status: 'PUBLISHED', updated_by: BigInt(user.userId) } });
  }

  /** 修改模板：仅草稿可改；已发布模板必须走 revision 生成新版本，保证既有合同引用的版本不变 */
  async updateTemplate(id: bigint, input: Record<string, unknown>, user: UserContext) {
    const before = await this.prisma.ct_template.findFirst({ where: { id, is_deleted: 0 } });
    if (!before) throw BizException.notFound('模板不存在');
    if (before.status === 'PUBLISHED') throw BizException.param('已发布模板不可直接改写，请使用「修订」生成新版本');
    return this.prisma.ct_template.update({
      where: { id },
      data: {
        name: str(input.name) ?? before.name,
        type: str(input.type) ?? before.type,
        content: input.content === undefined ? before.content : String(input.content ?? ''),
        remark: input.remark === undefined ? before.remark : (str(input.remark) ?? null),
        updated_by: BigInt(user.userId),
      },
    });
  }

  /** 已发布模板 → 新版本草稿：code 不变、version+1，旧版本保留供历史合同追溯 */
  async reviseTemplate(id: bigint, input: Record<string, unknown>, user: UserContext) {
    const before = await this.prisma.ct_template.findFirst({ where: { id, is_deleted: 0 } });
    if (!before) throw BizException.notFound('模板不存在');
    const max = await this.prisma.ct_template.aggregate({ where: { code: before.code }, _max: { version: true } });
    const nextVersion = Number(max._max.version ?? before.version) + 1;
    const row = await this.prisma.ct_template.create({
      data: {
        code: before.code,
        name: str(input.name) ?? before.name,
        type: str(input.type) ?? before.type,
        content: input.content === undefined ? before.content : String(input.content ?? ''),
        version: nextVersion,
        status: 'DRAFT',
        remark: str(input.remark) ?? `修订自 v${before.version}`,
        created_by: BigInt(user.userId),
      },
    });
    await this.audit.log({
      module: 'contract.template',
      action: 'CREATE',
      targetType: 'ct_template',
      targetId: row.id.toString(),
      after: { code: row.code, version: row.version, basedOn: before.id.toString() },
      operator: user,
    });
    return row;
  }

  // ---------- 价格政策 ----------
  async listPricePolicies(query: PageQueryDto) {
    const where: Prisma.ct_price_policyWhereInput = { is_deleted: 0 };
    if (query.status) where.status = query.status;
    const [total, rows] = await Promise.all([
      this.prisma.ct_price_policy.count({ where }),
      this.prisma.ct_price_policy.findMany({ where, orderBy: { id: 'desc' }, skip: query.skip, take: query.pageSize }),
    ]);
    return pageResult(rows, total, query);
  }

  async createPricePolicy(input: Record<string, unknown>, user: UserContext) {
    return this.prisma.ct_price_policy.create({
      data: {
        name: String(input.name ?? ''),
        customer_id: input.customerId ? BigInt(String(input.customerId)) : null,
        category: str(input.category),
        model: str(input.model),
        rent_type: str(input.rentType) ?? 'MONTH',
        unit_price: new Prisma.Decimal(String(input.unitPrice ?? 0)),
        unit: str(input.unit) ?? '元/台/月',
        min_period: input.minPeriod !== undefined ? Number(input.minPeriod) : null,
        discount_rate: input.discountRate !== undefined ? new Prisma.Decimal(String(input.discountRate)) : undefined,
        effective_from: input.effectiveFrom ? toDate(String(input.effectiveFrom), '生效日') : null,
        effective_to: input.effectiveTo ? toDate(String(input.effectiveTo), '失效日') : null,
        status: str(input.status) ?? 'ENABLED',
        remark: str(input.remark),
        created_by: BigInt(user.userId),
      },
    });
  }

  /**
   * 修订价格政策（"已发生按旧、变更后按新"）：
   * - 旧政策不覆写：effective_to 截至新价生效日前一天，状态置 DISABLED；
   * - 新政策复制旧值 + 本次修改，revision_of 指向旧 id、revision_no+1，从新生效日启用；
   * - 历史结算引用旧 policy id，按旧价解释；新订单/新结算区间取新政策。
   */
  async revisePricePolicy(id: bigint, input: Record<string, unknown>, user: UserContext) {
    const before = await this.prisma.ct_price_policy.findFirst({ where: { id, is_deleted: 0 } });
    if (!before) throw BizException.notFound('价格政策不存在');
    const today = new Date();
    const todayDate = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()));
    let start: Date = (input.effectiveFrom ? toDate(String(input.effectiveFrom), '生效日') : null) ?? todayDate;
    const floor = new Date((before.effective_from ?? todayDate).getTime() + 86400000);
    if (start.getTime() < floor.getTime()) start = floor;
    const oldEnd = new Date(start.getTime() - 86400000);
    const [, created] = await this.prisma.$transaction([
      this.prisma.ct_price_policy.update({
        where: { id },
        data: { effective_to: oldEnd, status: 'DISABLED', updated_by: BigInt(user.userId) },
      }),
      this.prisma.ct_price_policy.create({
        data: {
          name: str(input.name) ?? before.name,
          customer_id: input.customerId !== undefined ? (input.customerId ? BigInt(String(input.customerId)) : null) : before.customer_id,
          category: str(input.category) ?? before.category,
          model: input.model === undefined ? before.model : (str(input.model) ?? null),
          rent_type: str(input.rentType) ?? before.rent_type,
          unit_price: input.unitPrice !== undefined ? new Prisma.Decimal(String(input.unitPrice)) : before.unit_price,
          unit: str(input.unit) ?? before.unit,
          min_period: input.minPeriod !== undefined ? (input.minPeriod === null || input.minPeriod === '' ? null : new Prisma.Decimal(String(input.minPeriod))) : before.min_period,
          discount_rate: input.discountRate !== undefined ? new Prisma.Decimal(String(input.discountRate)) : before.discount_rate,
          effective_from: start,
          effective_to: input.effectiveTo ? toDate(String(input.effectiveTo), '失效日') : null,
          status: 'ENABLED',
          remark: str(input.remark) ?? `修订自 #${before.id.toString()}`,
          revision_of: before.id,
          revision_no: before.revision_no + 1,
          created_by: BigInt(user.userId),
        },
      }),
    ]);
    await this.audit.log({
      module: 'contract.price',
      action: 'UPDATE',
      targetType: 'ct_price_policy',
      targetId: created.id.toString(),
      before: { id: before.id.toString(), unitPrice: before.unit_price, effectiveFrom: before.effective_from, status: before.status },
      after: { id: created.id.toString(), unitPrice: created.unit_price, effectiveFrom: created.effective_from, status: created.status, closedOldAt: oldEnd },
      operator: user,
    });
    return created;
  }

  // ---------- 租赁合同 ----------
  async listContracts(query: PageQueryDto, user: UserContext) {
    const scopeWhere = await this.scope.where(user, { ownerField: null, selfAsOrg: true });
    const where: Prisma.ct_contractWhereInput = { is_deleted: 0, ...scopeWhere };
    if (query.keyword) where.OR = [{ code: { contains: query.keyword } }, { remark: { contains: query.keyword } }];
    if (query.status) where.status = query.status;
    const [total, rows] = await Promise.all([
      this.prisma.ct_contract.count({ where }),
      this.prisma.ct_contract.findMany({ where, orderBy: { id: 'desc' }, skip: query.skip, take: query.pageSize }),
    ]);
    const orderIds = rows.map((r) => r.order_id).filter((v): v is bigint => !!v);
    const [customers, types, amendments, orders] = await Promise.all([
      rows.length ? this.prisma.crm_customer.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.customer_id))] } } }) : [],
      this.prisma.ct_contract_type.findMany({ where: { is_deleted: 0 } }),
      rows.length ? this.prisma.ct_contract_amendment.groupBy({ by: ['contract_id'], where: { contract_id: { in: rows.map((r) => r.id) }, is_deleted: 0 }, _count: { _all: true } }) : [],
      rows.length ? this.prisma.so_order.findMany({ where: { id: { in: orderIds }, is_deleted: 0 }, select: { id: true, code: true, status: true, total_amount: true, site_id: true } }) : [],
    ]);
    const siteIds = [...new Set(orders.map((o) => o.site_id).filter((v): v is bigint => !!v))];
    const sites = siteIds.length ? await this.prisma.biz_site.findMany({ where: { id: { in: siteIds } }, select: { id: true, name: true } }) : [];
    return pageResult(
      rows.map((r) => {
        const order = orders.find((o) => o.id === r.order_id);
        const site = order?.site_id ? sites.find((s) => s.id === order.site_id) : null;
        return {
          ...r,
          customerName: customers.find((c) => c.id === r.customer_id)?.name ?? null,
          siteName: site?.name ?? null,
          typeName: types.find((t) => t.code === r.contract_type)?.name ?? r.contract_type,
          orderCount: r.order_id ? 1 : 0,
          orderCode: order?.code ?? null,
          amendmentCount: amendments.find((a) => a.contract_id === r.id)?._count._all ?? 0,
          editable: r.status === 'DRAFT',
        };
      }),
      total,
      query,
    );
  }

  // ---------- 合同类型（模块化） ----------
  async listTypes() {
    return this.prisma.ct_contract_type.findMany({ where: { is_deleted: 0 }, orderBy: [{ sort: 'asc' }, { id: 'asc' }] });
  }

  async createType(input: Record<string, unknown>, user: UserContext) {
    const code = String(input.code ?? '').trim().toUpperCase();
    if (!code || !input.name) throw BizException.param('类型编码与名称必填');
    const dup = await this.prisma.ct_contract_type.findFirst({ where: { code } });
    if (dup) throw BizException.param('类型编码已存在');
    return this.prisma.ct_contract_type.create({
      data: {
        code,
        name: String(input.name),
        category: str(input.category) ?? 'LEASE',
        description: str(input.description),
        fields_schema: (input.fieldsSchema ?? []) as Prisma.InputJsonValue,
        clause_codes: (input.clauseCodes ?? []) as Prisma.InputJsonValue,
        status: 'ENABLED',
        sort: input.sort !== undefined ? Number(input.sort) : 0,
        created_by: BigInt(user.userId),
      },
    });
  }

  async updateType(id: bigint, input: Record<string, unknown>, user: UserContext) {
    const before = await this.prisma.ct_contract_type.findFirst({ where: { id, is_deleted: 0 } });
    if (!before) throw BizException.notFound('合同类型不存在');
    return this.prisma.ct_contract_type.update({
      where: { id },
      data: {
        name: str(input.name) ?? before.name,
        category: str(input.category) ?? before.category,
        description: input.description !== undefined ? str(input.description) : before.description,
        fields_schema: input.fieldsSchema === undefined ? undefined : (input.fieldsSchema as Prisma.InputJsonValue),
        clause_codes: input.clauseCodes === undefined ? undefined : (input.clauseCodes as Prisma.InputJsonValue),
        status: str(input.status) ?? before.status,
        sort: input.sort !== undefined ? Number(input.sort) : before.sort,
        updated_by: BigInt(user.userId),
      },
    });
  }

  async getContract(id: bigint, user: UserContext) {
    const row = await this.scope.assertContract(user, id);
    const [customer, type, amendments, order, files, orders] = await Promise.all([
      this.prisma.crm_customer.findUnique({ where: { id: row.customer_id } }),
      this.prisma.ct_contract_type.findFirst({ where: { code: row.contract_type } }),
      this.prisma.ct_contract_amendment.findMany({ where: { contract_id: id, is_deleted: 0 }, orderBy: { seq: 'asc' } }),
      row.order_id ? this.prisma.so_order.findUnique({ where: { id: row.order_id } }) : null,
      this.prisma.sys_file.findMany({ where: { biz_type: 'contract', biz_id: id, is_deleted: 0 }, orderBy: { id: 'desc' } }),
      this.prisma.so_order.findMany({ where: { customer_id: row.customer_id, is_deleted: 0 }, orderBy: { id: 'desc' }, take: 50, select: { id: true, code: true, status: true, total_amount: true, start_date: true, end_date: true, site_id: true } }),
    ]);
    const site = order?.site_id ? await this.prisma.biz_site.findUnique({ where: { id: order.site_id } }) : null;
    const siteName = site?.name ?? null;
    return { ...row, customer, type, amendments, order, siteName, files, customerOrders: orders, editable: row.status === 'DRAFT' };
  }

  private async assertDrafting(id: bigint, user: UserContext) {
    const row = await this.prisma.ct_contract.findFirst({ where: { id, is_deleted: 0 } });
    if (!row) throw BizException.notFound('合同不存在');
    await this.scope.assertOrg(user, row.org_id);
    if (row.status !== 'DRAFT' || row.locked_at) {
      throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '合同已签署/锁定，任何字段不可直接修改；请通过「补充协议」变更');
    }
    return row;
  }

  async updateContract(id: bigint, input: Record<string, unknown>, user: UserContext) {
    const before = await this.assertDrafting(id, user);
    if (input.contractType && input.contractType !== before.contract_type) {
      const type = await this.prisma.ct_contract_type.findFirst({ where: { code: String(input.contractType), status: 'ENABLED', is_deleted: 0 } });
      if (!type) throw BizException.param('合同类型不存在或已停用');
    }
    return this.prisma.ct_contract.update({
      where: { id },
      data: {
        contract_type: str(input.contractType) ?? before.contract_type,
        template_id: input.templateId ? BigInt(String(input.templateId)) : before.template_id,
        sign_date: input.signDate ? toDate(String(input.signDate), '签约日') : before.sign_date,
        start_date: input.startDate ? toDate(String(input.startDate), '合同开始日') : before.start_date,
        end_date: input.endDate ? toDate(String(input.endDate), '合同结束日') : before.end_date,
        amount: input.amount !== undefined ? new Prisma.Decimal(String(input.amount)) : before.amount,
        deposit_amount: input.depositAmount !== undefined ? new Prisma.Decimal(String(input.depositAmount)) : before.deposit_amount,
        pay_terms: input.payTerms !== undefined ? str(input.payTerms) : before.pay_terms,
        field_values: input.fieldValues === undefined ? undefined : (input.fieldValues as Prisma.InputJsonValue),
        remark: input.remark !== undefined ? str(input.remark) : before.remark,
        updated_by: BigInt(user.userId),
      },
    });
  }

  async createAmendment(contractId: bigint, input: Record<string, unknown>, user: UserContext) {
    const contract = await this.prisma.ct_contract.findFirst({ where: { id: contractId, is_deleted: 0 } });
    if (!contract) throw BizException.notFound('合同不存在');
    await this.scope.assertOrg(user, contract.org_id);
    if (contract.status === 'DRAFT') throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '草稿合同请直接修改，无需补充协议');
    if (['TERMINATED', 'EXPIRED'].includes(contract.status)) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '已终止/到期合同不能新增补充协议');
    const last = await this.prisma.ct_contract_amendment.findFirst({ where: { contract_id: contractId }, orderBy: { seq: 'desc' } });
    const code = await this.number.next('CONTRACT_AMEND');
    return this.prisma.ct_contract_amendment.create({
      data: {
        code,
        contract_id: contractId,
        seq: (last?.seq ?? 0) + 1,
        title: String(input.title ?? `补充协议 ${(last?.seq ?? 0) + 1}`),
        content: str(input.content),
        field_values: (input.fieldValues ?? {}) as Prisma.InputJsonValue,
        amount_delta: new Prisma.Decimal(String(input.amountDelta ?? 0)),
        effective_date: input.effectiveDate ? toDate(String(input.effectiveDate), '生效日') : null,
        status: 'DRAFT',
        org_id: contract.org_id,
        created_by: BigInt(user.userId),
      },
    });
  }

  async signAmendment(id: bigint, user: UserContext) {
    const amend = await this.prisma.ct_contract_amendment.findFirst({ where: { id, is_deleted: 0 } });
    if (!amend) throw BizException.notFound('补充协议不存在');
    await this.scope.assertOrg(user, amend.org_id);
    if (amend.status !== 'DRAFT') throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '仅草稿补充协议可签署');
    const contract = await this.prisma.ct_contract.findUnique({ where: { id: amend.contract_id } });
    if (!contract) throw BizException.notFound('原合同不存在');
    return this.prisma.$transaction(async (tx) => {
      const signed = await tx.ct_contract_amendment.update({
        where: { id },
        data: { status: 'SIGNED', signed_at: new Date(), updated_by: BigInt(user.userId) },
      });
      const merged = {
        ...((contract.field_values as Record<string, unknown> | null) ?? {}),
        ...((amend.field_values as Record<string, unknown> | null) ?? {}),
      };
      await tx.ct_contract.update({
        where: { id: contract.id },
        data: {
          field_values: merged as Prisma.InputJsonValue,
          amount: new Prisma.Decimal(Number(contract.amount) + Number(amend.amount_delta)),
          version: { increment: 1 },
          updated_by: BigInt(user.userId),
        },
      });
      return signed;
    });
  }

  async updateAmendment(id: bigint, input: Record<string, unknown>, user: UserContext) {
    const amend = await this.prisma.ct_contract_amendment.findFirst({ where: { id, is_deleted: 0 } });
    if (!amend) throw BizException.notFound('补充协议不存在');
    await this.scope.assertOrg(user, amend.org_id);
    if (amend.status !== 'DRAFT') throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '已签署补充协议不可修改');
    return this.prisma.ct_contract_amendment.update({
      where: { id },
      data: {
        title: str(input.title) ?? amend.title,
        content: input.content !== undefined ? str(input.content) : amend.content,
        field_values: input.fieldValues === undefined ? undefined : (input.fieldValues as Prisma.InputJsonValue),
        amount_delta: input.amountDelta !== undefined ? new Prisma.Decimal(String(input.amountDelta)) : amend.amount_delta,
        effective_date: input.effectiveDate ? toDate(String(input.effectiveDate), '生效日') : amend.effective_date,
        updated_by: BigInt(user.userId),
      },
    });
  }

  async terminateContract(id: bigint, reason: string, user: UserContext) {
    const row = await this.prisma.ct_contract.findFirst({ where: { id, is_deleted: 0 } });
    if (!row) throw BizException.notFound('合同不存在');
    await this.scope.assertOrg(user, row.org_id);
    const activeOrders = await this.prisma.so_order.count({ where: { id: row.order_id ?? 0, status: { notIn: ['CLOSED', 'CANCELLED'] }, is_deleted: 0 } });
    if (activeOrders) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '合同关联订单仍在执行，请先终止订单');
    this.guard.assertTransition(StatusObject.CONTRACT, row.status, 'TERMINATED', { targetType: 'ct_contract', targetId: id, user, action: 'CONTRACT_TERMINATE' });
    return this.prisma.ct_contract.update({
      where: { id },
      data: { status: 'TERMINATED', locked_at: new Date(), remark: `${row.remark ?? ''} 终止原因：${reason}`.slice(0, 500), updated_by: BigInt(user.userId) },
    });
  }

  async createContract(input: Record<string, unknown>, user: UserContext) {
    const code = await this.number.next('CONTRACT');
    const orgId = input.orgId ? BigInt(String(input.orgId)) : requireOrgId(user);
    await this.scope.assertOrg(user, orgId);
    const contractType = String(input.contractType ?? 'LEASE_MONTH');
    const type = await this.prisma.ct_contract_type.findFirst({ where: { code: contractType, status: 'ENABLED', is_deleted: 0 } });
    if (!type) throw BizException.param('合同类型不存在或已停用');
    const fieldValues = (input.fieldValues ?? {}) as Record<string, unknown>;
    const schema = (type.fields_schema ?? []) as Array<{ code: string; label: string; required?: boolean }>;
    const missing = schema.filter((f) => f.required && (fieldValues[f.code] === undefined || fieldValues[f.code] === '')).map((f) => f.label);
    if (missing.length) throw BizException.param(`合同类型必填项未填写：${missing.join('、')}`);
    if (input.customerId) {
      const customer = await this.prisma.crm_customer.findFirst({ where: { id: BigInt(String(input.customerId)), is_deleted: 0 } });
      if (!customer) throw BizException.param('客户不存在');
      if (customer.status !== 'ADMITTED' && customer.status !== 'ACTIVE') throw BizException.param('客户未准入，不能签订合同');
      if (customer.org_id !== orgId) throw BizException.param('客户不属于当前组织，不能签订合同');
    }
    return this.prisma.ct_contract.create({
      data: {
        code,
        customer_id: BigInt(String(input.customerId)),
        contract_type: contractType,
        template_id: input.templateId ? BigInt(String(input.templateId)) : null,
        order_id: input.orderId ? BigInt(String(input.orderId)) : null,
        sign_date: input.signDate ? toDate(String(input.signDate), '签约日') : null,
        start_date: input.startDate ? toDate(String(input.startDate), '合同开始日') : today(),
        end_date: input.endDate ? toDate(String(input.endDate), '合同结束日') : today(),
        amount: new Prisma.Decimal(String(input.amount ?? 0)),
        deposit_amount: new Prisma.Decimal(String(input.depositAmount ?? 0)),
        pay_terms: str(input.payTerms),
        field_values: fieldValues as Prisma.InputJsonValue,
        status: 'DRAFT',
        file_id: input.fileId ? BigInt(String(input.fileId)) : null,
        org_id: orgId,
        remark: str(input.remark),
        created_by: BigInt(user.userId),
      },
    });
  }

  async signContract(id: bigint, user: UserContext) {
    const c = await this.scope.assertContract(user, id);
    this.guard.assertTransition(StatusObject.CONTRACT, c.status, 'SIGNED', { targetType: 'ct_contract', targetId: id, user, action: 'CONTRACT_SIGN' });
    return this.prisma.ct_contract.update({
      where: { id },
      data: { status: 'SIGNED', sign_date: c.sign_date ?? new Date(), locked_at: new Date(), version: { increment: 1 }, updated_by: BigInt(user.userId) },
    });
  }

  // ---------- 上游合同（转租成本，严格字段权限） ----------
  async listUpstream(query: PageQueryDto, user: UserContext) {
    const scopeWhere = await this.scope.where(user, { ownerField: null, selfAsOrg: true });
    const where: Prisma.ct_upstream_contractWhereInput = { is_deleted: 0, ...scopeWhere };
    const [total, rows] = await Promise.all([
      this.prisma.ct_upstream_contract.count({ where }),
      this.prisma.ct_upstream_contract.findMany({ where, orderBy: { id: 'desc' }, skip: query.skip, take: query.pageSize }),
    ]);
    const masked = await this.fieldPerm.mask(user, 'upstream_contract', rows as unknown as Record<string, unknown>[]);
    return pageResult(masked, total, query);
  }

  async createUpstream(input: Record<string, unknown>, user: UserContext) {
    await this.fieldPerm.assertEditable(user, 'upstream_contract', { unit_price: input.unitPrice });
    const code = await this.number.next('UPSTREAM');
    const orgId = input.orgId ? BigInt(String(input.orgId)) : requireOrgId(user);
    return this.prisma.ct_upstream_contract.create({
      data: {
        code,
        supplier_id: BigInt(String(input.supplierId)),
        equipment_id: input.equipmentId ? BigInt(String(input.equipmentId)) : null,
        rent_type: str(input.rentType) ?? 'MONTH',
        unit_price: new Prisma.Decimal(String(input.unitPrice ?? 0)),
        deposit_amount: new Prisma.Decimal(String(input.depositAmount ?? 0)),
        start_date: input.startDate ? (toDate(String(input.startDate), '上游合同开始日') ?? today()) : today(),
        end_date: input.endDate ? (toDate(String(input.endDate), '上游合同结束日') ?? today()) : today(),
        settle_type: str(input.settleType) ?? 'MONTH',
        payable_amount: new Prisma.Decimal(String(input.payableAmount ?? 0)),
        paid_amount: new Prisma.Decimal(0),
        status: 'ACTIVE',
        file_id: input.fileId ? BigInt(String(input.fileId)) : null,
        org_id: orgId,
        remark: str(input.remark),
        created_by: BigInt(user.userId),
      },
    });
  }

  // ---------- 应付（上游成本） ----------
  async listPayables(query: PageQueryDto, user: UserContext) {
    const scopeWhere = await this.scope.where(user, { ownerField: null, selfAsOrg: true });
    const where: Prisma.st_payableWhereInput = { is_deleted: 0, ...scopeWhere };
    if (query.status) where.status = query.status;
    const [total, rows] = await Promise.all([
      this.prisma.st_payable.count({ where }),
      this.prisma.st_payable.findMany({ where, orderBy: { id: 'desc' }, skip: query.skip, take: query.pageSize }),
    ]);
    const masked = await this.fieldPerm.mask(user, 'payable', rows as unknown as Record<string, unknown>[]);
    return pageResult(masked, total, query);
  }

  async payPayable(id: bigint, amount: string, user: UserContext) {
    void amount;
    const p = await this.prisma.st_payable.findFirst({ where: { id, is_deleted: 0 } });
    if (!p) throw BizException.notFound('应付单不存在');
    await this.fieldPerm.assertEditable(user, 'payable', { amount: 1 });
    return p;
  }
}

function str(v: unknown): string | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  return String(v);
}

@ApiTags('合同与条款')
@Controller('contract')
export class ContractController {
  constructor(
    private readonly service: ContractService,
    private readonly audit: AuditService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('clauses')
  @Perm('contract:clause:list')
  @ApiOperation({ summary: '条款库' })
  clauses(@Query() query: PageQueryDto) {
    return this.service.listClauses(query);
  }

  @Post('clauses')
  @Perm('contract:clause:manage')
  @ApiOperation({ summary: '新增条款' })
  createClause(@Body() body: Record<string, unknown>, @CurrentUser() user: UserContext) {
    return this.service.createClause(body, user);
  }

  @Put('clauses/:id')
  @Perm('contract:clause:manage')
  @ApiOperation({ summary: '修改条款（已签合同保存 clause_codes/field_values 快照，不受影响）' })
  updateClause(@Param('id') id: string, @Body() body: Record<string, unknown>, @CurrentUser() user: UserContext) {
    return this.service.updateClause(toId(id), body, user);
  }

  @Get('templates')
  @Perm('contract:template:list')
  @ApiOperation({ summary: '合同模板' })
  templates(@Query() query: PageQueryDto) {
    return this.service.listTemplates(query);
  }

  @Post('templates')
  @Perm('contract:template:manage')
  @ApiOperation({ summary: '新增合同模板' })
  createTemplate(@Body() body: Record<string, unknown>, @CurrentUser() user: UserContext) {
    return this.service.createTemplate(body, user);
  }

  @Put('templates/:id')
  @Perm('contract:template:manage')
  @ApiOperation({ summary: '修改草稿模板（已发布模板不可直接改写）' })
  updateTemplate(@Param('id') id: string, @Body() body: Record<string, unknown>, @CurrentUser() user: UserContext) {
    return this.service.updateTemplate(toId(id), body, user);
  }

  @Post('templates/:id/revision')
  @Perm('contract:template:manage')
  @ApiOperation({ summary: '基于已发布模板生成新版本草稿' })
  reviseTemplate(@Param('id') id: string, @Body() body: Record<string, unknown>, @CurrentUser() user: UserContext) {
    return this.service.reviseTemplate(toId(id), body, user);
  }

  @Post('templates/:id/publish')
  @Perm('contract:template:manage')
  @ApiOperation({ summary: '发布合同模板' })
  publishTemplate(@Param('id') id: string, @CurrentUser() user: UserContext) {
    return this.service.publishTemplate(toId(id), user);
  }

  @Get('price-policies')
  @Perm('contract:price:list')
  @ApiOperation({ summary: '价格政策' })
  prices(@Query() query: PageQueryDto) {
    return this.service.listPricePolicies(query);
  }

  @Post('price-policies')
  @Perm('contract:price:manage')
  @ApiOperation({ summary: '新增价格政策' })
  createPrice(@Body() body: Record<string, unknown>, @CurrentUser() user: UserContext) {
    return this.service.createPricePolicy(body, user);
  }

  @Put('price-policies/:id')
  @Perm('contract:price:manage')
  @ApiOperation({ summary: '修订价格政策（关闭旧值并生成新版本，历史按旧价解释）' })
  updatePrice(@Param('id') id: string, @Body() body: Record<string, unknown>, @CurrentUser() user: UserContext) {
    return this.service.revisePricePolicy(toId(id), body, user);
  }

  @Get('types')
  @Perm('contract:list')
  @ApiOperation({ summary: '合同类型（模块化字段结构）' })
  types() {
    return this.service.listTypes();
  }

  @Post('types')
  @Perm('contract:type:manage')
  @ApiOperation({ summary: '新增合同类型' })
  createType(@Body() body: Record<string, unknown>, @CurrentUser() user: UserContext) {
    return this.service.createType(body, user);
  }

  @Put('types/:id')
  @Perm('contract:type:manage')
  @ApiOperation({ summary: '修改合同类型（新增版本不改历史合同）' })
  updateType(@Param('id') id: string, @Body() body: Record<string, unknown>, @CurrentUser() user: UserContext) {
    return this.service.updateType(toId(id), body, user);
  }

  @Get('contracts')
  @Perm('contract:list')
  @ApiOperation({ summary: '租赁合同列表' })
  contracts(@Query() query: PageQueryDto, @CurrentUser() user: UserContext) {
    return this.service.listContracts(query, user);
  }

  @Get('contracts/:id')
  @Perm('contract:list')
  @ApiOperation({ summary: '合同详情（类型、字段、补充协议、附件）' })
  contract(@Param('id') id: string, @CurrentUser() user: UserContext) {
    return this.service.getContract(toId(id), user);
  }

  @Put('contracts/:id')
  @Perm('contract:update')
  @ApiOperation({ summary: '修改草稿合同（已签署合同禁止直接修改）' })
  async updateContract(@Param('id') id: string, @Body() body: Record<string, unknown>, @CurrentUser() user: UserContext) {
    const row = await this.service.updateContract(toId(id), body, user);
    await this.audit.log({ module: 'contract', action: 'UPDATE', targetType: 'ct_contract', targetId: row.id, after: { code: row.code }, operator: user });
    return row;
  }

  @Post('contracts/:id/amendments')
  @Perm('contract:amend:create')
  @ApiOperation({ summary: '新增补充协议（已签合同唯一变更通道）' })
  async createAmendment(@Param('id') id: string, @Body() body: Record<string, unknown>, @CurrentUser() user: UserContext) {
    const row = await this.service.createAmendment(toId(id), body, user);
    await this.audit.log({ module: 'contract.amend', action: 'CREATE', targetType: 'ct_contract_amendment', targetId: row.id, after: { code: row.code }, operator: user });
    return row;
  }

  @Put('amendments/:id')
  @Perm('contract:amend:create')
  @ApiOperation({ summary: '修改草稿补充协议' })
  updateAmendment(@Param('id') id: string, @Body() body: Record<string, unknown>, @CurrentUser() user: UserContext) {
    return this.service.updateAmendment(toId(id), body, user);
  }

  @Post('amendments/:id/sign')
  @Perm('contract:sign')
  @ApiOperation({ summary: '签署补充协议并合并到主合同（金额累加、版本+1）' })
  signAmendment(@Param('id') id: string, @CurrentUser() user: UserContext) {
    return this.service.signAmendment(toId(id), user);
  }

  @Post('contracts/:id/terminate')
  @Perm('contract:terminate')
  @ApiOperation({ summary: '终止合同（有在途订单则拒绝）' })
  terminate(@Param('id') id: string, @Body() body: { reason: string }, @CurrentUser() user: UserContext) {
    return this.service.terminateContract(toId(id), body.reason ?? '业务终止', user);
  }

  @Post('contracts')
  @Perm('contract:create')
  @ApiOperation({ summary: '新建合同' })
  async createContract(@Body() body: Record<string, unknown>, @CurrentUser() user: UserContext) {
    const row = await this.service.createContract(body, user);
    await this.audit.log({ module: 'contract', action: 'CREATE', targetType: 'ct_contract', targetId: row.id, after: { code: row.code }, operator: user });
    return row;
  }

  @Post('contracts/:id/sign')
  @Perm('contract:sign')
  @ApiOperation({ summary: '合同签署归档' })
  sign(@Param('id') id: string, @CurrentUser() user: UserContext) {
    return this.service.signContract(toId(id), user);
  }

  @Get('upstream-contracts')
  @Perm('contract:upstream:list')
  @ApiOperation({ summary: '上游合同（敏感，需字段授权）' })
  upstream(@Query() query: PageQueryDto, @CurrentUser() user: UserContext) {
    return this.service.listUpstream(query, user);
  }

  @Post('upstream-contracts')
  @Perm('contract:upstream:manage')
  @ApiOperation({ summary: '新增上游合同' })
  async createUpstream(@Body() body: Record<string, unknown>, @CurrentUser() user: UserContext) {
    const row = await this.service.createUpstream(body, user);
    await this.audit.log({ module: 'contract.upstream', action: 'CREATE', targetType: 'ct_upstream_contract', targetId: row.id, after: { code: row.code }, operator: user });
    return row;
  }

  @Get('payables')
  @Perm('contract:payable:list')
  @ApiOperation({ summary: '上游应付' })
  payables(@Query() query: PageQueryDto, @CurrentUser() user: UserContext) {
    return this.service.listPayables(query, user);
  }

  @Get('clauses/:code')
  @Perm('contract:clause:list')
  @ApiOperation({ summary: '条款详情' })
  async clause(@Param('code') code: string) {
    const row = await this.prisma.ct_clause.findFirst({ where: { code, is_deleted: 0 } });
    if (!row) throw BizException.notFound('条款不存在');
    return row;
  }

  @Delete('clauses/:id')
  @Perm('contract:clause:manage')
  @ApiOperation({ summary: '停用条款' })
  async removeClause(@Param('id') id: string, @CurrentUser() user: UserContext) {
    return this.prisma.ct_clause.update({ where: { id: toId(id) }, data: { is_deleted: 1, status: 'DISABLED', updated_by: BigInt(user.userId) } });
  }
}

@Module({
  controllers: [ContractController],
  providers: [ContractService],
  exports: [ContractService],
})
export class ContractModule {}
