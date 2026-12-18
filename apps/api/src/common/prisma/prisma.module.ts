import { Global, Injectable, Module, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

/**
 * Prisma 客户端（全局单例）
 * - 连接串来自 DATABASE_URL（MySQL 8 / utf8mb4 / +08:00）
 * - 关闭时优雅断开，避免连接泄漏
 * - 慢查询（>500ms）打印告警，便于压测定位
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    super({ log: [{ emit: 'event', level: 'query' }] });
    // @ts-expect-error Prisma 事件类型在运行时可用
    this.$on('query', (e: { duration: number; query: string }) => {
      if (e.duration > 500) {
        // eslint-disable-next-line no-console
        console.warn(`[slow-query ${e.duration}ms] ${e.query.slice(0, 300)}`);
      }
    });
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}

@Global()
@Module({ providers: [PrismaService], exports: [PrismaService] })
export class PrismaModule {}
