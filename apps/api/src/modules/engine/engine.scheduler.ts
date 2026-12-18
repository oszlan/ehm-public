import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../../common/prisma/prisma.module';
import { TaskService } from './task.service';

/** 流程定时任务：延时节点到期推进 + 超时提醒（docs/04 5.5） */
@Injectable()
export class EngineScheduler {
  private readonly logger = new Logger(EngineScheduler.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tasks: TaskService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async tick() {
    try {
      const delays = await this.tasks.advanceDueDelays();
      const overdue = await this.remindOverdue();
      if (delays || overdue) this.logger.log(`engine tick: delays=${delays} overdue=${overdue}`);
    } catch (e) {
      this.logger.error(`engine tick failed: ${(e as Error).message}`);
    }
  }

  /** 超时未处理：给处理人发一次站内信（每任务仅一次，靠 comment 标记） */
  private async remindOverdue(): Promise<number> {
    const rows = await this.prisma.wf_task.findMany({
      where: { status: 'PENDING', due_at: { lte: new Date() } },
      take: 50,
    });
    let sent = 0;
    for (const t of rows) {
      const exists = await this.prisma.sys_message.findFirst({ where: { biz_type: 'TASK', biz_id: t.id, title: '待办已超时' } });
      if (exists) continue;
      sent += 1;
      await this.prisma.$transaction(async (tx) => {
        await tx.sys_message.create({
          data: {
            receiver_type: t.assignee_type,
            receiver_id: t.assignee_id,
            title: '待办已超时',
            content: `「${t.node_name}」已超过处理时限，请尽快处理。`,
            biz_type: 'TASK',
            biz_id: t.id,
            channel: 'INNER',
          },
        });
      });
    }
    return sent;
  }
}
