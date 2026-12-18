import { Injectable } from '@nestjs/common';

/**
 * 进程内运行指标（RT-11-01）：请求量、错误率、时延分位、按路由计数。
 * 单实例内存采集；多实例部署时由 Prometheus 抓取各实例后聚合，不在此做分布式汇总。
 */
const SAMPLE_CAP = 500;

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Math.round(sorted[idx]);
}

@Injectable()
export class MetricsService {
  private total = 0;
  private errors = 0;
  private samples: number[] = [];
  private startedAt = Date.now();
  private byRoute = new Map<string, { count: number; errors: number; lat: number[] }>();
  // RT3 S5.2 业务/基础设施指标
  private slowQueryTotal = 0;
  private queueBacklog = 0;
  private backupLastSuccess: number | null = null;
  private uploadReject = new Map<string, number>();
  private orderCreatedTotal = 0;
  private dbPool = { active: 0, limit: 0 };

  record(method: string, route: string, status: number, ms: number) {
    this.total += 1;
    const isError = status >= 500;
    if (isError) this.errors += 1;
    this.samples.push(ms);
    if (this.samples.length > SAMPLE_CAP) this.samples.splice(0, this.samples.length - SAMPLE_CAP);
    const key = `${method} ${route}`;
    const entry = this.byRoute.get(key) ?? { count: 0, errors: 0, lat: [] };
    entry.count += 1;
    if (isError) entry.errors += 1;
    entry.lat.push(ms);
    if (entry.lat.length > 100) entry.lat.splice(0, entry.lat.length - 100);
    this.byRoute.set(key, entry);
  }

  recordSlowQuery() { this.slowQueryTotal += 1; }
  recordOrderCreated() { this.orderCreatedTotal += 1; }
  recordUploadReject(reason: string) { this.uploadReject.set(reason, (this.uploadReject.get(reason) ?? 0) + 1); }
  setQueueBacklog(n: number) { this.queueBacklog = Math.max(0, n); }
  setBackupSuccess(timestamp: number) { this.backupLastSuccess = timestamp; }
  setDbPool(active: number, limit: number) { this.dbPool = { active, limit }; }

  snapshot() {
    const sorted = [...this.samples].sort((a, b) => a - b);
    const routes = [...this.byRoute.entries()].map(([route, v]) => {
      const lat = [...v.lat].sort((a, b) => a - b);
      return {
        route,
        count: v.count,
        errors: v.errors,
        p95Ms: percentile(lat, 95),
        avgMs: v.lat.length ? Math.round(v.lat.reduce((a, b) => a + b, 0) / v.lat.length) : 0,
      };
    });
    return {
      uptimeSeconds: Math.round((Date.now() - this.startedAt) / 1000),
      totalRequests: this.total,
      errorRequests: this.errors,
      errorRate: this.total ? Number((this.errors / this.total).toFixed(4)) : 0,
      latency: {
        p50Ms: percentile(sorted, 50),
        p95Ms: percentile(sorted, 95),
        p99Ms: percentile(sorted, 99),
        avgMs: this.samples.length ? Math.round(this.samples.reduce((a, b) => a + b, 0) / this.samples.length) : 0,
      },
      routes,
      dbPool: this.dbPool,
      dbSlowQueryTotal: this.slowQueryTotal,
      queueBacklog: this.queueBacklog,
      backupLastSuccessTimestamp: this.backupLastSuccess,
      uploadRejectTotal: Object.fromEntries(this.uploadReject),
      bizOrderCreatedTotal: this.orderCreatedTotal,
    };
  }
}
