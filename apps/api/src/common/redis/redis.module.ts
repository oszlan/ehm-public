import { Global, Injectable, Logger, Module, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';

/**
 * Redis 服务（令牌黑名单、刷新令牌、编号自增、字典缓存、限流）
 * 未配置 REDIS_URL 时降级为进程内实现——仅允许开发/单实例；生产必须配置 Redis，
 * 启动时会打印显著告警，审计可通过 /health 的 redis 字段确认后端类型。
 */
@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger('Redis');
  private readonly client: Redis | null;
  private readonly memory = new Map<string, { value: string; expireAt: number | null }>();
  readonly mode: 'redis' | 'memory';

  constructor() {
    const url = process.env.REDIS_URL?.trim();
    if (url) {
      this.client = new Redis(url, { maxRetriesPerRequest: 2, lazyConnect: false });
      this.mode = 'redis';
      this.client.on('error', (e) => this.logger.error(`Redis 连接异常：${e.message}`));
    } else {
      this.client = null;
      this.mode = 'memory';
      // 生产韧性（评审 P1-6）：生产默认要求 Redis；只有显式声明单实例部署才允许内存降级，避免静默带病上线。
      if (process.env.NODE_ENV === 'production' && process.env.SINGLE_NODE_MODE !== 'true') {
        throw new Error('生产环境必须配置 REDIS_URL；若确为单实例部署，请显式设置 SINGLE_NODE_MODE=true');
      }
      if (process.env.NODE_ENV === 'production') {
        this.logger.error('SINGLE_NODE_MODE=true：Redis 降级为进程内存储，仅允许单实例部署，重启后限流/编号状态会丢失');
      } else {
        this.logger.warn('未配置 REDIS_URL，使用进程内存储（仅开发）');
      }
    }
  }

  private alive(entry?: { expireAt: number | null }) {
    return !!entry && (entry.expireAt === null || entry.expireAt > Date.now());
  }

  async get(key: string): Promise<string | null> {
    if (this.client) return this.client.get(key);
    const hit = this.memory.get(key);
    if (!this.alive(hit)) {
      this.memory.delete(key);
      return null;
    }
    return hit!.value;
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    if (this.client) {
      if (ttlSeconds) await this.client.set(key, value, 'EX', ttlSeconds);
      else await this.client.set(key, value);
      return;
    }
    this.memory.set(key, { value, expireAt: ttlSeconds ? Date.now() + ttlSeconds * 1000 : null });
  }

  async del(key: string): Promise<void> {
    if (this.client) await this.client.del(key);
    else this.memory.delete(key);
  }

  async incr(key: string): Promise<number> {
    if (this.client) return this.client.incr(key);
    const cur = Number((await this.get(key)) ?? '0') + 1;
    const hit = this.memory.get(key);
    this.memory.set(key, { value: String(cur), expireAt: hit?.expireAt ?? null });
    return cur;
  }

  async expire(key: string, ttlSeconds: number): Promise<void> {
    if (this.client) await this.client.expire(key, ttlSeconds);
    else {
      const hit = this.memory.get(key);
      if (hit) hit.expireAt = Date.now() + ttlSeconds * 1000;
    }
  }

  /** 固定窗口限流：返回是否允许 */
  async hitLimit(key: string, limit: number, windowSeconds: number): Promise<boolean> {
    const n = await this.incr(key);
    if (n === 1) await this.expire(key, windowSeconds);
    return n <= limit;
  }

  async ping(): Promise<boolean> {
    try {
      if (this.client) return (await this.client.ping()) === 'PONG';
      return true;
    } catch {
      return false;
    }
  }

  async onModuleDestroy() {
    if (this.client) await this.client.quit();
  }
}

@Global()
@Module({ providers: [RedisService], exports: [RedisService] })
export class RedisModule {}
