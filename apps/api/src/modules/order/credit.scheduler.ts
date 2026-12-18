import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../common/prisma/prisma.module';
import { ConfigService } from '../../common/config/config.service';
import { AuditService } from '../../common/audit/audit.service';

/**
 * D-002 逾期自动冻结：每日 02:00 扫描未结清应收，最大逾期天数超过阈值（默认 90 天）的客户
 * 置 credit_locked=1 并回写 last_overdue_days；解冻需财务与总经理双批（业务流程，不在此自动恢复）。
 */
@Injectable()
export class CreditScheduler {
  private readonly logger = new Logger(CreditScheduler.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
  ) {}

  @Cron('0 2 * * *')
  async nightlyFreeze() {
    try {
      const locked = await this.runAutoFreeze();
      if (locked) this.logger.log(`credit auto-freeze: ${locked} 个客户被冻结`);
    } catch (e) {
      this.logger.error(`credit auto-freeze failed: ${(e as Error).message}`);
    }
  }

  /** 可被手动触发/测试调用：返回本次新冻结的客户数。 */
  async runAutoFreeze(): Promise<number> {
    const threshold = await this.config.getNumber('credit.auto_freeze_days');
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const receivables = await this.prisma.st_receivable.findMany({
      where: { is_deleted: 0, status: { in: ['UNPAID', 'PARTIAL'] }, due_date: { lt: today } },
      select: { customer_id: true, due_date: true, amount: true, received_amount: true },
    });

    const maxOverdue = new Map<bigint, number>();
    for (const r of receivables) {
      if (!r.customer_id) continue;
      const days = Math.max(0, Math.floor((today.getTime() - r.due_date!.getTime()) / 86_400_000));
      const prev = maxOverdue.get(r.customer_id) ?? 0;
      if (days > prev) maxOverdue.set(r.customer_id, days);
    }

    let locked = 0;
    for (const [customerId, overdueDays] of maxOverdue) {
      if (overdueDays <= threshold) continue;
      const customer = await this.prisma.crm_customer.findFirst({ where: { id: customerId, is_deleted: 0 } });
      if (!customer || customer.credit_locked === 1) continue;
      await this.prisma.crm_customer.update({
        where: { id: customerId },
        data: { credit_locked: 1, last_overdue_days: overdueDays },
      });
      await this.audit.log({
        module: 'credit',
        action: 'CREDIT_AUTO_FREEZE',
        targetType: 'CRM_CUSTOMER',
        targetId: customerId.toString(),
        before: { credit_locked: 0, last_overdue_days: customer.last_overdue_days },
        after: { credit_locked: 1, last_overdue_days: overdueDays, threshold },
      });
      locked += 1;
    }
    return locked;
  }
}
