import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.module';
import { ScopeService } from '../../common/security/scope.service';
import { NumberService } from '../../common/number/number.service';
import { InstanceService } from '../engine/instance.service';
import { TaskService } from '../engine/task.service';
import { BizException } from '../../common/errors/biz.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { UserContext } from '../../common/auth/user-context';
import type { PageQueryDto } from '../../common/dto/page.dto';
import { pageResult } from '../../common/dto/page.dto';
import { requireOrgId } from '../../common/utils/id';

@Injectable()
export class CrmService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly number: NumberService,
    private readonly instance: InstanceService,
    private readonly tasks: TaskService,
  ) {}

  // ---------------- 线索报备 ----------------
  async listLeads(query: PageQueryDto, user: UserContext) {
    const scopeWhere = await this.scope.where(user, { ownerField: 'submitter_id' });
    const where: Prisma.crm_leadWhereInput = { is_deleted: 0, ...scopeWhere };
    if (query.keyword) where.OR = [{ name: { contains: query.keyword } }, { code: { contains: query.keyword } }, { contact_phone: { contains: query.keyword } }];
    if (query.status) {
      // 支持逗号分隔的多状态（「审批中」= SUBMITTED + APPROVING），前端筛选与后端口径保持一处
      const list = query.status.split(',').map((s) => s.trim()).filter(Boolean);
      where.status = list.length > 1 ? { in: list } : list[0];
    }
    const [total, rows] = await Promise.all([
      this.prisma.crm_lead.count({ where }),
      this.prisma.crm_lead.findMany({ where, orderBy: { id: 'desc' }, skip: query.skip, take: query.pageSize }),
    ]);
    // 报备阶段上传的资质附件挂在 lead 上（sys_file.biz_type='lead'），列表需回显份数
    const ids = rows.map((r) => r.id);
    const files = ids.length
      ? await this.prisma.sys_file.findMany({
          where: { biz_type: 'lead', biz_id: { in: ids }, is_deleted: 0 },
          select: { id: true, biz_id: true, original_name: true },
          orderBy: { id: 'asc' },
        })
      : [];
    const enriched = rows.map((r) => {
      const own = files.filter((f) => f.biz_id === r.id);
      return { ...r, qual_files: own.map((f) => f.original_name), qual_file_ids: own.map((f) => f.id.toString()) };
    });
    return pageResult(enriched, total, query);
  }

  async getLead(id: bigint, user: UserContext) {
    const lead = await this.scope.assertLeadScope(user, id);
    const [bill, follows] = await Promise.all([
      lead.bill_id ? this.prisma.biz_bill.findUnique({ where: { id: lead.bill_id } }) : null,
      this.prisma.crm_follow.findMany({ where: { lead_id: id }, orderBy: { id: 'desc' } }),
    ]);
    return { ...lead, bill, follows };
  }

  /**
   * 准入报备审批（通过/驳回）。
   * 正常路径走流程引擎的「我的待办」；当前账号不是该节点处理人但具备审批权限的超管，
   * 允许代批并在操作日志里写明代批人与原处理人，避免超管账号在演示/运维时完全无法推进流程。
   */
  async decideAdmit(id: bigint, approve: boolean, reason: string, user: UserContext) {
    const lead = await this.prisma.crm_lead.findFirst({ where: { id, is_deleted: 0 } });
    if (!lead) throw BizException.notFound('报备不存在');
    await this.scope.assertOrg(user, lead.org_id);
    if (!['SUBMITTED', 'APPROVING'].includes(lead.status)) {
      const label = ({ ADMITTED: '已通过', REJECTED: '已驳回', CANCELLED: '已取消' } as Record<string, string>)[lead.status] ?? lead.status;
      throw new BizException(ErrorCode.BILL_STATE_INVALID, `该报备当前状态为「${label}」，不可再审批`);
    }
    if (!lead.bill_id) throw new BizException(ErrorCode.BILL_STATE_INVALID, '该报备未关联审批单据，无法审批');
    const bill = await this.prisma.biz_bill.findUnique({ where: { id: lead.bill_id } });
    if (!bill || !['SUBMITTED', 'APPROVING'].includes(bill.state)) {
      throw new BizException(ErrorCode.BILL_STATE_INVALID, '审批单据不在审批中状态，请刷新后重试');
    }
    const pending = await this.prisma.wf_task.findMany({
      where: { bill_id: bill.id, status: 'PENDING', node_type: { in: ['APPROVE', 'HANDLE', 'SIGN'] } },
      orderBy: { id: 'asc' },
    });
    if (!pending.length) throw new BizException(ErrorCode.TASK_ALREADY_DONE, '该报备没有待处理的审批任务，可能已被处理或流程未启动');
    const mine = pending.find((t) => t.assignee_id.toString() === user.userId && t.assignee_type === user.type);
    const target = mine ?? (user.isSuper ? pending[0] : null);
    if (!target) {
      const who = pending[0].assignee_name || pending[0].assignee_type;
      throw new BizException(ErrorCode.TASK_NOT_ASSIGNEE, `当前审批节点由「${who}」处理，您不是该节点处理人`, 403);
    }
    const delegate = !mine;
    const comment = delegate
      ? `[超管代批：原处理人 ${target.assignee_name || target.assignee_type}] ${reason ?? ''}`.trim()
      : (reason ?? '');
    await this.tasks.complete(target.id, approve ? 'APPROVE' : 'REJECT', comment, user, { allowDelegate: delegate });
    const [after, billAfter, next] = await Promise.all([
      this.prisma.crm_lead.findUnique({ where: { id } }),
      this.prisma.biz_bill.findUnique({ where: { id: bill.id } }),
      this.prisma.wf_task.findMany({ where: { bill_id: bill.id, status: 'PENDING' }, orderBy: { id: 'asc' }, select: { node_name: true, assignee_name: true } }),
    ]);
    const customer = after?.customer_id
      ? await this.prisma.crm_customer.findUnique({ where: { id: after.customer_id }, select: { code: true } })
      : null;
    return {
      leadId: id.toString(),
      state: after?.status ?? lead.status,
      billState: billAfter?.state ?? bill.state,
      customerId: after?.customer_id?.toString() ?? null,
      customerCode: customer?.code ?? null,
      delegated: delegate,
      originalAssignee: delegate ? (target.assignee_name ?? target.assignee_type) : null,
      finished: !!after && after.status !== 'APPROVING' && after.status !== 'SUBMITTED',
      nextNodes: next.map((t) => t.node_name),
      nextAssignees: next.map((t) => t.assignee_name).filter(Boolean),
    };
  }

  /** 报备即发起客户准入审批（先审批、后建档；当前版本不生成客户登录账号） */
  async createLead(input: Record<string, unknown>, user: UserContext) {
    const name = String(input.name ?? '').trim();
    if (!name) throw BizException.param('客户名称必填');
    const orgId = input.orgId ? BigInt(String(input.orgId)) : requireOrgId(user);
    await this.scope.assertOrg(user, orgId);
    const code = await this.number.next('LEAD');
    const lead = await this.prisma.crm_lead.create({
      data: {
        code,
        name,
        credit_code: optStr(input.creditCode),
        legal_person: optStr(input.legalPerson),
        contact_name: optStr(input.contactName),
        contact_phone: optStr(input.contactPhone),
        province: optStr(input.province),
        city: optStr(input.city),
        address: optStr(input.address),
        source: optStr(input.source) ?? 'STAFF',
        submitter_id: BigInt(user.userId),
        org_id: orgId,
        status: 'SUBMITTED',
        created_by: BigInt(user.userId),
      },
    });
    try {
      const bill = await this.instance.createBill(
        {
          typeCode: 'CUSTOMER_ADMIT',
          refType: 'LEAD',
          refId: lead.id.toString(),
          orgId: lead.org_id.toString(),
          title: `客户准入：${name}`,
          formData: { ...input, name },
        },
        user,
      );
      await this.prisma.crm_lead.update({
        where: { id: lead.id },
        data: { bill_id: BigInt(bill.billId), status: 'APPROVING' },
      });
      return { leadId: lead.id.toString(), code, bill };
    } catch (e) {
      await this.prisma.crm_lead.delete({ where: { id: lead.id } });
      throw e;
    }
  }

  async updateLead(id: bigint, input: Record<string, unknown>, user: UserContext) {
    const lead = await this.prisma.crm_lead.findFirst({ where: { id, is_deleted: 0 } });
    if (!lead) throw BizException.notFound('线索不存在');
    if (lead.submitter_id !== BigInt(user.userId) && !user.isSuper) {
      throw new BizException(ErrorCode.NO_PERMISSION, '只能修改本人报备的线索', 403);
    }
    if (!['SUBMITTED', 'REJECTED'].includes(lead.status)) {
      throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '当前状态不可修改');
    }
    return this.prisma.crm_lead.update({
      where: { id },
      data: {
        name: optStr(input.name) ?? lead.name,
        credit_code: optStr(input.creditCode) ?? lead.credit_code,
        legal_person: optStr(input.legalPerson) ?? lead.legal_person,
        contact_name: optStr(input.contactName) ?? lead.contact_name,
        contact_phone: optStr(input.contactPhone) ?? lead.contact_phone,
        province: optStr(input.province) ?? lead.province,
        city: optStr(input.city) ?? lead.city,
        address: optStr(input.address) ?? lead.address,
        remark: optStr(input.remark) ?? lead.remark,
        updated_by: BigInt(user.userId),
      },
    });
  }

  /** 客户编号取号：跳过与历史编号（导入/迁移数据）冲突的号，避免唯一索引报 10008。 */
  private async uniqueCustomerCode(): Promise<string> {
    for (let i = 0; i < 200; i++) {
      const code = await this.number.next('CUSTOMER');
      const dup = await this.prisma.crm_customer.findFirst({ where: { code }, select: { id: true } });
      if (!dup) return code;
    }
    throw BizException.param('客户编号连续冲突，请检查编号规则 CUSTOMER 的当前序号');
  }

  // ---------------- 客户档案 ----------------
  async listCustomers(query: PageQueryDto, user: UserContext) {
    if (user.type === 'CUSTOMER') {
      const row = await this.prisma.crm_customer.findFirst({ where: { id: BigInt(user.customerId ?? '0'), is_deleted: 0 } });
      return pageResult(row ? [row] : [], row ? 1 : 0, query);
    }
    const scopeWhere = await this.scope.where(user, {});
    const where: Prisma.crm_customerWhereInput = { is_deleted: 0, ...scopeWhere };
    if (query.keyword) where.OR = [{ name: { contains: query.keyword } }, { code: { contains: query.keyword } }, { credit_code: { contains: query.keyword } }];
    if (query.status) where.status = query.status;
    if (query.orgId) where.org_id = BigInt(query.orgId);
    const [total, rows] = await Promise.all([
      this.prisma.crm_customer.count({ where }),
      this.prisma.crm_customer.findMany({ where, orderBy: { id: 'desc' }, skip: query.skip, take: query.pageSize }),
    ]);
    // 列表展示字段：主联系人、归属业务员、订单数、未收应收
    const ids = rows.map((r) => r.id);
    const ownerIds = [...new Set(rows.map((r) => r.owner_user_id).filter((v): v is bigint => !!v))];
    const [contacts, owners, orderGroups, receivables] = await Promise.all([
      ids.length ? this.prisma.crm_contact.findMany({ where: { customer_id: { in: ids }, is_deleted: 0 }, orderBy: { id: 'asc' } }) : [],
      ownerIds.length ? this.prisma.sys_user.findMany({ where: { id: { in: ownerIds } }, select: { id: true, name: true } }) : [],
      ids.length ? this.prisma.so_order.groupBy({ by: ['customer_id'], where: { customer_id: { in: ids }, is_deleted: 0 }, _count: { _all: true } }) : [],
      ids.length ? this.prisma.st_receivable.findMany({ where: { customer_id: { in: ids }, is_deleted: 0, status: { notIn: ['WRITTEN_OFF', 'VOID'] } } }) : [],
    ]);
    const enriched = rows.map((r) => {
      const contact = contacts.find((c) => c.customer_id === r.id);
      const arBalance = receivables.filter((x) => x.customer_id === r.id).reduce((a, x) => a.plus(Prisma.Decimal.max(0, x.amount.minus(x.received_amount))), new Prisma.Decimal(0));
      return {
        ...r,
        contactName: contact?.name ?? null,
        contactPhone: contact?.phone ?? null,
        ownerName: owners.find((u) => u.id === r.owner_user_id)?.name ?? null,
        orderCount: orderGroups.find((g) => g.customer_id === r.id)?._count._all ?? 0,
        arBalance: arBalance.toFixed(2),
      };
    });
    return pageResult(enriched, total, query);
  }

  async getCustomer(id: bigint, user: UserContext) {
    // 客户主体按 customerId，内部用户按组织范围，SELF-only 业务员必须是客户归属人。
    await this.scope.assertCustomerScope(user, id);
    const customer = await this.prisma.crm_customer.findFirst({ where: { id, is_deleted: 0 } });
    if (!customer) throw BizException.notFound('客户不存在');
    const [contacts, follows, orders, contracts, sites, files, receivables] = await Promise.all([
      this.prisma.crm_contact.findMany({ where: { customer_id: id, is_deleted: 0 }, orderBy: { id: 'asc' } }),
      this.prisma.crm_follow.findMany({ where: { customer_id: id }, orderBy: { id: 'desc' }, take: 50 }),
      this.prisma.so_order.findMany({ where: { customer_id: id, is_deleted: 0 }, orderBy: { id: 'desc' }, take: 100 }),
      this.prisma.ct_contract.findMany({ where: { customer_id: id, is_deleted: 0 }, orderBy: { id: 'desc' } }),
      this.prisma.biz_site.findMany({ where: { customer_id: id, is_deleted: 0 }, orderBy: { id: 'desc' } }),
      this.prisma.sys_file.findMany({ where: { biz_type: 'customer', biz_id: id, is_deleted: 0 }, orderBy: { id: 'desc' } }),
      this.prisma.st_receivable.findMany({ where: { customer_id: id, is_deleted: 0, status: { notIn: ['WRITTEN_OFF', 'VOID'] } } }),
    ]);
    const owner = customer.owner_user_id
      ? await this.prisma.sys_user.findUnique({ where: { id: customer.owner_user_id }, select: { name: true } })
      : null;
    const arBalance = receivables.reduce((a, r) => a.plus(Prisma.Decimal.max(0, r.amount.minus(r.received_amount))), new Prisma.Decimal(0));
    return {
      ...customer,
      ownerName: owner?.name ?? null,
      contacts,
      follows,
      recentOrders: orders,
      contracts,
      sites,
      files,
      orderCount: orders.length,
      contractCount: contracts.length,
      arBalance: arBalance.toFixed(2),
    };
  }

  /** 直接建档：不经过准入流程，必须持有 crm:customer:create 权限；同时补齐联系人登录档案。 */
  async createCustomer(input: Record<string, unknown>, user: UserContext) {
    const name = String(input.name ?? '').trim();
    if (!name) throw BizException.param('客户名称必填');
    const creditCode = optStr(input.creditCode);
    if (creditCode) {
      const dup = await this.prisma.crm_customer.findFirst({ where: { credit_code: creditCode, is_deleted: 0 } });
      if (dup) throw BizException.param(`统一社会信用代码已被客户「${dup.name}」使用`);
    }
    const ownerUserId = input.ownerUserId ? BigInt(String(input.ownerUserId)) : BigInt(user.userId);
    if (ownerUserId !== BigInt(user.userId) && !user.isSuper && !user.perms.includes('crm:customer:assign')) {
      throw new BizException(ErrorCode.NO_PERMISSION, '只有客户分配权限可以指定归属业务员', 403);
    }
    // 客户归属组织优先跟随归属业务员所在组织：否则管理员（根组织）建档的客户会落在根节点，
    // 项目部/财务等子组织看不到该客户的订单与工时，形成“数据孤岛”。
    let orgId: bigint;
    if (input.orgId) {
      orgId = BigInt(String(input.orgId));
    } else {
      const ownerOrg = await this.prisma.sys_user_org.findFirst({
        where: { user_id: ownerUserId },
        orderBy: [{ is_primary: 'desc' }, { id: 'asc' }],
      });
      orgId = ownerOrg ? ownerOrg.org_id : requireOrgId(user);
    }
    await this.scope.assertOrg(user, orgId);
    const code = await this.uniqueCustomerCode();
    const contactName = optStr(input.contactName);
    const contactPhone = optStr(input.contactPhone);
    if (contactPhone && !/^1[3-9]\d{9}$/.test(contactPhone)) throw BizException.param('联系人手机号格式不正确');
    const created = await this.prisma.$transaction(async (tx) => {
      const customer = await tx.crm_customer.create({
        data: {
          code,
          name,
          short_name: optStr(input.shortName),
          credit_code: creditCode,
          customer_type: optStr(input.customerType) ?? 'MINING_OWNER',
          legal_person: optStr(input.legalPerson),
          reg_capital: input.regCapital !== undefined && input.regCapital !== '' ? new Prisma.Decimal(String(input.regCapital)) : null,
          industry: optStr(input.industry),
          source: optStr(input.source) ?? 'DIRECT',
          website: optStr(input.website),
          employee_count: input.employeeCount ? Number(input.employeeCount) : null,
          risk_level: optStr(input.riskLevel) ?? 'LOW',
          risk_note: optStr(input.riskNote),
          profile_json: (input.profileJson ?? undefined) as Prisma.InputJsonValue | undefined,
          level: optStr(input.level) ?? 'C',
          status: 'ADMITTED',
          owner_user_id: ownerUserId,
          org_id: orgId,
          province: optStr(input.province),
          city: optStr(input.city),
          address: optStr(input.address),
          invoice_title: optStr(input.invoiceTitle) ?? name,
          invoice_tax_no: optStr(input.invoiceTaxNo) ?? creditCode,
          invoice_bank: optStr(input.invoiceBank),
          invoice_account: optStr(input.invoiceAccount),
          credit_limit: input.creditLimit !== undefined && input.creditLimit !== '' ? new Prisma.Decimal(String(input.creditLimit)) : new Prisma.Decimal(0),
          // 建档时由持权人员填写的授信额度即视为已授信（否则客户永远无法下达赊销订单，且界面无可用的授信入口）
          credit_status: Number(input.creditLimit ?? 0) > 0 ? 'LIMITED' : 'NONE',
          settled_cycle: optStr(input.settledCycle) ?? 'MONTH_30',
          admitted_at: new Date(),
          remark: optStr(input.remark),
          created_by: BigInt(user.userId),
        },
      });
      if (contactPhone) {
        const dup = await tx.crm_contact.findFirst({ where: { phone: contactPhone, is_deleted: 0 } });
        if (dup) throw BizException.param('联系人手机号已存在其他客户档案');
        await tx.crm_contact.create({
          data: {
            customer_id: customer.id,
            name: contactName ?? '客户联系人',
            phone: contactPhone,
            position: optStr(input.contactPosition),
            role: 'ADMIN',
            created_by: BigInt(user.userId),
          },
        });
      }
      if (input.followRemark) {
        await tx.crm_follow.create({
          data: {
            customer_id: customer.id,
            user_id: BigInt(user.userId),
            follow_type: 'OTHER',
            content: String(input.followRemark),
            created_by: BigInt(user.userId),
          },
        });
      }
      return customer;
    });
    return { id: created.id.toString(), code: created.code, name: created.name };
  }

  /** 批量导入：逐行校验、失败不影响成功行，整批留痕。 */
  async importCustomers(rows: Array<Record<string, unknown>>, user: UserContext, fileName?: string) {
    if (!Array.isArray(rows) || !rows.length) throw BizException.param('导入数据为空');
    if (rows.length > 500) throw BizException.param('单次最多导入 500 行');
    const orgId = requireOrgId(user);
    await this.scope.assertOrg(user, orgId);
    const code = await this.number.next('CRM_IMPORT');
    const errors: Array<{ row: number; name: string; message: string }> = [];
    let success = 0;
    for (let i = 0; i < rows.length; i += 1) {
      const r = rows[i];
      const name = String(r.name ?? r.客户名称 ?? '').trim();
      try {
        if (!name) throw new Error('客户名称不能为空');
        const creditCode = String(r.creditCode ?? r.统一社会信用代码 ?? '').trim() || undefined;
        const dup = await this.prisma.crm_customer.findFirst({
          where: { is_deleted: 0, OR: [{ name }, ...(creditCode ? [{ credit_code: creditCode }] : [])] },
        });
        if (dup) throw new Error(`客户已存在：${dup.code} ${dup.name}`);
        const phone = String(r.contactPhone ?? r.联系电话 ?? '').trim();
        if (phone && !/^1[3-9]\d{9}$/.test(phone)) throw new Error('联系电话格式不正确');
        if (phone) {
          const p = await this.prisma.crm_contact.findFirst({ where: { phone, is_deleted: 0 } });
          if (p) throw new Error('联系电话已被其他客户使用');
        }
        await this.prisma.$transaction(async (tx) => {
          const customer = await tx.crm_customer.create({
            data: {
              code: await this.uniqueCustomerCode(),
              name,
              short_name: String(r.shortName ?? r.简称 ?? '').trim() || null,
              credit_code: creditCode,
              customer_type: String(r.customerType ?? r.客户类型 ?? 'MINING_OWNER'),
              legal_person: String(r.legalPerson ?? r.法定代表人 ?? '').trim() || null,
              industry: String(r.industry ?? r.所属行业 ?? '').trim() || null,
              source: 'IMPORT',
              level: String(r.level ?? r.信用等级 ?? 'C').toUpperCase().slice(0, 1),
              status: 'ADMITTED',
              owner_user_id: BigInt(user.userId),
              org_id: orgId,
              province: String(r.province ?? r.省份 ?? '').trim() || null,
              city: String(r.city ?? r.城市 ?? '').trim() || null,
              address: String(r.address ?? r.地址 ?? '').trim() || null,
              settled_cycle: 'MONTH_30',
              admitted_at: new Date(),
              remark: String(r.remark ?? r.备注 ?? '').trim() || null,
              created_by: BigInt(user.userId),
            },
          });
          if (phone) {
            await tx.crm_contact.create({
              data: {
                customer_id: customer.id,
                name: String(r.contactName ?? r.联系人 ?? '').trim() || '客户联系人',
                phone,
                role: 'ADMIN',
                created_by: BigInt(user.userId),
              },
            });
          }
        });
        success += 1;
      } catch (e) {
        errors.push({ row: i + 1, name, message: e instanceof Error ? e.message : String(e) });
      }
    }
    const log = await this.prisma.crm_import_log.create({
      data: {
        code,
        file_name: fileName,
        total_count: rows.length,
        success_count: success,
        failed_count: errors.length,
        errors: errors as unknown as Prisma.InputJsonValue,
        status: errors.length ? (success ? 'PARTIAL' : 'FAILED') : 'DONE',
        org_id: orgId,
        operator_id: BigInt(user.userId),
      },
    });
    return { id: log.id.toString(), code, total: rows.length, success, failed: errors.length, errors };
  }

  async updateCustomer(id: bigint, input: Record<string, unknown>, user: UserContext) {
    await this.scope.assertCustomerScope(user, id);
    const customer = await this.prisma.crm_customer.findFirst({ where: { id, is_deleted: 0 } });
    if (!customer) throw BizException.notFound('客户不存在');
    if (['DISABLED', 'FROZEN', 'CANCELLED'].includes(customer.status)) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '冻结/停用/注销客户需先恢复为准入通过后再修改');
    if (input.name !== undefined && !String(input.name).trim()) throw BizException.param('客户名称不能为空');
    if (input.creditCode && input.creditCode !== customer.credit_code) {
      const dup = await this.prisma.crm_customer.findFirst({ where: { credit_code: String(input.creditCode), is_deleted: 0, id: { not: id } } });
      if (dup) throw BizException.param(`统一社会信用代码已被客户「${dup.name}」使用`);
    }
    if (input.ownerUserId !== undefined && String(input.ownerUserId) !== String(customer.owner_user_id ?? '')) {
      if (!user.isSuper && !user.perms.includes('crm:customer:assign')) {
        throw new BizException(ErrorCode.NO_PERMISSION, '变更客户归属需「客户分配」权限', 403);
      }
      if (input.ownerUserId) {
        const target = await this.prisma.sys_user.findFirst({
          where: { id: BigInt(String(input.ownerUserId)), is_deleted: 0, status: 'ENABLED' },
        });
        if (!target) throw BizException.notFound('目标业务员不存在或已停用');
        await this.scope.assertUserInScope(user, target.id, '目标业务员');
      }
    }
    const ALLOWED_CUSTOMER_STATUS = ['DRAFT', 'SUBMITTED', 'APPROVING', 'ADMITTED', 'FROZEN', 'DISABLED', 'REJECTED', 'CANCELLED'];
    if (input.status !== undefined && !ALLOWED_CUSTOMER_STATUS.includes(String(input.status))) {
      throw BizException.param(`客户状态 ${String(input.status)} 不在允许范围内`);
    }
    const patch: Prisma.crm_customerUpdateInput = {
      name: optStr(input.name) ?? customer.name,
      short_name: optStr(input.shortName) ?? customer.short_name,
      credit_code: optStr(input.creditCode) ?? customer.credit_code,
      customer_type: optStr(input.customerType) ?? customer.customer_type,
      legal_person: optStr(input.legalPerson) ?? customer.legal_person,
      industry: optStr(input.industry) ?? customer.industry,
      website: optStr(input.website) ?? customer.website,
      source: optStr(input.source) ?? customer.source,
      risk_level: optStr(input.riskLevel) ?? customer.risk_level,
      risk_note: optStr(input.riskNote) ?? customer.risk_note,
      level: optStr(input.level) ?? customer.level,
      status: optStr(input.status) ?? customer.status,
      province: optStr(input.province) ?? customer.province,
      city: optStr(input.city) ?? customer.city,
      address: optStr(input.address) ?? customer.address,
      invoice_title: optStr(input.invoiceTitle) ?? customer.invoice_title,
      invoice_tax_no: optStr(input.invoiceTaxNo) ?? customer.invoice_tax_no,
      invoice_bank: optStr(input.invoiceBank) ?? customer.invoice_bank,
      invoice_account: optStr(input.invoiceAccount) ?? customer.invoice_account,
      settled_cycle: optStr(input.settledCycle) ?? customer.settled_cycle,
      remark: optStr(input.remark) ?? customer.remark,
      updated_by: BigInt(user.userId),
    };
    if (input.creditLimit !== undefined && input.creditLimit !== '') {
      patch.credit_limit = new Prisma.Decimal(String(input.creditLimit));
      // 编辑授信额度且当前尚未授信时，同步置为已授信，避免界面填了额度但对账仍显示未授信、
      // 且无任何授信入口导致订单无法下达。
      if (customer.credit_status === 'NONE' && Number(input.creditLimit) > 0) patch.credit_status = 'LIMITED';
    }
    if (input.regCapital !== undefined && input.regCapital !== '') patch.reg_capital = new Prisma.Decimal(String(input.regCapital));
    if (input.employeeCount !== undefined) patch.employee_count = input.employeeCount === '' ? null : Number(input.employeeCount);
    if (input.ownerUserId !== undefined) patch.owner_user_id = input.ownerUserId ? BigInt(String(input.ownerUserId)) : null;
    if (input.profileJson !== undefined) patch.profile_json = input.profileJson as Prisma.InputJsonValue;
    if (['DISABLED', 'FROZEN', 'CANCELLED'].includes(String(input.status))) {
      const active = await this.prisma.so_order.count({ where: { customer_id: id, status: { notIn: ['CLOSED', 'CANCELLED'] }, is_deleted: 0 } });
      if (active) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, `该客户仍有 ${active} 张在途订单，不能冻结/停用/注销；请先结清或终止在途订单`);
    }
    return this.prisma.crm_customer.update({ where: { id }, data: patch });
  }

  /** 客户联系人列表：必须复用客户归属断言，禁止只按 customer_id 直查（评审 P0-1）。 */
  async listContacts(customerId: bigint, user: UserContext) {
    await this.scope.assertCustomerScope(user, customerId);
    return this.prisma.crm_contact.findMany({ where: { customer_id: customerId, is_deleted: 0 }, orderBy: { id: 'asc' } });
  }

  /** 客户跟进记录：同上，跟进内容含客户意向与联系人信息，属敏感商业信息。 */
  async listFollows(customerId: bigint, query: PageQueryDto, user: UserContext) {
    await this.scope.assertCustomerScope(user, customerId);
    const where = { customer_id: customerId };
    const [total, rows] = await Promise.all([
      this.prisma.crm_follow.count({ where }),
      this.prisma.crm_follow.findMany({ where, orderBy: { id: 'desc' }, skip: query.skip, take: query.pageSize }),
    ]);
    return pageResult(rows, total, query);
  }

  async createContact(customerId: bigint, input: Record<string, unknown>, user: UserContext) {
    await this.scope.assertCustomerScope(user, customerId);
    const phone = String(input.phone ?? '').trim();
    const name = String(input.name ?? '').trim();
    if (!/^1[3-9]\d{9}$/.test(phone)) throw BizException.param('联系人手机号格式不正确');
    if (!name) throw BizException.param('联系人姓名必填');
    const dup = await this.prisma.crm_contact.findFirst({ where: { phone } });
    if (dup) throw new BizException(ErrorCode.PARAM_INVALID, '该手机号已存在联系人档案');
    return this.prisma.crm_contact.create({
      data: {
        customer_id: customerId,
        name,
        phone,
        position: optStr(input.position),
        role: optStr(input.role) ?? 'STAFF',
        created_by: BigInt(user.userId),
      },
    });
  }

  private async assertContactAccess(customerId: bigint, user: UserContext) {
    return this.scope.assertCustomerScope(user, customerId);
  }

  async updateContact(id: bigint, input: Record<string, unknown>, user: UserContext) {
    const contact = await this.prisma.crm_contact.findFirst({ where: { id, is_deleted: 0 } });
    if (!contact) throw BizException.notFound('联系人不存在');
    await this.assertContactAccess(contact.customer_id, user);
    if (input.phone !== undefined) {
      const phone = String(input.phone).trim();
      if (!/^1[3-9]\d{9}$/.test(phone)) throw BizException.param('联系人手机号格式不正确');
      const dup = await this.prisma.crm_contact.findFirst({ where: { phone, id: { not: id }, is_deleted: 0 } });
      if (dup) throw new BizException(ErrorCode.PARAM_INVALID, '该手机号已被其他联系人使用');
    }
    return this.prisma.crm_contact.update({
      where: { id },
      data: {
        name: optStr(input.name) ?? contact.name,
        phone: input.phone !== undefined ? String(input.phone).trim() : contact.phone,
        position: optStr(input.position) ?? contact.position,
        role: optStr(input.role) ?? contact.role,
        status: optStr(input.status) ?? contact.status,
        updated_by: BigInt(user.userId),
      },
    });
  }

  async deleteContact(id: bigint, user: UserContext) {
    const contact = await this.prisma.crm_contact.findFirst({ where: { id, is_deleted: 0 } });
    if (!contact) throw BizException.notFound('联系人不存在');
    await this.assertContactAccess(contact.customer_id, user);
    if (contact.role === 'ADMIN') {
      const count = await this.prisma.crm_contact.count({ where: { customer_id: contact.customer_id, role: 'ADMIN', is_deleted: 0 } });
      if (count <= 1) throw new BizException(ErrorCode.STATUS_NOT_ALLOWED, '至少保留一个客户管理员账号');
    }
    await this.prisma.crm_contact.update({ where: { id }, data: { is_deleted: 1, status: 'DISABLED', updated_by: BigInt(user.userId) } });
    return { id: id.toString() };
  }

  async createFollow(input: Record<string, unknown>, user: UserContext) {
    const customerId = input.customerId ? BigInt(String(input.customerId)) : null;
    const leadId = input.leadId ? BigInt(String(input.leadId)) : null;
    if (!customerId && !leadId) throw BizException.param('customerId 与 leadId 至少填一个');
    // 写入前必须校验业务对象归属，避免向无权访问的客户/线索注入跟进记录（评审 P0-1）。
    if (customerId) await this.scope.assertCustomerScope(user, customerId);
    if (leadId) await this.scope.assertLeadScope(user, leadId);
    const content = String(input.content ?? '').trim();
    if (!content) throw BizException.param('跟进内容必填');
    return this.prisma.crm_follow.create({
      data: {
        customer_id: customerId,
        lead_id: leadId,
        user_id: BigInt(user.userId),
        follow_type: optStr(input.followType) ?? 'PHONE',
        content,
        next_time: input.nextTime ? new Date(String(input.nextTime)) : null,
        lng: input.lng !== undefined ? new Prisma.Decimal(String(input.lng)) : null,
        lat: input.lat !== undefined ? new Prisma.Decimal(String(input.lat)) : null,
        created_by: BigInt(user.userId),
      },
    });
  }

  // ---------------- 客户分配与公共池 ----------------
  async assign(customerId: bigint, toUserId: string, reason: string | undefined, user: UserContext) {
    // 操作人必须对客户有数据范围；SELF-only 业务员不能借分配接口把他人客户划走。
    const customer = await this.scope.assertCustomerScope(user, customerId);
    const target = await this.prisma.sys_user.findFirst({ where: { id: BigInt(toUserId), status: 'ENABLED', is_deleted: 0 } });
    if (!target) throw BizException.notFound('目标业务员不存在或已停用');
    // 目标业务员必须落在操作人的授权组织集合内，避免跨组织转移客户归属。
    await this.scope.assertUserInScope(user, target.id, '目标业务员');
    if (customer.owner_user_id?.toString() === target.id.toString()) {
      return { customerId: customerId.toString(), ownerUserId: target.id.toString(), unchanged: true };
    }
    const result = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.crm_customer.update({
        where: { id: customerId },
        data: { owner_user_id: target.id, updated_by: BigInt(user.userId) },
      });
      await tx.crm_assign_log.create({
        data: {
          customer_id: customerId,
          from_user_id: customer.owner_user_id,
          to_user_id: target.id,
          operator_id: BigInt(user.userId),
          reason: reason?.slice(0, 255),
        },
      });
      // 客户名下在途订单归属人同步，避免"客户换了人、订单还挂在离职人员名下"
      await tx.so_order.updateMany({
        where: { customer_id: customerId, owner_user_id: customer.owner_user_id, status: { notIn: ['CLOSED', 'CANCELLED'] } },
        data: { owner_user_id: target.id, updated_by: BigInt(user.userId) },
      });
      return updated;
    });
    return { customerId: customerId.toString(), ownerUserId: result.owner_user_id?.toString() };
  }

  async batchAssign(customerIds: string[], toUserId: string, reason: string | undefined, user: UserContext) {
    const results: string[] = [];
    for (const id of customerIds) {
      await this.assign(BigInt(id), toUserId, reason, user);
      results.push(id);
    }
    return { count: results.length, ids: results };
  }

  /** 公共池：无归属客户（离职/调岗自动回池由 sys_user 状态变更触发） */
  async pool(query: PageQueryDto, user: UserContext) {
    const where: Prisma.crm_customerWhereInput = { is_deleted: 0, owner_user_id: null };
    const scopeWhere = await this.scope.where(user, { ownerField: null });
    Object.assign(where, scopeWhere);
    const [total, rows] = await Promise.all([
      this.prisma.crm_customer.count({ where }),
      this.prisma.crm_customer.findMany({ where, orderBy: { id: 'asc' }, skip: query.skip, take: query.pageSize }),
    ]);
    return pageResult(rows, total, query);
  }

  async assignLogs(customerId: bigint | null, query: PageQueryDto, user: UserContext) {
    let where: Prisma.crm_assign_logWhereInput;
    if (customerId) {
      await this.scope.assertCustomerScope(user, customerId);
      where = { customer_id: customerId };
    } else if (user.isSuper || user.dataScopes.includes('ALL')) {
      where = {};
    } else {
      // 列表必须收敛到可见客户，避免分配流水对任何持权角色全量可见。
      const scopeWhere = await this.scope.where(user, {});
      const ids = await this.prisma.crm_customer.findMany({
        where: { is_deleted: 0, ...scopeWhere },
        select: { id: true },
        take: 10000,
      });
      where = { customer_id: { in: ids.map((x) => x.id) } };
    }
    const [total, rows] = await Promise.all([
      this.prisma.crm_assign_log.count({ where }),
      this.prisma.crm_assign_log.findMany({ where, orderBy: { id: 'desc' }, skip: query.skip, take: query.pageSize }),
    ]);
    return pageResult(rows, total, query);
  }
}

function optStr(v: unknown): string | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  return String(v);
}


