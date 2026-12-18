import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.module';
import { BizException } from '../errors/biz.exception';
import { ErrorCode } from '../errors/error-codes';

/** 按 yyyyMMdd / yyyyMM / yyyy 生成周期键 */
function periodKey(pattern: string, now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  if (pattern.includes('dd')) return `${y}${m}${d}`;
  if (pattern.includes('MM')) return `${y}${m}`;
  return `${y}`;
}

/**
 * 单号生成（sys_number_rule）：事务内 SELECT ... FOR UPDATE 保证并发唯一。
 * 规则不存在时抛错——所有业务类型必须在种子中配置编号规则，避免"临时拼单号"。
 */
@Injectable()
export class NumberService {
  constructor(private readonly prisma: PrismaService) {}

  async next(bizType: string, now = new Date()): Promise<string> {
    return this.prisma.$transaction((tx) => this.nextTx(tx, bizType, now));
  }

  /** 在调用方事务内生成单号（避免嵌套事务导致单号与业务数据不一致） */
  async nextTx(tx: Prisma.TransactionClient, bizType: string, now = new Date()): Promise<string> {
    const rows = await tx.$queryRaw<
      Array<{ id: bigint; prefix: string; date_pattern: string; seq_length: number; reset_cycle: string; current_seq: number; current_period: string | null }>
    >`SELECT id, prefix, date_pattern, seq_length, reset_cycle, current_seq, current_period
      FROM sys_number_rule WHERE biz_type = ${bizType} FOR UPDATE`;
    const rule = rows[0];
    if (!rule) throw new BizException(ErrorCode.NOT_FOUND, `未配置编号规则：${bizType}`);

    // date_pattern 为空时表示主数据编号（如客户档案）：前缀 + 全局流水，不按日/月重置，编号长期稳定
    const period = rule.date_pattern ? periodKey(rule.date_pattern, now) : '';
    const samePeriod = period ? rule.current_period === period : true;
    const seq = samePeriod ? rule.current_seq + 1 : 1;
    if (seq > 10 ** rule.seq_length - 1) {
      throw new BizException(ErrorCode.PARAM_INVALID, `单号序号溢出：${bizType}`);
    }
    await tx.sys_number_rule.update({
      where: { id: rule.id },
      data: { current_seq: seq, current_period: period || null, updated_at: new Date() },
    });
    return `${rule.prefix}${period}${String(seq).padStart(rule.seq_length, '0')}`;
  }
}
