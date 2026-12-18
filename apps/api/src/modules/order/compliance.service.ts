import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.module';
import { AuditService } from '../../common/audit/audit.service';
import { BizException } from '../../common/errors/biz.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { UserContext } from '../../common/auth/user-context';
import {
  blockingIssues,
  customerAdmissionAllowed,
  customerStatusLabel,
  evaluateEquipmentCerts,
  hasSafetyDutyClause,
  operatorValid,
  type ComplianceIssue,
  type ProjectType,
} from '@equiphare/shared';

type Client = PrismaService | Prisma.TransactionClient;

/**
 * BUILD-01/02/03 合规门禁服务：准入、法定证照、操作手资格、安全职责条款。
 * 判定规则纯函数在 shared 包，本服务只负责取数、审计与阻断。
 * A 级已确认适用范围做硬阻断；法规映射未确认的类别仅记警告，待 D 级口径确认后收紧。
 */
@Injectable()
export class ComplianceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** 客户准入状态：仅 ADMITTED 可下单；冻结/禁用/拒绝/审批中一律阻断并留痕 */
  async assertAdmission(customer: { id: bigint; code: string; name: string; status: string | null }, user: UserContext) {
    if (customerAdmissionAllowed(customer.status)) return;
    await this.audit.log({
      module: 'ORDER',
      action: 'COMPLIANCE_ADMISSION_DENIED',
      targetType: 'CUSTOMER',
      targetId: customer.id,
      after: { status: customer.status, label: customerStatusLabel(customer.status) },
      operator: user,
    });
    throw new BizException(
      ErrorCode.CUSTOMER_NOT_ADMITTED,
      `客户 ${customer.name}（${customerStatusLabel(customer.status)}）尚未准入通过或已被冻结/禁用，不能下单；请先联系后台完成准入、解除冻结后再提交`,
      403,
    );
  }

  /** 联系人禁用校验：客户身份操作时，绑定联系人若被禁用则阻断（P1-6 即时收回） */
  async assertContactEnabled(client: Client, customerId: bigint, userId: bigint) {
    const contact = await client.crm_contact.findFirst({
      where: { customer_id: customerId, user_id: userId, is_deleted: 0 },
      select: { id: true, status: true, name: true },
    });
    if (contact && contact.status !== 'ENABLED') {
      throw new BizException(ErrorCode.ACCOUNT_DISABLED, `联系人 ${contact.name} 已被禁用，请联系后台解除后再操作`, 403);
    }
  }

  /**
   * 设备法定证照合规：提交/签约/进场三节点复用（D-005）。
   * 四时点策略：下单(SUBMIT)只警告不阻断；派机(SIGN)/进场(ACCEPT)阻断；续租同 ACCEPT。
   * 项目类型 MINE/CIVIL/ROAD 影响阻断强度；未登记类型 fail-close 一律阻断。
   */
  async assertEquipmentCompliance(
    client: Client,
    items: Array<{ equipment_id: bigint }>,
    stage: 'SUBMIT' | 'SIGN' | 'ACCEPT',
    user: UserContext,
    opts: { projectType?: ProjectType | null } = {},
  ) {
    if (!items.length) return;
    const eqIds = [...new Set(items.map((i) => i.equipment_id))];
    const eqs = await client.eq_equipment.findMany({
      where: { id: { in: eqIds }, is_deleted: 0 },
      select: { id: true, code: true, category: true, status: true },
    });
    const certs = await client.eq_cert.findMany({
      where: { equipment_id: { in: eqIds }, is_deleted: 0 },
      select: { equipment_id: true, cert_type: true, status: true, expire_date: true, cert_no: true },
    });
    const today = new Date();
    const projectType = opts.projectType ?? 'MINE';
    const blockOnStage = stage !== 'SUBMIT';
    const blocked: Array<{ issue: ComplianceIssue; eqCode: string }> = [];
    const warnings: ComplianceIssue[] = [];
    for (const eq of eqs) {
      const eqCerts = certs
        .filter((c) => c.equipment_id === eq.id)
        .map((c) => ({ certType: c.cert_type, status: c.status, expireDate: c.expire_date, certNo: c.cert_no }));
      const issues = evaluateEquipmentCerts(eq.category, eq.code, eqCerts, { projectType, today });
      for (const issue of issues) {
        if (issue.blocking && blockOnStage) blocked.push({ issue, eqCode: eq.code });
        else warnings.push(issue);
      }
    }
    await this.audit.log({
      module: 'ORDER',
      action: `COMPLIANCE_${stage}_CHECK`,
      targetType: 'ORDER',
      after: {
        stage,
        projectType,
        equipmentCount: eqs.length,
        blocked: blocked.map((b) => `${b.eqCode}：${b.issue.reason}`),
        warningCount: warnings.length,
      },
      operator: user,
    });
    if (blocked.length) {
      const unmapped = blocked.find((b) => b.issue.certType === 'CATEGORY_UNMAPPED');
      const code = unmapped ? ErrorCode.CERT_CATEGORY_UNMAPPED : ErrorCode.CERT_MISSING;
      throw new BizException(
        code,
        `设备合规校验未通过：${blocked.map((b) => `${b.eqCode}：${b.issue.reason}`).join('；')}。请先补齐或续办法定证照后再派单`,
        409,
      );
    }
  }

  /** 进场前操作手资格：已绑定操作手必须在岗且资格证有效；未绑定不阻断（是否强制配操作手属 D 级待映射） */
  async assertOperatorOnSite(client: Client, equipmentId: bigint, user: UserContext) {
    const bind = await client.eq_operator_bind.findFirst({
      where: { equipment_id: equipmentId, status: 'ACTIVE', end_date: null },
      select: { operator_id: true },
    });
    if (!bind) return;
    const op = await client.eq_operator.findFirst({ where: { id: bind.operator_id, is_deleted: 0 } });
    if (!op || !operatorValid({ status: op.status, certExpire: op.cert_expire, certNo: op.cert_no })) {
      await this.audit.log({
        module: 'ORDER',
        action: 'COMPLIANCE_OPERATOR_DENIED',
        targetType: 'EQUIPMENT',
        targetId: equipmentId,
        after: { operatorId: bind.operator_id.toString(), operatorName: op?.name ?? null },
        operator: user,
      });
      throw new BizException(
        ErrorCode.OPERATOR_CERT_EXPIRED,
        `操作手 ${op?.name ?? '(未建档)'} 资格证已过期或已离岗，请更换有效持证操作手后再进场`,
        409,
      );
    }
  }

  /** BUILD-03 签署前置：条款快照含有效安全职责约定，或已挂安全生产管理协议附件 */
  async assertSafetyClause(
    client: Client,
    orderId: bigint,
    clauses: unknown,
    safetyFileId: bigint | null,
    user: UserContext,
  ) {
    if (hasSafetyDutyClause(clauses)) return;
    const attached = await client.sys_file.findFirst({
      where: { biz_type: 'order', biz_id: orderId, attachment_category: 'SAFETY_AGREEMENT', is_deleted: 0 },
      select: { id: true },
    });
    if (attached) return;
    if (safetyFileId) {
      const file = await client.sys_file.findFirst({ where: { id: safetyFileId, is_deleted: 0 }, select: { id: true } });
      if (file) return;
    }
    await this.audit.log({
      module: 'CONTRACT',
      action: 'COMPLIANCE_SAFETY_DENIED',
      targetType: 'ORDER',
      targetId: orderId,
      operator: user,
    });
    throw new BizException(
      ErrorCode.CLAUSE_INVALID,
      '合同缺少安全生产管理职责条款，也未上传安全生产管理协议，不能签署/派机；请补充后重试',
      409,
    );
  }
}
