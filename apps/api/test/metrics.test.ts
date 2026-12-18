import { describe, expect, it } from 'vitest';
import { MetricsService } from '../src/common/metrics/metrics.service';

describe('MetricsService 进程内指标', () => {
  it('累计请求、错误数与错误率', () => {
    const m = new MetricsService();
    m.record('GET', '/orders', 200, 10);
    m.record('GET', '/orders', 500, 30);
    m.record('GET', '/orders', 200, 20);
    const s = m.snapshot();
    expect(s.totalRequests).toBe(3);
    expect(s.errorRequests).toBe(1);
    expect(s.errorRate).toBeCloseTo(1 / 3, 3);
  });

  it('时延分位基于样本计算且不抛错', () => {
    const m = new MetricsService();
    for (let i = 1; i <= 100; i += 1) m.record('POST', '/login', 201, i);
    const s = m.snapshot();
    expect(s.latency.p50Ms).toBeGreaterThan(0);
    expect(s.latency.p95Ms).toBeGreaterThanOrEqual(s.latency.p50Ms);
    expect(s.latency.p99Ms).toBeGreaterThanOrEqual(s.latency.p95Ms);
  });

  it('路由维度按方法+路径聚合', () => {
    const m = new MetricsService();
    m.record('GET', '/orders', 200, 8);
    m.record('GET', '/orders/:id', 200, 12);
    m.record('POST', '/orders', 201, 20);
    const routes = m.snapshot().routes.map((r) => r.route);
    expect(routes).toEqual(expect.arrayContaining(['GET /orders', 'GET /orders/:id', 'POST /orders']));
  });
});
