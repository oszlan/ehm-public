import 'dotenv/config';
import { ValidationError, ValidationPipe, Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { join } from 'node:path';
import { AppModule } from './app.module';
import { AllExceptionFilter } from './common/filters/all-exception.filter';
import { BizException } from './common/errors/biz.exception';
import { ErrorCode } from './common/errors/error-codes';
import { traceMiddleware } from './common/middleware/trace.middleware';
import { createRateLimit, securityHeaders } from './common/middleware/security.middleware';
import { RedisService } from './common/redis/redis.module';
import { assertProductionReadiness } from './common/security/prod-guard';

/** 把 class-validator 的错误树拍平成中文提示 */
function flatten(errors: ValidationError[], parent = ''): string[] {
  return errors.flatMap((e) => {
    const path = parent ? `${parent}.${e.property}` : e.property;
    const own = Object.values(e.constraints ?? {}).map((m) => `${path}: ${m}`);
    return [...own, ...flatten(e.children ?? [], path)];
  });
}

/** 响应里的字段级错误明细：只保留字段与规则，不回显 DTO 实例与入参原值 */
function fieldErrors(errors: ValidationError[], parent = ''): Array<{ field: string; rules: string[] }> {
  return errors.flatMap((e) => {
    const path = parent ? `${parent}.${e.property}` : e.property;
    const rules = Object.values(e.constraints ?? {});
    return [...(rules.length ? [{ field: path, rules }] : []), ...fieldErrors(e.children ?? [], path)];
  });
}

async function bootstrap() {
  process.env.TZ = process.env.TZ ?? 'Asia/Shanghai';
  const readinessWarnings = assertProductionReadiness();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: ['error', 'warn', 'log'],
  });
  const bootLogger = new Logger('Bootstrap');
  for (const w of readinessWarnings) bootLogger.warn(w);

  app.use(traceMiddleware);
  app.use(securityHeaders);
  app.use(createRateLimit(app.get(RedisService)));
  (app.getHttpAdapter().getInstance() as { set(k: string, v: unknown): void }).set('trust proxy', 1);
  app.setGlobalPrefix('api/v1');
  app.useBodyParser('json', { limit: '10mb' });
  const allowedOrigins = (process.env.CORS_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  app.enableCors({
    origin: (origin, cb) => {
      // 同源请求、服务端调用无 Origin；跨域只允许显式白名单
      if (!origin) return cb(null, true);
      if (allowedOrigins.includes(origin)) return cb(null, true);
      if (process.env.NODE_ENV !== 'production' && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
        return cb(null, true);
      }
      return cb(null, false);
    },
    credentials: true,
    exposedHeaders: ['x-trace-id'],
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      transformOptions: { enableImplicitConversion: false },
      exceptionFactory: (errors) => BizException.param(flatten(errors).join('；'), fieldErrors(errors)),
    }),
  );
  app.useGlobalFilters(new AllExceptionFilter());

  // 静态资源：后台 /admin、移动端 /m；附件不再公开静态托管，统一走鉴权下载接口
  const root = join(__dirname, '..', '..', '..');
  app.useStaticAssets(join(root, 'apps', 'admin', 'dist'), { prefix: '/admin/' });
  app.useStaticAssets(join(root, 'apps', 'mobile', 'dist'), { prefix: '/m/' });

  if (process.env.SWAGGER_ENABLED === 'true') {
    const config = new DocumentBuilder()
      .setTitle('EquipHire Management API')
      .setDescription('接口基准路径 /api/v1；统一响应体 { code, message, data, traceId }')
      .setVersion('1.0')
      .addBearerAuth()
      .build();
    const doc = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('docs', app, doc);
  }

  const port = Number(process.env.PORT ?? 3000);
  // HOST 由启动器下发：0.0.0.0 允许局域网访问，127.0.0.1 仅本机访问。
  // 未设置时保持 0.0.0.0，兼容原有部署方式。
  const host = process.env.HOST?.trim() || '0.0.0.0';
  await app.listen(port, host);
  // eslint-disable-next-line no-console
  console.log(`EquipHire Management API 已启动：http://${host === '0.0.0.0' ? 'localhost' : host}:${port}/api/v1  文档 /docs`);
  void ErrorCode;
}

void bootstrap();
