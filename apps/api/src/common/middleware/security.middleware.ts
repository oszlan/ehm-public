import type { NextFunction, Request, Response } from 'express';
import type { RedisService } from '../redis/redis.module';

/**
 * 生产安全基线（docs/07）：
 * - 安全响应头，禁止 MIME 嗅探与第三方嵌入；
 * - 限流优先走 Redis（多实例一致），未配置 Redis 时降级进程内 Map（仅开发）。
 */
interface Bucket { count: number; resetAt: number }
const buckets = new Map<string, Bucket>();
const MAX_BUCKETS = 50_000;

function hitMemory(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  if (buckets.size > MAX_BUCKETS) {
    for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k);
  }
  const b = buckets.get(key);
  if (!b || b.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  b.count += 1;
  return b.count <= limit;
}

export function securityHeaders(req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self)');
  if (!req.path.startsWith('/docs')) {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; base-uri 'self'; frame-ancestors 'self'; object-src 'none'; img-src 'self' data: blob: https:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self' https:; font-src 'self' data:",
    );
  }
  if ((req.headers['x-forwarded-proto'] ?? req.protocol) === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
}

/** Redis 优先的限流中间件；登录/短信单独收紧，全局 QPS 可由环境变量配置。 */
export function createRateLimit(redis: RedisService) {
  const globalLimit = Math.max(1, Number(process.env.RATE_LIMIT_GLOBAL ?? 6000) || 6000);
  // 登录爆破防护：默认 5 次 / 5 分钟；测试/演示环境可经 RATE_LIMIT_LOGIN 上调。
  const loginLimit = Math.max(1, Number(process.env.RATE_LIMIT_LOGIN ?? 5) || 5);
  const smsLimit = Math.max(1, Number(process.env.RATE_LIMIT_SMS ?? 1) || 1);
  return async (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const path = req.path || req.url;
    let limit = globalLimit;
    let windowSeconds = 60;
    let bucket = 'global';
    if (path.startsWith('/api/v1/auth/login')) {
      limit = loginLimit; windowSeconds = 300; bucket = 'login';
    } else if (path.startsWith('/api/v1/auth/sms-send')) {
      limit = smsLimit; windowSeconds = 60; bucket = 'sms';
    }
    // 注：当前 body 解析在限流之后，登录维度暂按 IP 计量；账号级防爆破在网关联动或 body 前置解析后补齐。
    const key = `rl:${bucket}:${ip}`;
    const allowed =
      redis.mode === 'redis'
        ? await redis.hitLimit(key, limit, windowSeconds)
        : hitMemory(key, limit, windowSeconds * 1000);
    if (!allowed) {
      res.setHeader('Retry-After', String(windowSeconds));
      res.status(429).json({ code: 10009, message: '请求过于频繁，请稍后再试', data: null });
      return;
    }
    next();
  };
}
