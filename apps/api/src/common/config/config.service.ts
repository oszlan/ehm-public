import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.module';
import { AuditService } from '../audit/audit.service';
import { BizException } from '../errors/biz.exception';
import { ErrorCode } from '../errors/error-codes';
import type { UserContext } from '../auth/user-context';

/**
 * RT3 第 5 章运行配置底座。
 *
 * 九个配置键统一从 sys_config 读取，缺省回退到内置默认值；改动必须写审计并注明生效时间。
 * 已提交单据按提交时口径，不回溯历史（由各业务快照保证，配置层只负责当前取值）。
 * `compliance.fail_close` 为安全红线，硬编码保护，禁止通过配置修改。
 */

type ConfigType = 'STRING' | 'NUMBER' | 'BOOLEAN' | 'JSON';

interface ConfigDef {
  type: ConfigType;
  defaultValue: unknown;
  remark: string;
}

export const CONFIG_DEFAULTS: Record<string, ConfigDef> = {
  'credit.mode': { type: 'STRING', defaultValue: 'STRICT', remark: '授信强度 STRICT/WARN/OFF' },
  'credit.pipeline_factor': { type: 'NUMBER', defaultValue: 0.3, remark: '在途订单占额度系数' },
  'credit.warn_ratio': { type: 'NUMBER', defaultValue: 0.8, remark: '额度预警比例' },
  'credit.auto_freeze_days': { type: 'NUMBER', defaultValue: 90, remark: '逾期自动冻结阈值（天）' },
  'settle.billing.basis': { type: 'STRING', defaultValue: 'ENTRY_DATE', remark: '默认起租基准 ENTRY_DATE/FIXED_DAY' },
  'settle.adjust.levels': { type: 'JSON', defaultValue: null, remark: '四级审批阈值（缺省取 shared ADJUST_LEVELS）' },
  'sublease.method': { type: 'STRING', defaultValue: 'NET', remark: '转租口径 NET/GROSS/BOTH' },
  'sublease.allocate_overhead': { type: 'BOOLEAN', defaultValue: false, remark: '管理费是否分摊到单机' },
  'compliance.fail_close': { type: 'BOOLEAN', defaultValue: true, remark: '未登记类型是否阻断（安全红线，不可改）' },
};

/** 不可通过配置覆盖的硬编码键 */
const IMMUTABLE_KEYS = new Set(['compliance.fail_close']);

@Injectable()
export class ConfigService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async raw(key: string): Promise<string | null> {
    const row = await this.prisma.sys_config.findUnique({ where: { config_key: key } });
    return row?.config_value ?? null;
  }

  async getString(key: string): Promise<string> {
    const def = CONFIG_DEFAULTS[key];
    const v = await this.raw(key);
    return v ?? String(def?.defaultValue ?? '');
  }

  async getNumber(key: string): Promise<number> {
    const def = CONFIG_DEFAULTS[key];
    const v = await this.raw(key);
    const n = v == null ? Number(def?.defaultValue) : Number(v);
    return Number.isFinite(n) ? n : Number(def?.defaultValue ?? 0);
  }

  async getBoolean(key: string): Promise<boolean> {
    const def = CONFIG_DEFAULTS[key];
    const v = await this.raw(key);
    if (v == null) return Boolean(def?.defaultValue);
    return v === '1' || v.toLowerCase() === 'true' || v === 'Y';
  }

  async getJson<T = unknown>(key: string, fallback: T): Promise<T> {
    const v = await this.raw(key);
    if (v == null) return fallback;
    try {
      return JSON.parse(v) as T;
    } catch {
      return fallback;
    }
  }

  /** 写配置：仅 SUPER_ADMIN 可调（调用方前置角色校验）；落审计，记录变更前后值与生效时间。 */
  async set(key: string, value: string, user: UserContext): Promise<void> {
    if (!(key in CONFIG_DEFAULTS)) throw BizException.param(`未登记的配置项：${key}`);
    if (IMMUTABLE_KEYS.has(key)) {
      throw new BizException(ErrorCode.NO_PERMISSION, '该配置为安全红线，不可修改', 403);
    }
    const before = await this.raw(key);
    await this.prisma.sys_config.upsert({
      where: { config_key: key },
      update: { config_value: value, updated_at: new Date(), updated_by: user.userId ? BigInt(user.userId) : null },
      create: { config_key: key, config_value: value, config_type: CONFIG_DEFAULTS[key].type, remark: CONFIG_DEFAULTS[key].remark, updated_by: user.userId ? BigInt(user.userId) : null },
    });
    await this.audit.log({
      module: 'config',
      action: 'CONFIG_CHANGED',
      targetType: 'SYS_CONFIG',
      targetId: key,
      before: { value: before },
      after: { value, effectiveAt: new Date().toISOString() },
      operator: user,
    });
  }
}
