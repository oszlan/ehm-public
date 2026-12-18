/**
 * 生产启动前置校验（评审 P1-6）。
 *
 * 设计原则：直接影响数据安全与可用性的配置缺失 → 直接拒绝启动；
 * 属于"可接受但需知情"的降级 → 返回告警，由 main.ts 打印到启动日志并被巡检采集。
 */
export function assertProductionReadiness(): string[] {
  const warnings: string[] = [];
  if (process.env.NODE_ENV !== 'production') return warnings;

  const missing = ['JWT_SECRET', 'DATABASE_URL', 'CORS_ORIGINS', 'APP_VERSION'].filter((k) => !process.env[k]?.trim());
  if (missing.length) {
    throw new Error(`生产启动前置校验失败：缺少必需环境变量 ${missing.join('、')}；APP_VERSION 由发布流水线注入，禁止在生产回退到 dev 版本号`);
  }

  const sod = (process.env.SOD_ENFORCE ?? '').trim().toLowerCase();
  if (['0', 'false', 'off', 'no'].includes(sod)) {
    warnings.push('SOD_ENFORCE 已关闭：制单人与复核人可以是同一人，仅限客户书面确认的一人多岗场景');
  }
  if (process.env.SINGLE_NODE_MODE === 'true') {
    warnings.push('SINGLE_NODE_MODE=true：Redis/对象存储已降级为本地实现，禁止多实例与滚动发布');
  }
  if (process.env.SWAGGER_ENABLED === 'true') {
    warnings.push('SWAGGER_ENABLED=true：生产环境开放了接口文档，建议关闭或限制来源');
  }
  if (process.env.SEED_ON_BOOT === 'true') {
    warnings.push('SEED_ON_BOOT=true：容器启动会写入种子数据，生产首次初始化后必须关闭');
  }
  return warnings;
}
