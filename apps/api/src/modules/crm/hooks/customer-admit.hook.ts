import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { BillLifecycleContext, HookContext, HookHandler, HookResult } from '../../engine/hook.registry';
import { NumberService } from '../../../common/number/number.service';

type ContactInput = { name?: string; phone?: string; position?: string; role?: string };

/**
 * 客户准入钩子（docs/03 4.1）：审批通过后建档。
 * 建档产出客户档案与联系人；客户登录账号不在本钩子生成（当前产品未开放客户门户登录），
 * 因此前端提示只承诺「客户档案已生成」，不得宣称已开账号。
 */
@Injectable()
export class CustomerAdmitHook implements HookHandler {
  readonly code = 'CUSTOMER_ADMIT';

  constructor(private readonly number: NumberService) {}

  async execute(ctx: HookContext, tx: Prisma.TransactionClient): Promise<HookResult> {
    const form = ctx.formData ?? {};
    const name = String(form.name ?? form.customerName ?? '').trim();
    if (!name) throw new Error('准入表单缺少客户名称');
    const contacts = (Array.isArray(form.contacts) ? form.contacts : []) as ContactInput[];

    const lead = ctx.refType === 'LEAD' && ctx.refId
      ? await tx.crm_lead.findUnique({ where: { id: BigInt(ctx.refId) } })
      : null;

    const exists = await tx.crm_customer.findFirst({ where: { name, is_deleted: 0 } });
    if (exists) {
      await this.syncLead(ctx, tx, exists.id);
      return { data: { customerId: exists.id.toString(), reused: true } };
    }
    // 同一统一社会信用代码即同一法人主体：重复报备应挂到既有客户档案，而不是撞唯一索引
    // 让整个准入事务回滚（审批人只会看到一句“数据重复”，无从下手）。
    const creditCode = str(form.creditCode) ?? lead?.credit_code;
    if (creditCode) {
      const sameCredit = await tx.crm_customer.findFirst({ where: { credit_code: creditCode, is_deleted: 0 } });
      if (sameCredit) {
        await this.syncLead(ctx, tx, sameCredit.id);
        return { data: { customerId: sameCredit.id.toString(), code: sameCredit.code, reused: true, matchedBy: 'CREDIT_CODE' } };
      }
    }
    const code = await this.nextCustomerCode(tx);
    const customer = await tx.crm_customer.create({
      data: {
        code,
        name,
        short_name: str(form.shortName),
        credit_code: creditCode,
        customer_type: str(form.customerType) ?? 'OTHER',
        legal_person: str(form.legalPerson) ?? lead?.legal_person,
        level: str(form.level) ?? 'C',
        status: 'ADMITTED',
        // 客户归属必须是报备业务员；审批人只负责准入，不能成为客户 owner。
        owner_user_id: lead?.submitter_id ?? ctx.operatorId,
        org_id: lead?.org_id ?? ctx.orgId,
        province: str(form.province),
        city: str(form.city),
        address: str(form.address) ?? lead?.address,
        invoice_title: str(form.invoiceTitle) ?? name,
        invoice_tax_no: str(form.invoiceTaxNo) ?? str(form.creditCode) ?? lead?.credit_code,
        invoice_bank: str(form.invoiceBank),
        invoice_account: str(form.invoiceAccount),
        credit_limit: new Prisma.Decimal(String(form.creditLimit ?? 0)),
        settled_cycle: str(form.settledCycle) ?? 'MONTH',
        risk_level: str(form.riskLevel) ?? 'LOW',
        admitted_at: new Date(),
        remark: str(form.remark) ?? lead?.remark,
        created_by: ctx.operatorId,
      },
    });

    const list = contacts.length ? contacts : [{ name: str(form.contactName) ?? name, phone: str(form.contactPhone), role: 'ADMIN' }];
    for (const c of list) {
      if (!c.phone || !c.name) continue;
      const dup = await tx.crm_contact.findFirst({ where: { phone: c.phone } });
      if (dup) continue;
      await tx.crm_contact.create({
        data: {
          customer_id: customer.id,
          name: c.name,
          phone: c.phone,
          position: c.position,
          role: c.role ?? 'STAFF',
          created_by: ctx.operatorId,
        },
      });
    }

    await this.syncLead(ctx, tx, customer.id);
    return { data: { customerId: customer.id.toString(), code } };
  }

  async onBillLifecycle(ctx: BillLifecycleContext, tx: Prisma.TransactionClient): Promise<void> {
    if (!ctx.refId || ctx.typeCode !== 'CUSTOMER_ADMIT' || ctx.refType !== 'LEAD') return;
    if (ctx.action !== 'REJECT' && ctx.action !== 'WITHDRAW') return;
    await tx.crm_lead.updateMany({
      where: { id: ctx.refId, status: { in: ['SUBMITTED', 'APPROVING'] } },
      data: { status: 'REJECTED', updated_by: ctx.operatorId },
    });
  }

  /**
   * 客户编号取号：sys_number_rule.current_seq 可能与历史数据（如导入/迁移产生的 KH0001…）
   * 不同步，直接取号会撞唯一索引导致整个准入失败。这里取号后校验库内是否已存在，
   * 存在则继续取下一个，最多跳 200 个，避免历史号段阻挡正常建档。
   */
  private async nextCustomerCode(tx: Prisma.TransactionClient): Promise<string> {
    for (let i = 0; i < 200; i++) {
      const code = await this.number.nextTx(tx, 'CUSTOMER');
      const dup = await tx.crm_customer.findFirst({ where: { code }, select: { id: true } });
      if (!dup) return code;
    }
    throw new Error('客户编号连续 200 次与历史编号冲突，请检查编号规则 current_seq');
  }

  private async syncLead(ctx: HookContext, tx: Prisma.TransactionClient, customerId: bigint) {
    if (ctx.refType !== 'LEAD' || !ctx.refId) return;
    await tx.crm_lead.updateMany({
      where: { id: ctx.refId },
      data: { status: 'ADMITTED', customer_id: customerId, updated_by: ctx.operatorId },
    });
    // 报备阶段上传的资质附件（sys_file.biz_type='lead'）随准入转为客户资质附件，
    // 避免审批通过后附件“丢失”在 lead 上、客户详情看不到。
    await tx.sys_file.updateMany({
      where: { biz_type: 'lead', biz_id: BigInt(ctx.refId), is_deleted: 0 },
      data: { biz_type: 'customer', biz_id: customerId },
    });
  }
}

function str(v: unknown): string | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  return String(v);
}
