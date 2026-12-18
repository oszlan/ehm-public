import { Controller, Get } from '@nestjs/common';
import { Public } from '../../common/decorators/auth.decorators';
import { PrismaService } from '../../common/prisma/prisma.module';
import { RedisService } from '../../common/redis/redis.module';
import { StorageService } from '../../common/storage/storage.module';

/** 健康检查：部署探针与压测前置检查（DB / Redis / 存储 / 版本） */
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly storage: StorageService,
  ) {}

  @Public()
  @Get()
  async check() {
    const startedAt = Date.now();
    let db = false;
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      db = true;
    } catch {
      db = false;
    }
    const redisOk = await this.redis.ping();
    return {
      status: db && redisOk ? 'UP' : 'DEGRADED',
      version: process.env.APP_VERSION ?? (process.env.NODE_ENV === 'production' ? 'UNKNOWN' : 'dev'),
      db,
      redis: { ok: redisOk, mode: this.redis.mode },
      storage: this.storage.mode,
      node: process.version,
      timezone: process.env.TZ ?? 'Asia/Shanghai',
      latencyMs: Date.now() - startedAt,
      time: new Date().toISOString(),
    };
  }
}
