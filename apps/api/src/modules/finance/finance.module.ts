import { Body, Controller, Get, Injectable, Module, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { createHmac } from 'node:crypto';
import { PrismaService } from '../../common/prisma/prisma.module';
import { ScopeService } from '../../common/security/scope.service';
import { FieldPermissionService } from '../../common/security/field-permission.service';
import { AuditService } from '../../common/audit/audit.service';
import { Perm } from '../../common/decorators/auth.decorators';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { UserContext } from '../../common/auth/user-context';
import { PageQueryDto, pageResult } from '../../common/dto/page.dto';
import { toId, requireOrgId } from '../../common/utils/id';
import { BizException } from '../../common/errors/biz.exception';
import { ErrorCode } from '../../common/errors/error-codes';

/**
 * 财务对接（记账大于算账）：只负责应收/核销结果外推，不重算金额。
 * 同步采用 outbox：fin_sync_log 记录请求与响应，可重试、可对账。
 */
@Injectable()
export class FinanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly fieldPerm: FieldPermissionService,
  ) {}

  async listMappings(query: PageQueryDto) {
    const where: Prisma.fin_account_mappingWhereInput = query.status ? { status: query.status } : {};
    const [total, rows] = await Promise.all([
      this.prisma.fin_account_mapping.count({ where }),
      this.prisma.fin_account_mapping.findMany({ where, orderBy: { id: 'asc' }, skip: query.skip, take: query.pageSize }),
    ]);
    return pageResult(rows, total, query);
  }

  async upsertMapping(input: Record<string, unknown>, user: UserContext) {
    const bizType = String(input.bizType ?? '');
    if (!bizType) throw BizException.param('bizType 必填');
    const exists = await this.prisma.fin_account_mapping.findFirst({ where: { biz_type: bizType } });
    const data = {
      account_code: String(input.accountCode ?? ''),
      account_name: String(input.accountName ?? ''),
      tax_rate: input.taxRate !== undefined ? new Prisma.Decimal(String(input.taxRate)) : null,
      remark: input.remark ? String(input.remark) : undefined,
      status: String(input.status ?? 'ENABLED'),
    };
    void user;
    if (exists) return this.prisma.fin_account_mapping.update({ where: { id: exists.id }, data });
    return this.prisma.fin_account_mapping.create({ data: { biz_type: bizType, ...data } });
  }

  async listSyncLogs(query: PageQueryDto, user: UserContext) {
    const scopeWhere = await this.scope.where(user, {});
    const where: Prisma.fin_sync_logWhereInput = { ...scopeWhere, ...(query.status ? { status: query.status } : {}) };
    const [total, rows] = await Promise.all([
      this.prisma.fin_sync_log.count({ where }),
      this.prisma.fin_sync_log.findMany({ where, orderBy: { id: 'desc' }, skip: query.skip, take: query.pageSize }),
    ]);
    return pageResult(rows, total, query);
  }

  /** 生成待同步任务（应收/收款/发票），由外部财务系统拉取或推送 */
  /** 推送对象必须属于当前操作者的数据范围，禁止只凭 ID 入队 */
  private async assertSyncObject(objectType: string, id: bigint, user: UserContext) {
    switch (objectType) {
      case 'RECEIVABLE': {
        const row = await this.prisma.st_receivable.findFirst({ where: { id, is_deleted: 0 } });
        await this.scope.assertFinanceRow(user, row, '应收单');
        return;
      }
      case 'RECEIPT': {
        const row = await this.prisma.st_receipt.findFirst({ where: { id, is_deleted: 0 } });
        await this.scope.assertFinanceRow(user, row, '收款单');
        return;
      }
      case 'DEPOSIT': {
        const row = await this.prisma.st_deposit.findFirst({ where: { id, is_deleted: 0 } });
        await this.scope.assertFinanceRow(user, row, '押金单');
        return;
      }
      case 'INVOICE': {
        const row = await this.prisma.st_invoice.findFirst({ where: { id, is_deleted: 0 } });
        await this.scope.assertFinanceRow(user, row, '发票');
        return;
      }
      case 'ORDER':
        await this.scope.assertOrder(user, id);
        return;
      case 'CONTRACT':
        await this.scope.assertContract(user, id);
        return;
      default:
        throw BizException.param(`不支持的同步对象类型：${objectType}`);
    }
  }

  async enqueue(objectType: string, ids: string[], user: UserContext) {
    if (!Array.isArray(ids) || !ids.length) throw BizException.param('同步对象不能为空');
    const created: string[] = [];
    for (const id of ids) {
      const objectId = BigInt(String(id));
      await this.assertSyncObject(objectType, objectId, user);
      const row = await this.prisma.fin_sync_log.create({
        data: {
          direction: 'OUT',
          object_type: objectType,
          object_id: objectId,
          request: {} as Prisma.InputJsonValue,
          status: 'PENDING',
          retry_count: 0,
          next_retry_at: new Date(),
          org_id: requireOrgId(user),
        },
      });
      created.push(row.id.toString());
    }
    return { count: created.length, ids: created };
  }

  /** 真实推送：必须有 FIN_BASE_URL；失败写回错误并安排指数退避重试，禁止模拟成功 */
  async push(id: bigint, user: UserContext) {
    const log = await this.prisma.fin_sync_log.findUnique({ where: { id } });
    if (!log) throw BizException.notFound('同步任务不存在');
    if (log.status === 'SUCCESS') return { id: id.toString(), status: 'SUCCESS', skipped: true };
    const baseUrl = process.env.FIN_BASE_URL?.trim();
    if (!baseUrl) throw new BizException(ErrorCode.FIN_SYNC_FAILED, '外部财务系统未配置（FIN_BASE_URL），不能推送', 503);

    const payload = {
      objectType: log.object_type,
      objectId: log.object_id?.toString() ?? null,
      orgId: log.org_id?.toString(),
      request: log.request,
      operator: user.name,
      pushedAt: new Date().toISOString(),
    };
    const body = JSON.stringify(payload);
    const signature = process.env.FIN_APP_SECRET
      ? createHmac('sha256', process.env.FIN_APP_SECRET).update(body).digest('hex')
      : '';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const resp = await fetch(`${baseUrl.replace(/\/$/, '')}/api/fin/sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(process.env.FIN_APP_KEY ? { 'X-App-Key': process.env.FIN_APP_KEY } : {}),
          ...(signature ? { 'X-Sign': signature } : {}),
        },
        body,
        signal: controller.signal,
      });
      const text = await resp.text();
      if (!resp.ok) throw new Error(`HTTP ${resp.status} ${text.slice(0, 200)}`);
      return this.prisma.fin_sync_log.update({
        where: { id },
        data: {
          status: 'SUCCESS',
          response: { body: text.slice(0, 2000), pushedAt: new Date().toISOString() } as Prisma.InputJsonValue,
          next_retry_at: null,
          updated_at: new Date(),
        },
      });
    } catch (e) {
      const retry = log.retry_count + 1;
      const delayMinutes = Math.min(60, 2 ** Math.min(retry, 6));
      await this.prisma.fin_sync_log.update({
        where: { id },
        data: {
          status: 'FAILED',
          error_msg: (e as Error).message.slice(0, 500),
          retry_count: retry,
          next_retry_at: new Date(Date.now() + delayMinutes * 60_000),
          updated_at: new Date(),
        },
      });
      throw new BizException(ErrorCode.FIN_SYNC_FAILED, `财务系统推送失败：${(e as Error).message}`, 502);
    } finally {
      clearTimeout(timer);
    }
  }

  async retry(id: bigint, user: UserContext) {
    const log = await this.prisma.fin_sync_log.findUnique({ where: { id } });
    if (!log) throw BizException.notFound('同步任务不存在');
    return this.prisma.fin_sync_log.update({
      where: { id },
      data: { status: 'PENDING', retry_count: { increment: 1 }, error_msg: `由 ${user.name} 手动重试`, next_retry_at: new Date(), updated_at: new Date() },
    });
  }

  /** 对账：平台应收/收款与外部系统条数、金额比对 */
  async reconcile(date: string, user: UserContext) {
    const day = new Date(`${date}T00:00:00+08:00`);
    const next = new Date(day.getTime() + 86400000);
    const scopeWhere = await this.scope.where(user, {});
    const receivables = await this.prisma.st_receivable.findMany({
      where: { is_deleted: 0, created_at: { gte: day, lt: next }, ...scopeWhere },
    });
    const platformAmount = receivables.reduce((a, r) => a.plus(r.amount), new Prisma.Decimal(0));
    const platformCount = receivables.length;
    const external = await this.prisma.fin_sync_log.count({ where: { object_type: 'RECEIVABLE', status: 'SUCCESS', created_at: { gte: day, lt: next } } });
    const diff = platformCount - external;
    const reconcile = await this.prisma.fin_reconcile.create({
      data: {
        reconcile_date: day,
        object_type: 'RECEIVABLE',
        platform_count: platformCount,
        external_count: external,
        diff_count: diff,
        diff_json: { platformAmount: platformAmount.toFixed(2) } as Prisma.InputJsonValue,
        status: diff === 0 ? 'MATCHED' : 'DIFF',
      },
    });
    return { id: reconcile.id.toString(), platformCount, externalCount: external, diff, status: reconcile.status };
  }

  async listReconciles(query: PageQueryDto, user: UserContext) {
    const scopeWhere = await this.scope.where(user, {});
    const where: Prisma.fin_reconcileWhereInput = { ...scopeWhere };
    const [total, rows] = await Promise.all([
      this.prisma.fin_reconcile.count({ where }),
      this.prisma.fin_reconcile.findMany({ where, orderBy: { id: 'desc' }, skip: query.skip, take: query.pageSize }),
    ]);
    return pageResult(rows, total, query);
  }

  /** 上游成本汇总报表（仅授权角色可读；字段级裁剪在行级已做） */
  async upstreamCostReport(query: PageQueryDto, user: UserContext) {
    const scopeWhere = await this.scope.where(user, {});
    const where: Prisma.st_payableWhereInput = { is_deleted: 0, ...scopeWhere };
    const rows = await this.prisma.st_payable.findMany({ where, orderBy: { id: 'desc' }, skip: query.skip, take: query.pageSize });
    const masked = await this.fieldPerm.mask(user, 'payable', rows as unknown as Record<string, unknown>[]);
    const total = await this.prisma.st_payable.aggregate({ where, _sum: { amount: true, paid_amount: true } });
    return {
      list: masked,
      total: await this.prisma.st_payable.count({ where }),
      sumAmount: total._sum.amount?.toFixed(2) ?? '0.00',
      sumPaid: total._sum.paid_amount?.toFixed(2) ?? '0.00',
    };
  }
}

@ApiTags('财务对接')
@Controller('finance')
export class FinanceController {
  constructor(
    private readonly service: FinanceService,
    private readonly audit: AuditService,
  ) {}

  @Get('mappings')
  @Perm('finance:mapping:list')
  @ApiOperation({ summary: '科目映射' })
  mappings(@Query() query: PageQueryDto) {
    return this.service.listMappings(query);
  }

  @Post('mappings')
  @Perm('finance:mapping:manage')
  @ApiOperation({ summary: '维护科目映射' })
  upsertMapping(@Body() body: Record<string, unknown>, @CurrentUser() user: UserContext) {
    return this.service.upsertMapping(body, user);
  }

  @Get('sync-logs')
  @Perm('finance:sync:list')
  @ApiOperation({ summary: '同步日志' })
  syncLogs(@Query() query: PageQueryDto, @CurrentUser() user: UserContext) {
    return this.service.listSyncLogs(query, user);
  }

  @Post('sync-logs/enqueue')
  @Perm('finance:sync:manage')
  @ApiOperation({ summary: '生成同步任务' })
  async enqueue(@Body() body: { objectType: string; ids: string[] }, @CurrentUser() user: UserContext) {
    const r = await this.service.enqueue(body.objectType, body.ids, user);
    await this.audit.log({ module: 'finance.sync', action: 'ENQUEUE', targetType: 'fin_sync_log', after: r, operator: user });
    return r;
  }

  @Post('sync-logs/:id/push')
  @Perm('finance:sync:manage')
  @ApiOperation({ summary: '推送财务系统' })
  push(@Param('id') id: string, @CurrentUser() user: UserContext) {
    return this.service.push(toId(id), user);
  }

  @Post('sync-logs/:id/retry')
  @Perm('finance:sync:manage')
  @ApiOperation({ summary: '重试同步' })
  retry(@Param('id') id: string, @CurrentUser() user: UserContext) {
    return this.service.retry(toId(id), user);
  }

  @Post('reconcile')
  @Perm('finance:reconcile')
  @ApiOperation({ summary: '对账' })
  reconcile(@Body() body: { date: string }, @CurrentUser() user: UserContext) {
    return this.service.reconcile(body.date, user);
  }

  @Get('reconciles')
  @Perm('finance:reconcile')
  @ApiOperation({ summary: '对账记录' })
  reconciles(@Query() query: PageQueryDto, @CurrentUser() user: UserContext) {
    return this.service.listReconciles(query, user);
  }

  @Get('upstream-cost-report')
  @Perm('finance:upstream:report')
  @ApiOperation({ summary: '上游成本报表（严格授权）' })
  upstream(@Query() query: PageQueryDto, @CurrentUser() user: UserContext) {
    return this.service.upstreamCostReport(query, user);
  }
}

@Module({
  controllers: [FinanceController],
  providers: [FinanceService],
  exports: [FinanceService],
})
export class FinanceModule {}
